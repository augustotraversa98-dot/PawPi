import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import {
  requireProviderRole,
  ALL_PROVIDER_ROLES,
} from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import {
  invalidServiceFields,
  invalidImageUrls,
} from "@/app/api/utils/providerValidation";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { serviceRuleColumnsExist } from "@/app/api/utils/serviceClientRules";
// The client cancel / reschedule switches (0201) are written in their own statement, only when sent and only once
// the columns exist, so saving a service never fails on a database that is not migrated yet.
async function applyClientRules(serviceRow, body) {
  const wantsCancel = typeof body.client_can_cancel === "boolean";
  const wantsReschedule = typeof body.client_can_reschedule === "boolean";
  if (!serviceRow || (!wantsCancel && !wantsReschedule)) return serviceRow;
  if (!(await serviceRuleColumnsExist())) return serviceRow;
  const rows = await sql`
    UPDATE provider_services SET
      client_can_cancel = COALESCE(${wantsCancel ? body.client_can_cancel : null}, client_can_cancel),
      client_can_reschedule = COALESCE(${wantsReschedule ? body.client_can_reschedule : null}, client_can_reschedule)
    WHERE id = ${serviceRow.id}
    RETURNING *
  `;
  return rows[0] ?? serviceRow;
}


// Provider services — list (any active staff) and create (owner|admin).
// Ticket 4b (docs/provider-design.md §4 item 4). The list returns ALL of the
// provider's services (active AND inactive) — discovery-time filtering is ticket
// 5. Identity resolves auth_users.id -> user_profiles.id like the 4a routes;
// authorization is by provider_staff membership via requireProviderRole.

// List ALL of this provider's services (active + inactive) — any active staff.
async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const providerId = params.id;
    const userId = await resolveUserId(session.user.id);
    if (userId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    await requireProviderRole(providerId, userId, ALL_PROVIDER_ROLES);

    // Manual merchandising order (0077): featured first, then the drag-set sort_order,
    // then recency. Mirrors the shop-products GET and the public storefront read so the
    // saved reorder actually drives what this endpoint returns. sort_order is NOT NULL
    // (default 0), so no NULLS handling is needed; created_at ASC keeps the existing
    // default order for never-arranged services (matches the services public read).
    const services = await sql`
      SELECT * FROM provider_services
      WHERE provider_id = ${providerId}
      ORDER BY is_featured DESC, sort_order ASC, created_at ASC
    `;

    return Response.json({ services });
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[GET /api/providers/[id]/services] Error:", error.message);
    return Response.json({ error: "Failed to fetch services" }, { status: 500 });
  }
}

// Create a service for this provider — owner|admin only. name required; active
// defaults true.
async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const providerId = params.id;
    const userId = await resolveUserId(session.user.id);
    if (userId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    await requireProviderRole(providerId, userId);

    const body = (await request.json()) ?? {};

    if (!body.name) {
      return Response.json({ error: "name is required" }, { status: 400 });
    }

    const fieldError =
      invalidServiceFields(body) || invalidImageUrls(body.image_urls);
    if (fieldError) {
      return Response.json({ error: fieldError }, { status: 400 });
    }

    const {
      name,
      description,
      duration_min,
      price_cents,
      deposit_cents,
      active,
      image_urls,
      payment_policy,
      nightly_rate_cents,
    } = body;
    const images = Array.isArray(image_urls) ? image_urls : [];

    const created = await sql`
      INSERT INTO provider_services
        (provider_id, name, description, duration_min, price_cents, deposit_cents, active, image_urls, payment_policy, nightly_rate_cents)
      VALUES (
        ${providerId},
        ${name},
        ${description ?? null},
        ${duration_min ?? null},
        ${price_cents ?? null},
        ${deposit_cents ?? null},
        ${active === undefined ? true : active},
        ${images},
        ${payment_policy ?? "none"},
        ${nightly_rate_cents ?? null}
      )
      RETURNING *
    `;

    const service = await applyClientRules(created[0], body);
    return Response.json({ service }, { status: 201 });
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[POST /api/providers/[id]/services] Error:", error.message);
    return Response.json(
      { error: "Failed to create service" },
      { status: 500 },
    );
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
