// Android App Links for the Google sign-in hand-back.
//
// Today the system browser hands the session token back on pawpi://auth-callback. On Android ANY app can declare the
// pawpi:// scheme, so a malicious app could be offered that link. A verified App Link (https://www.pawpi.info/app/
// auth-callback) can only open the app whose signing certificate is listed in /.well-known/assetlinks.json, so no other
// app can receive it. The token rides in the URL FRAGMENT on that https link, so it is never sent to any server (not
// even ours) if the link ends up loading as a page.
//
// Dark until both are set up:
//   - ANDROID_APP_CERT_SHA256 on Railway: the Play app-signing certificate's SHA-256 (Play Console → Test and release →
//     App integrity → App signing), "AA:BB:…" (32 bytes). Comma-separate several (e.g. the upload key too). Unset:
//     /.well-known/assetlinks.json stays a 404, as today.
//   - an app build with EXPO_PUBLIC_ANDROID_APP_LINK_RETURN=1 (asks for the https return instead of pawpi://).
// Old app builds keep asking for pawpi://auth-callback, which keeps working unchanged.

import { cspNonce } from "@/app/api/utils/securityHeaders";

export const ANDROID_PACKAGE = "com.pawpi.app";
export const ASSET_LINKS_PATH = "/.well-known/assetlinks.json";
export const APP_LINK_RETURN_PATH = "/app/auth-callback";
export const APP_SCHEME = "pawpi://";
const CANONICAL_ORIGIN = "https://www.pawpi.info";
const FINGERPRINT_RE = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/;

/** The valid SHA-256 fingerprints from ANDROID_APP_CERT_SHA256 (upper-cased, colon form); [] when unset or all invalid. */
export function appCertFingerprints(env = process.env) {
  return String(env.ANDROID_APP_CERT_SHA256 || "")
    .split(/[\s,]+/)
    .map((f) => f.trim().toUpperCase())
    .filter((f) => FINGERPRINT_RE.test(f));
}

/** The Digital Asset Links statement list, or null when no certificate is configured. */
export function assetLinksDocument(env = process.env) {
  const fingerprints = appCertFingerprints(env);
  if (fingerprints.length === 0) return null;
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: fingerprints },
    },
  ];
}

function allowedOrigins(env) {
  const origins = new Set([CANONICAL_ORIGIN]);
  try {
    const own = new URL(env.AUTH_URL || "");
    if (own.protocol === "https:") origins.add(own.origin);
  } catch {
    // no AUTH_URL: the canonical origin only
  }
  return origins;
}

/** Whether a sign-in may hand the token back to `target`: the app scheme, or exactly our https App Link path. */
export function isAllowedAuthReturn(target, env = process.env) {
  if (typeof target !== "string" || !target) return false;
  if (target.startsWith(APP_SCHEME)) return true;
  try {
    const url = new URL(target);
    return (
      url.protocol === "https:" &&
      allowedOrigins(env).has(url.origin) &&
      url.pathname === APP_LINK_RETURN_PATH &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

/** Fragment for an https (App Link) return so the token never reaches a server; query for the app scheme. */
export const authReturnSeparator = (target) => (target.startsWith("https://") ? "#" : target.includes("?") ? "&" : "?");

// Shown only if the App Link opened as a web page (app not installed, or the link not verified yet). It reads the
// fragment in the browser and offers a button that opens ONLY com.pawpi.app (an Android intent URL with the package
// named), never "any app that claims pawpi://". No token is ever sent to a server from here.
const fallbackHtml = (nonce) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>PawPi</title>
<style>body{margin:0;background:#FFF7EF;color:#3B241B;font-family:Nunito,system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center}
main{padding:24px;max-width:360px}h1{font-weight:800;letter-spacing:-0.02em;font-size:24px}a{display:inline-block;margin-top:16px;background:#FF6F61;color:#FFF7EF;padding:14px 22px;border-radius:14px;font-weight:800;text-decoration:none}</style>
</head><body><main><h1 id="t">Back to PawPi</h1><p id="b">Tap below to finish signing in.</p><a id="go" href="#">Open PawPi</a></main>
<script${nonce ? ` nonce="${nonce}"` : ""}>
(function(){
  var es = (navigator.language || "").toLowerCase().indexOf("es") === 0;
  if (es) { document.getElementById("t").textContent = "Volver a PawPi"; document.getElementById("b").textContent = "Tocá abajo para terminar de entrar."; document.getElementById("go").textContent = "Abrir PawPi"; }
  var frag = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
  document.getElementById("go").href = "intent://auth-callback?" + frag + "#Intent;scheme=pawpi;package=${ANDROID_PACKAGE};end";
})();
</script></body></html>`;

/** Hono middleware: /.well-known/assetlinks.json (when configured) and the App Link fallback page. GET/HEAD only. */
export function appLinks() {
  return async (c, next) => {
    const method = c.req.method;
    if (method !== "GET" && method !== "HEAD") return next();
    const path = c.req.path;
    if (path === ASSET_LINKS_PATH) {
      const doc = assetLinksDocument();
      if (!doc) return next();
      return new Response(method === "HEAD" ? null : JSON.stringify(doc), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" },
      });
    }
    if (path === APP_LINK_RETURN_PATH) {
      return new Response(method === "HEAD" ? null : fallbackHtml(cspNonce()), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "X-Robots-Tag": "noindex",
        },
      });
    }
    return next();
  };
}
