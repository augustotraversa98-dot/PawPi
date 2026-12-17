import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";
import { sendEmail } from "@/app/api/utils/email";
import { vetOwnerInviteEmail } from "@/app/api/utils/email/templates/vetOwnerInvite";
import { whatsappLink, whatsappNumber, whatsappText } from "@/lib/whatsapp";
import {
  CLINIC_INVITE_DAYS,
  clinicInviteLink,
  clinicInvitesUnavailable,
  isMissingClinicInvites,
  newClinicInvite,
  optOutUrl,
} from "@/app/api/utils/clinicInvites";

// Inviting one client of the clinic to PawPi (migrations 0215, 0219).
//   POST    by email: send the invitation, or send it again: the earlier link and code stop working. The answer never
//           carries the link or the code: only the mailbox on file receives them.
//           { channel: "whatsapp" }: answer with the chat to open, its message written. The clinic sends it from its own
//           WhatsApp, so whoever does it sees the link; the owner still has to type the end of the phone to accept.
//   DELETE  cancel it
// Any active staff, like the rest of the client file.

const REFUSALS = {
  forbidden: [403, "You can't invite clients of this business."],
  client_not_found: [404, "Client not found"],
  no_email: [400, "This client has no valid email. Add one first."],
  no_phone: [400, "We can't write to this phone. Add the area code."],
  opted_out: [409, "This person asked not to receive invitations."],
  too_many: [429, "This client already got three invitations this week."],
  check_pets: [409, "Check that all these pets belong to this client first."],
  no_pets: [409, "This client has no pets left to invite for."],
};
const refuse = (result) => {
  const [status, error] = REFUSALS[result];
  return Response.json({ error, code: `clinic_invite_${result}` }, { status });
};

async function authorize(params) {
  const session = await auth();
  if (!session?.user?.id) {
    return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const userId = await resolveUserId(session.user.id);
  if (userId === null) {
    return { response: Response.json({ error: "User profile not found" }, { status: 404 }) };
  }
  await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);
  const clientId = Number(params.clientId);
  if (!Number.isInteger(clientId) || clientId <= 0) return { response: refuse("client_not_found") };
  return { providerId: Number(params.id), clientId };
}

function handled(error, where) {
  if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
  if (isMissingClinicInvites(error)) return clinicInvitesUnavailable();
  console.error(`[${where} /api/providers/[id]/clinic/clients/[clientId]/invite] Error:`, error.message);
  return Response.json({ error: "Failed to update the invitation" }, { status: 500 });
}

const joinedByNameOnly = async ({ providerId, clientId }) =>
  (
    await sql`
      SELECT 1 FROM clinic_import_rows
      WHERE provider_id = ${providerId} AND clinic_client_id = ${clientId}
        AND issues @> '[{"code":"client_name_only"}]'::jsonb
      LIMIT 1`
  ).length > 0;

const firstWord = (name) => String(name ?? "").trim().split(/\s+/)[0] || undefined;
const count = (n, one, many) => (n > 0 ? `${n} ${n === 1 ? one : many}` : null);

async function inviteByWhatsapp({ providerId, clientId }) {
  const [client] = await sql`
    SELECT phone FROM clinic_clients WHERE id = ${clientId} AND provider_id = ${providerId} AND deleted_at IS NULL`;
  if (!client) return refuse("client_not_found");
  const number = whatsappNumber(client.phone);
  if (!number) return refuse("no_phone");
  const secret = newClinicInvite();
  const [{ invite }] = await withSavepoint(
    () => sql`
      SELECT app_clinic_invite_create(${providerId}, ${clientId}, ${secret.codeHash}, ${secret.tokenHash},
                                      ${CLINIC_INVITE_DAYS}, ${number.slice(-4)}) AS invite`,
  );
  if (invite.result !== "ok") return refuse(invite.result);
  const text = whatsappText.invite({
    client: invite.client_name,
    clinic: invite.clinic_name,
    pets: invite.pets.map((p) => p.name),
    link: clinicInviteLink(secret.token),
    code: secret.code,
    expiresOn: invite.expires_at,
  });
  return Response.json(
    { invite: { pets: invite.pets, expires_at: invite.expires_at }, whatsapp: whatsappLink(number, text) },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}

async function POST(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;

    // The import joins rows that share only a name. Two people called the same would put one's pets in the other's
    // email, so such a client needs somebody at the clinic to have looked at the list of pets first.
    const body = (await request.json().catch(() => null)) ?? {};
    if (body.petsChecked !== true && (await joinedByNameOnly(a))) return refuse("check_pets");
    if (body.channel === "whatsapp") return await inviteByWhatsapp(a);

    const secret = newClinicInvite();
    const [{ invite }] = await withSavepoint(
      () => sql`
        SELECT app_clinic_invite_create(${a.providerId}, ${a.clientId}, ${secret.codeHash}, ${secret.tokenHash},
                                        ${CLINIC_INVITE_DAYS}) AS invite`,
    );
    if (invite.result !== "ok") return refuse(invite.result);

    // Spanish always: the clinics are in Argentina, and the client's language is unknown.
    const unsubscribeUrl = optOutUrl(invite.invite_id);
    const sent = unsubscribeUrl
      ? await sendEmail({
          to: invite.email,
          ...vetOwnerInviteEmail({
            senderName: firstWord(invite.sender_name),
            clinicName: invite.clinic_name,
            petNames: invite.pets.map((p) => p.name),
            inviteUrl: clinicInviteLink(secret.token),
            inviteCode: secret.code,
            expiresAt: invite.expires_at,
            highlights: [
              count(invite.visits, "visita", "visitas"),
              count(invite.vaccines, "vacuna", "vacunas"),
            ].filter(Boolean),
            unsubscribeUrl,
          }),
        })
      : { sent: false, reason: "not_configured" };
    await sql`SELECT app_clinic_invite_sent(${invite.invite_id}, ${sent.sent})`;
    if (!sent.sent) {
      return Response.json(
        { error: "The email could not be sent. Try again.", code: "clinic_invite_not_sent" },
        { status: 502 },
      );
    }
    return Response.json(
      { invite: { email: invite.email, pets: invite.pets, expires_at: invite.expires_at } },
      { status: 201 },
    );
  } catch (error) {
    return handled(error, "POST");
  }
}

async function DELETE(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const [{ cancelled }] = await withSavepoint(
      () => sql`SELECT app_clinic_invite_cancel(${a.providerId}, ${a.clientId}) AS cancelled`,
    );
    return Response.json({ cancelled });
  } catch (error) {
    return handled(error, "DELETE");
  }
}

const wrappedPOST = withRequestContext(withRateLimit("clinic_invite_send", POST));
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedPOST as POST, wrappedDELETE as DELETE };
