import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { verifyOptOut } from "@/app/api/utils/clinicInvites";

// GET|POST /api/clinic-invites/opt-out?t=<signed> — the unsubscribe link of an invitation email: no clinic's
// invitation goes to that address again (migration 0215). PUBLIC: the signature is the credential.
//   GET  asks first, because mail scanners open every link of an email
//   POST does it: the button of that page, and the one-click unsubscribe of mail apps (RFC 8058)
const page = (title, body, status = 200) =>
  new Response(
    `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>PawPi</title></head>
<body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#FFF7EF;color:#3B241B;margin:0;padding:48px 24px;text-align:center">
<h1 style="font-size:22px;margin:0 0 12px">${title}</h1><div style="font-size:16px;line-height:1.5">${body}</div></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
const badLink = () => page("Este enlace no es válido · This link is not valid", "", 400);

async function GET(request) {
  if (!verifyOptOut(new URL(request.url).searchParams.get("t"))) return badLink();
  return page(
    "¿No querés más invitaciones? · No more invitations?",
    `<form method="post"><button style="background:#FF6F61;color:#3B241B;border:0;border-radius:12px;padding:14px 22px;font-size:16px;font-weight:700">No quiero más · Stop them</button></form>`,
  );
}

async function POST(request) {
  const inviteId = verifyOptOut(new URL(request.url).searchParams.get("t"));
  if (!inviteId) return badLink();
  try {
    await sql`SELECT app_clinic_invite_opt_out(${inviteId})`;
  } catch (error) {
    console.error("[POST /api/clinic-invites/opt-out] Error:", error.message);
    // Never say it worked when it did not.
    return page("Algo salió mal · Something went wrong", "Probá de nuevo en un rato.<br>Try again in a while.", 500);
  }
  return page(
    "Listo, no te escribimos más · Done",
    "Ninguna veterinaria te va a mandar otra invitación a PawPi a este email.<br>No clinic will send another PawPi invitation to this email.",
  );
}

const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
