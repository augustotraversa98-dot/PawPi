import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { isRailConfigured } from "@/app/api/utils/payments/config";

// GET /api/providers/[id]/donation-options — how a signed-in person can donate to this place, so the app shows
// "Donar a este lugar" only when it leads somewhere (no dead buttons).
//   → { mercadopago: boolean, transfer: string | null }
//   • mercadopago — the platform's Mercado Pago keys are set AND the place has connected its own account, so a
//     checkout can be created (POST /api/payments/checkout, kind 'donation'; PawPi takes no commission on it).
//   • transfer — the alias, CBU or CVU the place typed in its panel (providers.donation_info, 0206), or null.
// Only published places answer; anything else is 404. The payment account is read through the DEFINER reader
// app_get_provider_payment_account (0072) and only its presence leaves this route, never a token.
// DEGRADE: before 0206 is applied donation_info reads as null through to_jsonb (no 42703).

const isIntId = (v) => /^\d+$/.test(String(v));

async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isIntId(params.id)) {
      return Response.json({ error: "Provider not found" }, { status: 404 });
    }

    const rows = await sql`
      SELECT
        NULLIF(btrim(to_jsonb(p)->>'donation_info'), '') AS donation_info,
        to_jsonb(p)->>'claim_status' AS claim_status,
        EXISTS (
          SELECT 1 FROM app_get_provider_payment_account(p.id, 'mercadopago') a
          WHERE a.access_token IS NOT NULL
        ) AS mp_connected
      FROM providers p
      WHERE p.id = ${params.id}::int AND p.status = 'published'
      LIMIT 1
    `;
    const row = rows?.[0];
    if (!row) {
      return Response.json({ error: "Provider not found" }, { status: 404 });
    }

    // An unclaimed listing can't take a checkout (the checkout answers 409 provider_unclaimed).
    const claimed = row.claim_status == null || row.claim_status === "claimed";
    return Response.json({
      mercadopago: claimed && row.mp_connected === true && isRailConfigured("mercadopago"),
      transfer: row.donation_info ?? null,
    });
  } catch (error) {
    console.error("[GET /api/providers/[id]/donation-options] Error:", error.message);
    return Response.json({ error: "Failed to load donation options" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
