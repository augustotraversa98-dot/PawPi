import { AuthError } from '@auth/core/errors';

/**
 * Wraps the @auth/core auth handler. Some of its error paths (a stale/garbage OAuth callback state,
 * an unsupported action, a scanner probing a disabled provider type) throw instead of returning a
 * Response, so without this they fall through to the app's generic onError and answer a
 * client-caused auth hiccup with a counted-as-us "Internal server error" 500 (the top 5xx route in
 * production health digests). These are not our bugs: answer 400 and send the caller back to sign in.
 */
export function authErrorGuard(handler) {
  return async (c, next) => {
    try {
      return await handler(c, next);
    } catch (err) {
      if (err instanceof AuthError) {
        console.error('[auth handler]', err);
        return c.json({ error: 'Sign-in request expired or invalid. Please try again.' }, 400);
      }
      throw err;
    }
  };
}
