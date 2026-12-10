/**
 * Pure decision for the EntryPoint gate, given the outcome of `GET /api/pets`
 * (and, secondarily, `GET /api/providers` — the businesses the account is active
 * staff of).
 *
 * The gate must distinguish the failure-vs-success outcomes that were previously
 * collapsed into "no pets → onboarding":
 *
 *   - auth invalid (401/403) → clear the stored session and go to login.
 *     Never onboarding: an expired token can't save an onboarding write either,
 *     which is how users got trapped.
 *   - network error / timeout / non-auth failure (5xx, unparseable body) →
 *     do NOT route to onboarding (a transient blip must not create a duplicate
 *     pet). Surface a retry state instead.
 *   - 200 OK → route on the data.
 *
 * ROLE-AWARE ENTRY (business mode): an account that is active staff of ≥1
 * provider is a BUSINESS account, not a pet owner. Such an account must NEVER be
 * pushed into "let's meet your dog" pet onboarding:
 *   - has pets → home (the pet app; a both-owner-AND-staff account keeps the pet
 *     app and reaches Business home from the More menu).
 *   - no pets but IS staff → Business home.
 *   - no pets and NOT staff → the normal pet onboarding.
 * The providers signal is best-effort: it only matters on the empty-pets branch,
 * and it degrades to "not a business" ([] / undefined) so a failed/absent
 * providers read never blocks the pet flow.
 *
 * Kept pure (no React, no side effects) so the routing logic is unit-testable
 * without the RN runtime. The caller performs the side effects (setAuth(null),
 * navigation, AsyncStorage).
 *
 * @param {object} outcome
 * @param {boolean} [outcome.networkError] - fetch threw (timeout / no network).
 * @param {number}  [outcome.status]       - HTTP status when a response arrived.
 * @param {boolean} [outcome.ok]           - response.ok.
 * @param {Array}   [outcome.pets]         - parsed pets array on a 200 response.
 * @param {Array}   [outcome.providers]    - providers the account is active staff
 *                                            of (best-effort; [] when none/unknown).
 * @param {boolean} [outcome.onboarded]    - this phone already completed onboarding for the signed-in
 *                                            account (AsyncStorage has_completed_onboarding, removed on
 *                                            sign-out). With it a network / server failure enters the app
 *                                            offline instead of the retry screen.
 * @param {Array}   [outcome.knownPets]    - pets this SESSION already had cached before this read
 *                                            (the React Query cache is cleared on every identity change,
 *                                            so they belong to the signed-in account). A 200 that comes
 *                                            back EMPTY while pets are known is a transient/empty read
 *                                            (identity not resolved, replica lag…), not "a new user":
 *                                            it must not throw an existing owner into the onboarding
 *                                            wizard (incident Oct 2026). A genuinely new account has no
 *                                            known pets and still reaches onboarding.
 * @returns {{ action: 'login' | 'home' | 'business' | 'onboarding' | 'error',
 *             destination?: string, clearSession?: boolean }}
 */
export function determinePetsRoute({
  networkError,
  status,
  ok,
  pets,
  providers,
  knownPets,
  onboarded,
} = {}) {
  // An owner who already finished onboarding on this phone, opening the app with no connection (airplane mode, a
  // reminder tapped in a dead zone): straight into the app, still signed in. The screens show what they can and
  // refresh by themselves once the phone is online; saves wait in the offline outbox. The retry screen used to be the
  // only way forward, and both of its other exits sign the user out (TestFlight build 43: "I got kicked").
  const canEnterOffline = onboarded === true;

  if (networkError) {
    return canEnterOffline
      ? { action: 'home', destination: '/(tabs)', offline: true }
      : { action: 'error' };
  }

  if (status === 401 || status === 403) {
    return { action: 'login', destination: '/welcome', clearSession: true };
  }

  if (!ok) {
    return canEnterOffline
      ? { action: 'home', destination: '/(tabs)', offline: true }
      : { action: 'error' };
  }

  if (pets && pets.length > 0) {
    return { action: 'home', destination: '/(tabs)' };
  }

  // Empty list, but this session already knows the account has pets → a blip, not a new user.
  if (Array.isArray(knownPets) && knownPets.length > 0) {
    return { action: 'home', destination: '/(tabs)' };
  }

  // No pets. A business account (active staff of ≥1 provider) goes to Business
  // home instead of pet onboarding.
  if (Array.isArray(providers) && providers.length > 0) {
    return { action: 'business', destination: '/business' };
  }

  return { action: 'onboarding', destination: '/onboarding' };
}

export default determinePetsRoute;
