import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { sendEmail } from "@/app/api/utils/email";
import {
  codeExpiry,
  emailVerificationStatus,
  hashVerificationCode,
  newVerificationCode,
} from "@/app/api/utils/emailVerification";
import { codeLang, verificationEmailBody } from "@/app/api/utils/emailVerificationEmail";

// POST /api/account/email-verification/send { lang? } — email the signed-in person a 6-digit code (migration 0197).
// Opening the "Confirm your email" sheet calls this straight away, so nobody has to press "Send" first.
//   200 { verified: true }                   already confirmed (or Google/Apple): nothing sent
//   200 { sent: true, email: "t***@gmail.com" } a code is on its way (also when the per-hour throttle held it back:
//                                            the newest code still works, and saying "sent" never leaks anything)
//   400 { code: "no_email" }                 the account has no address to confirm
//   401 · 429 (5 sends an hour per person)

export function maskEmail(email) {
  const [user, domain] = String(email).split("@");
  if (!domain) return "***";
  return `${user.slice(0, 1)}***@${domain}`;
}

async function POST(request) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) ?? {};
  const authUserId = session.user.id;

  const status = await emailVerificationStatus(authUserId);
  if (status.verified) return Response.json({ verified: true });
  if (!status.email) return Response.json({ error: "This account has no email", code: "no_email" }, { status: 400 });

  const limited = await enforceRateLimit("email_verify_send", request, { subject: `auth:${authUserId}` });
  if (limited) return limited;

  const code = newVerificationCode();
  const [row] = await sql`
    SELECT app_create_email_verification_code(
      ${authUserId}, ${hashVerificationCode(authUserId, code)}, ${status.email}, ${codeExpiry().toISOString()}
    ) AS id
  `;
  if (row?.id != null) {
    const { subject, text, html } = verificationEmailBody(code, codeLang(body.lang));
    await sendEmail({ to: status.email, subject, text, html });
  }
  return Response.json({ sent: true, email: maskEmail(status.email) });
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
