// Decide what "/" should do from the session state. Pure leaf module (no auth /
// react imports) so it can be unit-tested without the build-only `@auth/create`
// alias. Consumes ProviderShell's useUser({ user, loading }) contract.
//   - "loading"  → session unknown: render nothing (the business link below would otherwise flash).
//   - "landing"  → everyone else, signed in or not: the public homepage.
//
// "/" used to send every signed-in visitor to /provider. That made the public site unreachable for anyone with a
// session on www (a business owner, an admin): pawpi.info → www.pawpi.info/ → /provider, every time, and the panel had
// no way back. Sign-in already lands on /provider by its own callbackUrl, so the redirect bought nothing. A signed-in
// visitor now sees the homepage with a "Go to your business panel" link instead of the business sign-in link.
export function resolveHomeView({ loading }) {
  if (loading) return "loading";
  return "landing";
}
