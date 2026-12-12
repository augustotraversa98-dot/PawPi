// Guards the Android layer in app.config.js: it must never disturb iOS settings and must keep
// secrets out of git (they only arrive through EAS env vars).

const base = require("./app.json").expo;

function build(env = {}) {
  const saved = { ...process.env };
  delete process.env.GOOGLE_SERVICES_JSON;
  delete process.env.GOOGLE_MAPS_ANDROID_API_KEY;
  delete process.env.HOG_PERSONAL_API_KEY;
  delete process.env.HOG_PROJECT_ID;
  Object.assign(process.env, env);
  jest.resetModules();
  try {
    return require("./app.config.js")({ config: JSON.parse(JSON.stringify(base)) });
  } finally {
    process.env = saved;
  }
}

describe("app.config.js", () => {
  it("leaves iOS and shared config untouched", () => {
    const cfg = build();
    expect(cfg.ios).toEqual(base.ios);
    expect(cfg.scheme).toBe("pawpi");
    expect(cfg.android.package).toBe("com.pawpi.app");
    expect(cfg.android.adaptiveIcon).toEqual(base.android.adaptiveIcon);
  });

  it("blocks permissions PawPi never uses but keeps the ones it does", () => {
    const cfg = build();
    for (const p of [
      "android.permission.READ_CONTACTS",
      "android.permission.WRITE_CONTACTS",
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.READ_MEDIA_IMAGES",
      "android.permission.READ_MEDIA_VIDEO",
      "android.permission.READ_MEDIA_AUDIO",
      "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
      "android.permission.ACTIVITY_RECOGNITION",
      "com.google.android.gms.permission.AD_ID",
    ]) {
      expect(cfg.android.blockedPermissions).toContain(p);
    }
    // Things the app really uses must never be blocked.
    for (const used of ["CAMERA", "RECORD_AUDIO", "ACCESS_FINE_LOCATION", "READ_CALENDAR", "WRITE_CALENDAR", "POST_NOTIFICATIONS", "READ_EXTERNAL_STORAGE"]) {
      expect(cfg.android.blockedPermissions).not.toContain(`android.permission.${used}`);
    }
    expect(cfg.android.permissions).toEqual(base.android.permissions);
  });

  it("gives expo-notifications the brand small icon + coral accent", () => {
    const cfg = build();
    const entry = cfg.plugins.find((p) => Array.isArray(p) && p[0] === "expo-notifications");
    expect(entry[1]).toMatchObject({ icon: "./assets/images/notification-icon.png", color: "#FF6F61" });
    expect(cfg.plugins.filter((p) => (Array.isArray(p) ? p[0] : p) === "expo-notifications")).toHaveLength(1);
  });

  it("adds the Firebase file and Maps key only when EAS provides them", () => {
    const none = build();
    expect(none.android.googleServicesFile).toBeUndefined();
    expect(none.android.config).toBeUndefined();

    const withEnv = build({ GOOGLE_SERVICES_JSON: "/eas/google-services.json", GOOGLE_MAPS_ANDROID_API_KEY: "k" });
    expect(withEnv.android.googleServicesFile).toBe("/eas/google-services.json");
    expect(withEnv.android.config.googleMaps.apiKey).toBe("k");
  });

  // EAS build 2 failed in release lint (ExtraTranslation): the iOS-only locales/*.json keys were written into
  // Android's values-b+en/values-b+es strings.xml. Resolve them exactly the way Expo's prebuild plugins do.
  describe("locales (iOS permission prompts)", () => {
    const { getResolvedLocalesAsync } = require("@expo/config-plugins/build/utils/locales");

    it("gives iOS exactly the same strings as app.json's locale files", async () => {
      const before = await getResolvedLocalesAsync(__dirname, base.locales, "ios");
      const after = await getResolvedLocalesAsync(__dirname, build().locales, "ios");
      expect(Object.keys(before).sort()).toEqual(["en", "es"]);
      expect(before.en.NSCameraUsageDescription).toBeTruthy();
      expect(after).toEqual(before);
    });

    it("gives Android none of them (no values-b+* strings without a default)", async () => {
      const android = await getResolvedLocalesAsync(__dirname, build().locales, "android");
      expect(android).toEqual({ en: {}, es: {} });
    });
  });

  describe("PostHog source map upload", () => {
    const hasPlugin = (cfg) =>
      cfg.plugins.some((p) => (Array.isArray(p) ? p[0] : p) === "posthog-react-native/expo");

    it("is left out without credentials, so the build cannot fail on a missing key", () => {
      expect(hasPlugin(build())).toBe(false);
      expect(hasPlugin(build({ HOG_PERSONAL_API_KEY: "phx_test" }))).toBe(false);
      expect(hasPlugin(build({ HOG_PROJECT_ID: "1" }))).toBe(false);
    });

    it("is added once with both credentials, without the MainActivity patch", () => {
      const cfg = build({ HOG_PERSONAL_API_KEY: "phx_test", HOG_PROJECT_ID: "1" });
      const entries = cfg.plugins.filter((p) => Array.isArray(p) && p[0] === "posthog-react-native/expo");
      expect(entries).toHaveLength(1);
      expect(entries[0][1]).toEqual({ skipOnConflict: true, patchMainActivityNewIntent: false });
      expect(cfg.ios).toEqual(base.ios);
    });

    it("never puts the key into the app config", () => {
      const cfg = build({ HOG_PERSONAL_API_KEY: "phx_secret_value", HOG_PROJECT_ID: "1" });
      expect(JSON.stringify(cfg)).not.toContain("phx_secret_value");
    });
  });
});
