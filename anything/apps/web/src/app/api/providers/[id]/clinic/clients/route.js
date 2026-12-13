import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import {
  clinicUnavailableResponse,
  isMissingClinicTable,
  normalizeClient,
  searchPattern,
} from "@/app/api/utils/clinicFile";

// The clinic's own client list (migration 0210, clinic_clients): the people a vet brings from their previous
// system, who do not have PawPi accounts.
//   GET  ?q=&limit=    any active staff: this provider's clients, with how many patients each has
//   POST               any active staff: add a client by hand
//
// OPERATIONAL, like the calendar: the front desk adds clients, so ALL_PROVIDER_ROLES. RLS (0210) scopes every row
// to active staff of its provider, and every query here ALSO filters by provider_id.
//
// Before 0210 is applied the table is missing (42P01): both verbs answer 503 clinic_file_unavailable.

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
  return { userId, providerId: params.id };
}

function limitOf(searchParams) {
  const n = Number(searchParams.get("limit"));
  return Number.isInteger(n) && n > 0 && n <= 200 ? n : 50;
}

async function GET(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId } = a;
    const { searchParams } = new URL(request.url);
    const q = String(searchParams.get("q") ?? "").trim();
    const limit = limitOf(searchParams);

    let clients;
    try {
      clients = q
        ? await sql`
            SELECT c.*, (
              SELECT count(*) FROM clinic_patients p
              WHERE p.client_id = c.id AND p.deleted_at IS NULL
            ) AS patient_count
            FROM clinic_clients c
            WHERE c.provider_id = ${providerId}
              AND c.deleted_at IS NULL
              AND (c.name ILIKE ${searchPattern(q)}
                   OR c.email ILIKE ${searchPattern(q)}
                   OR c.phone ILIKE ${searchPattern(q)}
                   OR c.doc_number ILIKE ${searchPattern(q)})
            ORDER BY c.name ASC
            LIMIT ${limit}
          `
        : await sql`
            SELECT c.*, (
              SELECT count(*) FROM clinic_patients p
              WHERE p.client_id = c.id AND p.deleted_at IS NULL
            ) AS patient_count
            FROM clinic_clients c
            WHERE c.provider_id = ${providerId} AND c.deleted_at IS NULL
            ORDER BY c.name ASC
            LIMIT ${limit}
          `;
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }

    return Response.json({ clients, available: true });
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[GET /api/providers/[id]/clinic/clients] Error:", error.message);
    return Response.json({ error: "Failed to load the client list" }, { status: 500 });
  }
}

async function POST(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, userId } = a;
    const body = await request.json().catch(() => ({}));

    const { client, error, issues } = normalizeClient(body);
    if (error) return Response.json({ error, code: error }, { status: 400 });

    let created;
    try {
      const rows = await sql`
        INSERT INTO clinic_clients (
          provider_id, name, doc_type, doc_number, phone, email, address, notes, balance_note,
          source, created_by_user_id
        ) VALUES (
          ${providerId}, ${client.name}, ${client.doc_type}, ${client.doc_number}, ${client.phone},
          ${client.email}, ${client.address}, ${client.notes}, ${client.balance_note},
          'manual', ${userId}
        )
        RETURNING *
      `;
      created = rows[0];
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }

    // See the patients route: `issues` names anything that could not be stored as given, so nothing goes quiet.
    return Response.json({ client: created, issues }, { status: 201 });
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[POST /api/providers/[id]/clinic/clients] Error:", error.message);
    return Response.json({ error: "Failed to add the client" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
