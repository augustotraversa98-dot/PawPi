import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import {
  requireProviderCapability,
  requireProviderRole,
  ALL_PROVIDER_ROLES,
  ProviderAuthError,
} from "@/app/api/utils/providerAuth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { buildRvePayload, missingForRegistry } from "@/lib/vetRx/rve";
import { REGISTRY, RegistryNotAvailableError, getRegistryClient, registryMode } from "@/lib/vetRx/registry";

// /api/providers/[id]/prescriptions/[rxId]/registry — hand a vet prescription to SENASA's SIGTRAZAVET (the RVE),
// through the registry adapter (lib/vetRx/registry.js), and read the hand-off status. 0209,
// docs/sigtrazavet-readiness.md.
//   GET   → { mode, submission | null, missing: [...] }
//   POST  { action: "submit" | "refresh" | "cancel", reason? }
// The flag SIGTRAZAVET_MODE decides the client: off (409 registry_off), mock, or live (not implemented → 501).
// Gates: vet capability + staff role; RLS on prescriptions / prescription_registry_submissions is the backstop.

const SUBMITTABLE = new Set(["rejected", "error"]); // a row in one of these can be sent again

async function loadContext(providerId, rxId) {
  const rxRows = await sql`
    SELECT * FROM prescriptions WHERE id = ${rxId} AND provider_id = ${providerId}
  `;
  const rx = rxRows[0];
  if (!rx) return null;
  const petRows = await sql`
    SELECT p.name, p.species, p.breed, p.birthday, mp.microchip_id, up.full_name AS owner_name
    FROM pets p
    LEFT JOIN pet_medical_profiles mp ON mp.pet_id = p.id
    LEFT JOIN user_profiles up ON up.id = p.owner_user_id
    WHERE p.id = ${rx.pet_id}
    LIMIT 1
  `;
  const providerRows = await sql`SELECT name FROM providers WHERE id = ${providerId}`;
  return { rx, pet: petRows[0] ?? {}, provider: providerRows[0] ?? {} };
}

async function currentSubmission(rxId, mode) {
  if (mode === "off") return null;
  const rows = await sql`
    SELECT id, status, external_id, error_code, error_message, attempts, submitted_at, accepted_at, cancelled_at,
           updated_at, mode
    FROM prescription_registry_submissions
    WHERE prescription_id = ${rxId} AND registry = ${REGISTRY} AND mode = ${mode}
  `;
  return rows[0] ?? null;
}

async function gate(params) {
  const session = await auth();
  if (!session?.user?.id) return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  const userId = await resolveUserId(session.user.id);
  if (userId === null) return { response: Response.json({ error: "User profile not found" }, { status: 404 }) };
  await requireProviderCapability(params.id, "vet");
  await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);
  return { userId };
}

function fail(e, where) {
  if (e instanceof ProviderAuthError) {
    return Response.json({ error: e.message }, { status: e.status ?? 403 });
  }
  console.error(`[${where} .../prescriptions/[rxId]/registry] Error:`, e?.message);
  return Response.json({ error: "Registry request failed" }, { status: 500 });
}

async function GET(request, { params }) {
  try {
    const g = await gate(params);
    if (g.response) return g.response;
    const ctx = await loadContext(params.id, params.rxId);
    if (!ctx) return Response.json({ error: "Prescription not found" }, { status: 404 });
    const mode = registryMode();
    return Response.json({
      mode,
      submission: await currentSubmission(ctx.rx.id, mode),
      missing: missingForRegistry(ctx.rx, ctx.pet),
    });
  } catch (e) {
    return fail(e, "GET");
  }
}

// Store a client result on the hand-off row.
async function record(rowId, result, { cancelling = false } = {}) {
  const status = ["accepted", "submitted", "rejected", "cancelled"].includes(result.status) ? result.status : "error";
  const rows = await sql`
    UPDATE prescription_registry_submissions SET
      status = ${status},
      external_id = COALESCE(${result.externalId ?? null}, external_id),
      response = ${result.raw == null ? null : sql.json(result.raw)},
      error_code = ${result.errorCode ?? null},
      error_message = ${result.errorMessage ?? null},
      accepted_at = CASE WHEN ${status} = 'accepted' AND accepted_at IS NULL THEN now() ELSE accepted_at END,
      cancelled_at = CASE WHEN ${cancelling && status === "cancelled"} THEN now() ELSE cancelled_at END,
      updated_at = now()
    WHERE id = ${rowId}
    RETURNING id, status, external_id, error_code, error_message, attempts, submitted_at, accepted_at, cancelled_at,
              updated_at, mode
  `;
  return rows[0];
}

async function POST(request, { params }) {
  try {
    const g = await gate(params);
    if (g.response) return g.response;
    const body = (await request.json().catch(() => null)) ?? {};
    const action = body.action ?? "submit";
    if (!["submit", "refresh", "cancel"].includes(action)) {
      return Response.json({ error: "Unknown action", code: "bad_action" }, { status: 400 });
    }

    const client = getRegistryClient();
    if (!client) {
      return Response.json(
        { error: "SIGTRAZAVET integration is off", code: "registry_off" },
        { status: 409 },
      );
    }
    const ctx = await loadContext(params.id, params.rxId);
    if (!ctx) return Response.json({ error: "Prescription not found" }, { status: 404 });
    const existing = await currentSubmission(ctx.rx.id, client.mode);

    if (action === "submit") {
      if (ctx.rx.status === "cancelled") {
        return Response.json({ error: "Prescription is cancelled", code: "rx_cancelled" }, { status: 409 });
      }
      if (existing && !SUBMITTABLE.has(existing.status)) {
        return Response.json({ submission: existing, alreadySent: true });
      }
      const missing = missingForRegistry(ctx.rx, ctx.pet);
      if (missing.length) {
        return Response.json({ error: "Missing fields", code: "missing_fields", missing }, { status: 422 });
      }
      const payload = buildRvePayload(ctx);
      const rows = existing
        ? await sql`
            UPDATE prescription_registry_submissions
            SET status = 'queued', payload = ${sql.json(payload)}, attempts = attempts + 1, submitted_at = now(),
                error_code = NULL, error_message = NULL, updated_at = now()
            WHERE id = ${existing.id}
            RETURNING id
          `
        : await sql`
            INSERT INTO prescription_registry_submissions (
              prescription_id, provider_id, owner_user_id, registry, mode, status, idempotency_key, payload,
              attempts, submitted_at
            ) VALUES (
              ${ctx.rx.id}, ${ctx.rx.provider_id}, ${ctx.rx.owner_user_id}, ${REGISTRY}, ${client.mode}, 'queued',
              ${ctx.rx.rx_uid}, ${sql.json(payload)}, 1, now()
            )
            RETURNING id
          `;
      if (rows.length === 0) {
        return Response.json({ error: "Not authorized for this prescription" }, { status: 403 });
      }
      let result;
      try {
        result = await client.submit(payload, { idempotencyKey: ctx.rx.rx_uid });
      } catch (e) {
        const code = e instanceof RegistryNotAvailableError ? e.code : "registry_unreachable";
        const saved = await record(rows[0].id, { status: "error", errorCode: code, errorMessage: e?.message });
        return Response.json({ submission: saved, code }, { status: code === "registry_not_implemented" ? 501 : 502 });
      }
      const saved = await record(rows[0].id, result);
      return Response.json({ submission: saved }, { status: saved.status === "rejected" ? 422 : 200 });
    }

    if (!existing?.external_id) {
      return Response.json({ error: "Not sent yet", code: "not_sent" }, { status: 409 });
    }
    try {
      if (action === "refresh") {
        const result = await client.getStatus(existing.external_id);
        return Response.json({ submission: await record(existing.id, result) });
      }
      await sql`
        UPDATE prescription_registry_submissions SET status = 'cancel_requested', updated_at = now()
        WHERE id = ${existing.id}
      `;
      const result = await client.cancel(existing.external_id, { reason: body.reason ?? null });
      return Response.json({ submission: await record(existing.id, result, { cancelling: true }) });
    } catch (e) {
      const code = e instanceof RegistryNotAvailableError ? e.code : "registry_unreachable";
      return Response.json({ error: e?.message, code }, { status: code === "registry_not_implemented" ? 501 : 502 });
    }
  } catch (e) {
    return fail(e, "POST");
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
