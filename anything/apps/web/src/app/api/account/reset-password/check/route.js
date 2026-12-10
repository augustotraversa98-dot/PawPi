import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";
import { hashResetToken } from "@/app/api/utils/passwordResetToken";

// POST /api/account/reset-password/check — is this emailed reset link still redeemable?
//
// Called by /account/reset-password when it opens, so an expired or already-used link shows
// "this link has expired" straight away instead of after the user types a new password twice.
// It changes nothing: the token is NOT burned, and the submit route still re-checks everything
// (app_consume_password_reset_token), so this is a UX hint, never the security boundary.
//
// Body: { token }. POST (not GET) so the token never lands in a query string or access log.
//
// Answer: { status: "valid" | "invalid" | "unknown" }.
//   • "invalid" collapses unknown / used / expired into one answer, same as the submit route.
//   • "unknown" means we could not check (DB error, or migration 0172 not applied yet). The page
//     then shows the form exactly as before, so this route can ship ahead of the migration.

async function POST(request) {
  const body = (await request.json().catch(() => ({}))) ?? {};
  const token = typeof body.token === "string" ? body.token : "";
  if (!token) return Response.json({ status: "invalid" }, { status: 200 });

  try {
    const rows = await withSavepoint(
      () => sql`SELECT app_check_password_reset_token(${hashResetToken(token)}) AS valid`,
    );
    return Response.json(
      { status: rows?.[0]?.valid === true ? "valid" : "invalid" },
      { status: 200 },
    );
  } catch (error) {
    console.error("[POST /api/account/reset-password/check] Error:", error?.message);
    return Response.json({ status: "unknown" }, { status: 200 });
  }
}

// Per sender (signed out) — the same answer whatever the email/token, so the 429 says nothing about any account.
const wrappedPOST = withRequestContext(withRateLimit("password_reset_check", POST));
export { wrappedPOST as POST };
