import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { hashVerificationCode } from "@/app/api/utils/emailVerification";

// POST /api/account/email-verification/confirm { code } — check the 6-digit code (migration 0197).
//   200 { verified: true }
//   400 { code: "wrong_code" }     try again (5 wrong guesses burn the code)
//   400 { code: "code_expired" }   no live code: ask for a new one
//   401 · 429 (10 tries per 10 minutes per person)

async function POST(request) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) ?? {};
  const code = typeof body.code === "string" || typeof body.code === "number" ? String(body.code).replace(/\D/g, "") : "";
  if (code.length !== 6) {
    return Response.json({ error: "Enter the 6-digit code", code: "wrong_code" }, { status: 400 });
  }
  const authUserId = session.user.id;

  const limited = await enforceRateLimit("email_verify_confirm", request, { subject: `auth:${authUserId}` });
  if (limited) return limited;

  const [row] = await sql`
    SELECT app_confirm_email_verification_code(${authUserId}, ${hashVerificationCode(authUserId, code)}) AS result
  `;
  if (row?.result === "verified") return Response.json({ verified: true });
  if (row?.result === "wrong") {
    return Response.json({ error: "That code isn't right", code: "wrong_code" }, { status: 400 });
  }
  return Response.json({ error: "That code has expired", code: "code_expired" }, { status: 400 });
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
