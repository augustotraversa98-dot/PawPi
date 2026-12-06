// Which session a request is acting as, when it carries BOTH a Bearer token and a session cookie.
//
// @auth/core's getToken reads the session COOKIE first and only falls back to the Authorization header when there is no
// cookie. The mobile app authenticates with a Bearer token, but its native HTTP stack (NSURLSession / OkHttp) shares a
// cookie jar with the email sign-in WebView, and signing out of the app never empties that jar. So after "sign in by
// email as A, sign out, continue with Google as B", every request carried B's Bearer token AND A's leftover cookie, and
// the server answered as A: B landed in A's account (the "every Google account lands on Mango" bug, Dec 2026), and the
// rolling refresh could even hand A's token to the app as B's "refreshed" one.
//
// The Bearer token is the identity the caller chose on purpose; a cookie can be a leftover. So when a request carries a
// Bearer token, the token is read from the header alone. Requests without one (the website) are unchanged.

const BEARER = /^Bearer\s+\S+/;

/** @returns {boolean} whether the request carries a non-empty `Authorization: Bearer …` header */
export function hasBearerToken(headers) {
  return BEARER.test(headers?.get?.('authorization') ?? '');
}

/**
 * What to hand getToken({ req }) so a Bearer token wins over any session cookie: the request itself when it has no
 * Bearer token, otherwise its headers without the Cookie header (getToken only reads the headers).
 */
export function bearerFirstRequest(req) {
  const headers = req?.headers;
  if (!hasBearerToken(headers)) return req;
  const withoutCookie = new Headers(headers);
  withoutCookie.delete('cookie');
  return { headers: withoutCookie };
}
