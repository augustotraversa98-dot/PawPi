// Android-only layer on top of app.json (Expo passes app.json's `expo` object in as `config`).
// iOS and shared settings stay in app.json; nothing here changes what the iOS build contains.

const fs = require("node:fs");
const path = require("node:path");
//
// Secrets never live in git. Optional values arrive from EAS as environment variables:
//   GOOGLE_SERVICES_JSON          EAS *file* env var → path to Firebase's google-services.json (FCM push)
//   GOOGLE_MAPS_ANDROID_API_KEY   EAS *string* env var → Maps SDK for Android key (in-app maps)
// With neither set the app still builds and runs: remote push stays off and maps degrade to an
// "Open in Maps" card (see src/utils/mapsAvailable.js).
//   HOG_PERSONAL_API_KEY + HOG_PROJECT_ID (+ HOG_HOST)  EAS *secret* env vars → upload JS source maps to PostHog so
//                                 crash stack traces read as our real files and lines (docs/observability/posthog.md).
//                                 Without both, the PostHog build plugin is left out and the build is unchanged.

// Permissions that libraries merge into the manifest but PawPi never uses. Blocking them keeps the
// Play listing honest (and avoids Google Play's photo/video permission declaration, because the
// system photo picker needs none on Android 13+).
const ANDROID_BLOCKED_PERMISSIONS = [
  "android.permission.READ_CONTACTS", // expo-contacts is installed but never imported
  "android.permission.WRITE_CONTACTS",
  "android.permission.SYSTEM_ALERT_WINDOW", // dev-menu overlay only
  "android.permission.ACTIVITY_RECOGNITION", // expo-sensors is installed but never imported
  "android.permission.READ_MEDIA_IMAGES", // expo-media-library (transitive) — image picker uses the photo picker
  "android.permission.READ_MEDIA_VIDEO",
  "android.permission.READ_MEDIA_AUDIO",
  "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
  // Advertising ID: no library declares it today (react-native-google-mobile-ads is excluded from autolinking), and
  // the Play Console "Advertising ID" answer is "No" — block it so a future dependency cannot add it silently.
  "com.google.android.gms.permission.AD_ID",
];

// Small status-bar icon for notifications: flat cream paw mark on transparent (Android only uses
// the alpha channel). Rendered from pawpi-brand-kit/logo/pawpi-paws-cream.svg by
// scripts/render-notification-icon.js (`npm run icon:notification`, macOS) — never redraw it.
const NOTIFICATION_ICON = "./assets/images/notification-icon.png";
const BRAND_CORAL = "#FF6F61";

// locales/*.json hold only iOS Info.plist keys (CFBundleDisplayName, NS…UsageDescription): iOS shows them in its
// permission prompts. Expo copies a locale file's top-level keys to BOTH platforms, so Android got them as
// values-b+en/values-b+es strings.xml with no default-locale entry, and release lint (ExtraTranslation) stopped
// EAS build 2. Nesting each file under `ios` is Expo's own per-platform form: iOS receives exactly the same strings,
// Android receives none (it localizes its permission dialogs itself).
function iosOnlyLocales(locales) {
  if (!locales) return locales;
  return Object.fromEntries(
    Object.entries(locales).map(([lang, file]) => {
      if (typeof file !== "string") return [lang, file];
      const strings = JSON.parse(fs.readFileSync(path.join(__dirname, file), "utf8"));
      return [lang, { ios: strings }];
    }),
  );
}

// PostHog source map upload runs inside the native build (Xcode bundle phase / Gradle task) and FAILS the build when it
// cannot authenticate, so the plugin is added only when the credentials are present. The key needs only the
// `error_tracking:write` scope. skipOnConflict: a rebuild of the same bundle does not fail on an existing upload.
// patchMainActivityNewIntent off: we take the source map upload only, not the plugin's MainActivity change.
function posthogSourceMapsEnabled(env = process.env) {
  return Boolean(env.HOG_PERSONAL_API_KEY && env.HOG_PROJECT_ID);
}
const POSTHOG_EXPO_PLUGIN = [
  "posthog-react-native/expo",
  { skipOnConflict: true, patchMainActivityNewIntent: false },
];

module.exports = ({ config }) => {
  const plugins = (config.plugins || []).map((plugin) => {
    const name = Array.isArray(plugin) ? plugin[0] : plugin;
    if (name !== "expo-notifications") return plugin;
    const options = Array.isArray(plugin) ? plugin[1] || {} : {};
    return ["expo-notifications", { ...options, icon: NOTIFICATION_ICON, color: BRAND_CORAL }];
  });
  if (posthogSourceMapsEnabled()) plugins.push(POSTHOG_EXPO_PLUGIN);

  const android = {
    ...config.android,
    blockedPermissions: ANDROID_BLOCKED_PERMISSIONS,
  };

  if (process.env.GOOGLE_SERVICES_JSON) {
    android.googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  }

  if (process.env.GOOGLE_MAPS_ANDROID_API_KEY) {
    android.config = {
      ...(config.android && config.android.config),
      googleMaps: { apiKey: process.env.GOOGLE_MAPS_ANDROID_API_KEY },
    };
  }

  return { ...config, plugins, android, locales: iosOnlyLocales(config.locales) };
};

module.exports.ANDROID_BLOCKED_PERMISSIONS = ANDROID_BLOCKED_PERMISSIONS;
module.exports.posthogSourceMapsEnabled = posthogSourceMapsEnabled;
