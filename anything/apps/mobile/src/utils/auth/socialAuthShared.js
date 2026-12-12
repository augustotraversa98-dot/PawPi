// socialAuthShared — PURE helpers for the native social-login flows.
//
// Kept free of any native-module import (expo-apple-authentication / expo-crypto / expo-web-browser)
// so they can be unit-tested in jest without those modules, and so the entry-file import graph
// stays light. The side-effecting sign-in functions live in ./socialAuth.

// The custom-scheme URL the system-browser Google flow returns to. MUST match the app scheme
// ("pawpi" in app.json) and the server's /api/auth/mobile-return default + validation prefix.
export const AUTH_RETURN_URL = "pawpi://auth-callback";

// Android App Link return (server: anything/apps/web/src/app/api/utils/appLinks.js). On Android any app can claim the
// pawpi:// scheme; a verified https App Link opens only PawPi, and the server then puts the token in the URL fragment.
// Used only on Android builds made with EXPO_PUBLIC_ANDROID_APP_LINK_RETURN=1, and only once the server publishes
// /.well-known/assetlinks.json (ANDROID_APP_CERT_SHA256). Everything else keeps AUTH_RETURN_URL.
export const APP_LINK_RETURN_PATH = "/app/auth-callback";

// Read as literal process.env.EXPO_PUBLIC_* so Expo inlines them at build time (a computed read is undefined in a build).
const BUILD_ENV = {
  EXPO_PUBLIC_BASE_URL: process.env.EXPO_PUBLIC_BASE_URL,
  EXPO_PUBLIC_ANDROID_APP_LINK_RETURN: process.env.EXPO_PUBLIC_ANDROID_APP_LINK_RETURN,
};

export function authReturnUrl({ platform, env = BUILD_ENV } = {}) {
  const base = String(env?.EXPO_PUBLIC_BASE_URL || "").replace(/\/$/, "");
  if (platform === "android" && env?.EXPO_PUBLIC_ANDROID_APP_LINK_RETURN === "1" && base.startsWith("https://")) {
    return `${base}${APP_LINK_RETURN_PATH}`;
  }
  return AUTH_RETURN_URL;
}

// How long to keep looking for the sign-in link after the browser session already reported "dismissed". 8 s: on a slow
// device (BlueStacks) the router can take a few seconds to open the auth-callback route, and the BlueStacks test that
// signed in used this wait. A real cancel just keeps the button spinning a little longer.
export const LATE_RETURN_MS = 8000;
const LATE_POLL_MS = 100;

// The sign-in in progress (at most one), so the /app/auth-callback route can hand it the link. Null otherwise: a link
// that arrives when no sign-in is in progress is ignored, so a crafted link can't sign anyone into another account.
let pendingReturn = null;

/** Called by the /app/auth-callback route with the URL that opened it. True when a sign-in in progress took it. */
export function deliverAuthReturn(url) {
  return pendingReturn ? pendingReturn.offer(url) : false;
}

// Catch a sign-in return that expo-web-browser misses. On Android, openAuthSessionAsync races the app's "url" event
// against the app coming back to the foreground (which it reads as the user closing the browser). With the verified
// https App Link the url event never reaches JS at all (seen on BlueStacks, Android 16): the router still gets the link,
// with its #token, through the launch URL. So, started BEFORE the browser opens, this takes the link from any of:
//   subscribe(handler) → { remove() }   url events, e.g. (h) => Linking.addEventListener("url", h)
//   getUrl() → string | null            the latest link that opened the app, e.g. expo-linking getLinkingURL
//   deliverAuthReturn(url)              the /app/auth-callback route
// Only a url that starts with returnUrl, and is not the one that was there before the sign-in began, counts.
// take(ms) resolves with it (looking again every 100 ms for up to ms), else null. Always call stop().
export function listenForAuthReturn(subscribe, returnUrl, { getUrl } = {}) {
  const read = () => {
    try {
      return typeof getUrl === "function" ? getUrl() : null;
    } catch {
      return null;
    }
  };
  const before = read();
  let caught = null;
  let notify = null;
  const offer = (url) => {
    if (caught || typeof url !== "string" || !returnUrl || !url.startsWith(returnUrl) || url === before) return false;
    caught = url;
    if (notify) notify(url);
    return true;
  };
  const self = { offer };
  pendingReturn = self;
  const subscription = typeof subscribe === "function" ? subscribe((event) => offer(event?.url)) : null;
  let timer = null;
  let poll = null;
  const clear = () => {
    clearTimeout(timer);
    clearInterval(poll);
    notify = null;
  };
  return {
    take(ms = LATE_RETURN_MS) {
      offer(read());
      if (caught) return Promise.resolve(caught);
      return new Promise((resolve) => {
        notify = (url) => {
          clear();
          resolve(url);
        };
        poll = setInterval(() => offer(read()), LATE_POLL_MS);
        timer = setTimeout(() => {
          clear();
          resolve(null);
        }, ms);
      });
    },
    stop() {
      clear();
      if (pendingReturn === self) pendingReturn = null;
      subscription?.remove?.();
    },
  };
}

// Build the URL that starts the web Google OAuth inside the system browser. The server's
// /api/auth/mobile-start renders a self-submitting page that completes the OAuth and finally
// 302s to `returnUrl` carrying the session token.
export function buildGoogleStartUrl(baseUrl, returnUrl = AUTH_RETURN_URL) {
  const base = String(baseUrl || "").replace(/\/$/, "");
  return `${base}/api/auth/mobile-start?provider=google&return=${encodeURIComponent(returnUrl)}`;
}

// Parse the deep link the system browser hands back (e.g.
// pawpi://auth-callback?token=<jwt>&uid=<sub>&email=<..>&name=<..> or ...?error=unauthorized).
// Returns { jwt, user } on success, or null on cancel / error / missing token. Pure + defensive:
// custom-scheme URLs don't always parse cleanly through URL(), so we read the query manually.
export function parseAuthReturnUrl(url) {
  if (!url || typeof url !== "string") return null;

  // Take everything after the first '?' or '#'. Custom schemes (pawpi://) confuse URL(), so this
  // avoids depending on it.
  const qIndex = url.search(/[?#]/);
  if (qIndex === -1) return null;
  const query = url.slice(qIndex + 1);

  let params;
  try {
    params = new URLSearchParams(query);
  } catch {
    return null;
  }

  if (params.get("error")) return null;

  const jwt = params.get("token");
  if (!jwt) return null;

  const id = params.get("uid") || undefined;
  const email = params.get("email") || undefined;
  const name = params.get("name") || undefined;

  return { jwt, user: { id, email, name } };
}

// The error code a failed return carries (e.g. "unauthorized" when the server could not read a
// session), or null when the URL has none. Lets the caller show a Google-specific message instead
// of treating it like a dismissed browser.
export function parseAuthReturnError(url) {
  if (!url || typeof url !== "string") return null;
  const qIndex = url.search(/[?#]/);
  if (qIndex === -1) return null;
  try {
    return new URLSearchParams(url.slice(qIndex + 1)).get("error") || null;
  } catch {
    return null;
  }
}

// Decide which social buttons to render. Google shows when the backend has it enabled. Apple
// shows only on iOS AND when both the backend has it enabled and the device supports native
// Sign in with Apple (iOS 13+ — appleNativeAvailable). No "coming soon": a provider that isn't
// truly available simply isn't shown.
export function decideSocialButtons({ enabled, appleNativeAvailable, platform }) {
  const e = enabled || {};
  return {
    showGoogle: Boolean(e.google),
    showApple: platform === "ios" && Boolean(e.apple) && Boolean(appleNativeAvailable),
  };
}
