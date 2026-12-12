// iOS / Android: the PostHog SDK class. Kept in a .native file so the web bundle never includes the SDK.
export function loadPostHog() {
  // eslint-disable-next-line global-require
  const mod = require('posthog-react-native');
  return mod?.PostHog ?? mod?.default ?? null;
}
