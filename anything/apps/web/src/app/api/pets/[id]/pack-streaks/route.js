import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { isPackFriend, findExistingPack } from "@/app/api/utils/packFriends";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { pushForOwnerNotification } from "@/app/api/utils/ownerNotifications";

// /api/pets/[id]/pack-streaks — shared "pack" streaks between two dog friends (unit E7,
// docs/pet-owner-engagement.md). A pack advances only when BOTH pets close their ring on the same
// owner-tz day; a "boop" is a friendly nudge to a friend whose ring isn't closed yet.
//
// Every cross-owner read/write goes through a SECURITY DEFINER helper (migration 0097) because pets +
// pet_care_days are owner-scoped: the caller can't read a friend's pet, see whether they closed their
// ring, or notify them directly. DEGRADES CLEANLY pre-migration (missing table/fn -> list empty,
// actions return a friendly 503, never a 500).

const UNDEFINED_TABLE = "42P01";
const UNDEFINED_FUNCTION = "42883";
const isMissingSchema = (e) => e?.code === UNDEFINED_TABLE || e?.code === UNDEFINED_FUNCTION;
const isIntId = (v) => Number.isInteger(v) || /^\d+$/.test(String(v ?? ""));

async function requireOwnedPet(session, petIdRaw) {
  if (!session?.user?.id) return { error: "Unauthorized", status: 401 };
  if (!isIntId(petIdRaw)) return { error: "Pet not found", status: 404 };
  const ownerUserId = await resolveUserId(session.user.id);
  if (ownerUserId === null) return { error: "User profile not found", status: 404 };
  const petId = parseInt(petIdRaw, 10);
  const [owned] = await sql`SELECT name FROM pets WHERE id = ${petId} AND owner_user_id = ${ownerUserId} LIMIT 1`;
  if (!owned) return { error: "Pet not found", status: 404 };
  return { ownerUserId, petId, petName: owned.name };
}

// Best-effort: who to ring (and whose pet name to show) for the OTHER participant of a pack, given
// the acting pet. Never throws — a failed lookup just means no push, the bell row already exists.
async function packCounterpart(packId, petId) {
  try {
    const [row] = await sql`
      SELECT pp.owner_user_id
      FROM pet_pack_streaks s
      JOIN pets pp ON pp.id = (CASE WHEN s.requester_pet_id = ${petId} THEN s.receiver_pet_id ELSE s.requester_pet_id END)
      WHERE s.id = ${packId}
    `;
    return row ?? null;
  } catch {
    return null;
  }
}

async function GET(request, { params }) {
  try {
    const session = await auth();
    const gate = await requireOwnedPet(session, params.id);
    if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });
    const { ownerUserId, petId } = gate;

    let packs = [];
    try {
      await withSavepoint(async () => {
        packs = await sql`SELECT * FROM app_pack_streaks_for_pet(${petId}, ${ownerUserId})`;
      });
    } catch (e) {
      if (!isMissingSchema(e)) throw e; // pre-migration -> empty
    }
    return Response.json({ pack_streaks: packs });
  } catch (error) {
    console.error("[GET /api/pets/[id]/pack-streaks] ERROR:", error.message);
    return Response.json({ error: "Failed to load pack streaks" }, { status: 500 });
  }
}

async function POST(request, { params }) {
  try {
    const session = await auth();
    const gate = await requireOwnedPet(session, params.id);
    if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });
    const { ownerUserId, petId } = gate;

    const body = (await request.json().catch(() => ({}))) ?? {};
    const action = body?.action;

    if (action === "request") {
      // Invites notify another owner: cap them (flow audit F2-11). Fails open like every other bucket.
      const limited = await enforceRateLimit("pack_request", request, { userId: ownerUserId });
      if (limited) return limited;

      // The target is a friend picked in the app (`partner_pet_id`). Older builds send a typed
      // `partner_handle`; that path is still accepted but resolved to a pet and held to the SAME rules.
      let partnerPetId = isIntId(body.partner_pet_id) ? parseInt(body.partner_pet_id, 10) : null;
      if (partnerPetId === null) {
        const handle = String(body.partner_handle ?? "").replace(/^@+/, "").trim().toLowerCase();
        if (!handle) {
          return Response.json(
            { error: "Pick a friend to start a pack streak with", code: "partner_required" },
            { status: 400 },
          );
        }
        const [found] = await sql`SELECT id FROM pets WHERE lower(handle) = ${handle} LIMIT 1`;
        if (!found) {
          return Response.json(
            { error: "We couldn't find that dog — pick one of your friends", code: "not_a_friend" },
            { status: 403 },
          );
        }
        partnerPetId = found.id;
      }

      if (partnerPetId === petId) {
        return Response.json(
          { error: "You can't start a pack streak with your own dog", code: "self" },
          { status: 400 },
        );
      }

      // Authorization: only a real friend (accepted friendship or mutual follow), other owner, no block.
      // One generic answer for every "no" so it never reveals blocks or who exists.
      const partner = await isPackFriend(sql, { petId, ownerUserId, partnerPetId });
      if (!partner) {
        return Response.json(
          { error: "You can only start a pack streak with a dog friend", code: "not_a_friend" },
          { status: 403 },
        );
      }

      let existing = null;
      try {
        existing = await findExistingPack(sql, petId, partnerPetId);
      } catch (e) {
        if (!isMissingSchema(e)) throw e;
      }
      if (existing) {
        return Response.json(
          {
            error: "You already have a pack streak with this friend",
            code: "already_exists",
            pack_id: existing.id,
            status: existing.status,
          },
          { status: 409 },
        );
      }

      let packId = null;
      try {
        await withSavepoint(async () => {
          const [row] = await sql`SELECT app_request_pack_streak(${petId}, ${ownerUserId}, ${partner.handle}) AS id`;
          packId = row?.id ?? null;
        });
      } catch (e) {
        if (e?.code === "23505") {
          // Both friends started it at the same moment — the unordered-pair unique index won.
          return Response.json(
            { error: "You already have a pack streak with this friend", code: "already_exists" },
            { status: 409 },
          );
        }
        if (!isMissingSchema(e)) throw e;
        return Response.json({ error: "Pack streaks aren't available yet", degraded: true }, { status: 503 });
      }
      if (packId == null) {
        return Response.json(
          { error: "Couldn't start that pack — it may already exist", code: "already_exists" },
          { status: 409 },
        );
      }
      if (partner.owner_user_id != null) {
        await pushForOwnerNotification({
          recipient: partner.owner_user_id,
          type: "pack_invite",
          subjectRef: packId,
          petName: gate.petName,
        });
      }
      return Response.json({ ok: true, pack_id: packId });
    }

    if (action === "accept" || action === "end" || action === "boop") {
      if (!isIntId(body.pack_id)) return Response.json({ error: "pack_id is required" }, { status: 400 });
      const packId = parseInt(body.pack_id, 10);

      // The pack must involve this pet (participant scope) — the RLS-visible row proves it.
      const [pack] = await sql`
        SELECT id, status FROM pet_pack_streaks
        WHERE id = ${packId} AND (requester_pet_id = ${petId} OR receiver_pet_id = ${petId})
        LIMIT 1
      `.catch((e) => {
        if (isMissingSchema(e)) return [];
        throw e;
      });
      if (!pack) return Response.json({ error: "Pack streak not found" }, { status: 404 });

      if (action === "accept") {
        let ok = false;
        try {
          await withSavepoint(async () => {
            const [row] = await sql`SELECT app_accept_pack_streak(${packId}, ${ownerUserId}) AS ok`;
            ok = row?.ok === true;
          });
        } catch (e) {
          if (!isMissingSchema(e)) throw e;
          return Response.json({ error: "Pack streaks aren't available yet", degraded: true }, { status: 503 });
        }
        if (!ok) return Response.json({ error: "Couldn't accept this pack" }, { status: 409 });
        const counterpart = await packCounterpart(packId, petId);
        if (counterpart?.owner_user_id != null) {
          await pushForOwnerNotification({
            recipient: counterpart.owner_user_id,
            type: "pack_accepted",
            subjectRef: packId,
            petName: gate.petName,
          });
        }
        return Response.json({ ok: true });
      }

      if (action === "end") {
        // Either participant may end the pack. Plain UPDATE under the participant RLS policy.
        await sql`UPDATE pet_pack_streaks SET status = 'ended', updated_at = now() WHERE id = ${packId}`;
        return Response.json({ ok: true });
      }

      if (action === "boop") {
        let result = "not_found";
        try {
          await withSavepoint(async () => {
            const [row] = await sql`SELECT app_pack_boop(${packId}, ${ownerUserId}) AS result`;
            result = row?.result ?? "not_found";
          });
        } catch (e) {
          if (!isMissingSchema(e)) throw e;
          return Response.json({ error: "Pack streaks aren't available yet", degraded: true }, { status: 503 });
        }
        if (result === "sent") {
          const counterpart = await packCounterpart(packId, petId);
          if (counterpart?.owner_user_id != null) {
            await pushForOwnerNotification({
              recipient: counterpart.owner_user_id,
              type: "boop",
              subjectRef: packId,
              petName: gate.petName,
            });
          }
        }
        return Response.json({ ok: result === "sent", result });
      }
    }

    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    console.error("[POST /api/pets/[id]/pack-streaks] ERROR:", error.message);
    return Response.json({ error: "Failed to update pack streak" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
