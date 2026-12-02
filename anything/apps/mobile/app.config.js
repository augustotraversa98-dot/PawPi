// Android-only layer on top of app.json (Expo passes app.json's `expo` object in as `config`).
// iOS and shared settings stay in app.json; nothing here changes the iOS build.
//
// Secrets never live in git. Optional values arrive from EAS as environment variables:
//   GOOGLE_SERVICES_JSON          EAS *file* env var → path to Firebase's google-services.json (FCM push)
//   GOOGLE_MAPS_ANDROID_API_KEY   EAS *string* env var → Maps SDK for Android key (in-app maps)
// With neither set the app still builds and runs: remote push stays off and maps degrade to an
// "Open in Maps" card (see src/utils/mapsAvailable.js).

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

module.exports = ({ config }) => {
  const plugins = (config.plugins || []).map((plugin) => {
    const name = Array.isArray(plugin) ? plugin[0] : plugin;
    if (name !== "expo-notifications") return plugin;
    const options = Array.isArray(plugin) ? plugin[1] || {} : {};
    return ["expo-notifications", { ...options, icon: NOTIFICATION_ICON, color: BRAND_CORAL }];
  });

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

  return { ...config, plugins, android };
};

module.exports.ANDROID_BLOCKED_PERMISSIONS = ANDROID_BLOCKED_PERMISSIONS;
