import { reportNotificationDisplay, REPORT_NOTIFICATION_TYPES } from "./reportNotifications";

// TestFlight build 50: a "not a pet" report reached the moderator's bell as "Dueño/a · Novedad" and opened the feed.
// Every moderation notification now reads clearly in both languages and opens the right place.

const locales = { en: require("../i18n/locales/en.json"), es: require("../i18n/locales/es.json") };
const fill = (s, vars = {}) => s.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => vars[k]);
const tFor = (lang) => (key, vars) => {
  const v = key.split(".").reduce((o, k) => (o == null ? o : o[k]), locales[lang]);
  if (typeof v !== "string") throw new Error(`missing ${lang} key ${key}`);
  return fill(v, vars);
};
const body = (o) => JSON.stringify({ report_id: 3, target_type: "post", target_id: 71, reason: "not_a_pet", ...o });
const RULES = "https://www.pawpi.info/terms";

describe.each(["en", "es"])("report notifications (%s)", (lang) => {
  const t = tFor(lang);

  test("the moderator's new-report row names what was reported and opens the console", () => {
    const d = reportNotificationDisplay(
      { type: "report_received", body: body({ console_url: "https://admin-console.pawpi.info/moderation" }) },
      t,
    );
    expect(d.title).toBe(t("reportNotif.receivedTitle"));
    expect(d.message).toContain(t("moderation.reasonNotAPet"));
    expect(d.externalUrl).toBe("https://admin-console.pawpi.info/moderation");
    expect(d.title).not.toMatch(/Dueño|Pet parent/);
  });

  test("an old new-report row (no console link) stays on screen", () => {
    const d = reportNotificationDisplay({ type: "report_received", body: body({}) }, t);
    expect(d.externalUrl).toBeNull();
    expect(d.staysOnScreen).toBe(true);
  });

  test("the reporter is thanked and told it was removed, with the preset and the team's note", () => {
    const d = reportNotificationDisplay(
      { type: "report_resolved", body: body({ outcome: "actioned", preset: "removed_not_a_pet", note: "Gracias" }) },
      t,
    );
    expect(d.title).toBe(t("reportNotif.removedTitle"));
    expect(d.message).toContain(t("reportNotif.preset.removed_not_a_pet"));
    expect(d.message).toContain(t("reportNotif.note", { note: "Gracias" }));
    expect(d.staysOnScreen).toBe(true);
  });

  test("a report that was not upheld opens the post", () => {
    const d = reportNotificationDisplay({ type: "report_resolved", body: body({ outcome: "dismissed" }) }, t);
    expect(d.title).toBe(t("reportNotif.keptTitle"));
    expect(d.route).toEqual({ pathname: "/post", params: { postId: "71" } });
  });

  test("the author is told their content was removed, never who reported it", () => {
    const d = reportNotificationDisplay(
      { type: "content_removed", body: body({ preset: "removed_repeat" }) },
      t,
      { rulesUrl: RULES },
    );
    expect(d.title).toBe(t("reportNotif.authorTitle", { target: t("reportNotif.ownTarget.post") }));
    expect(d.message).not.toContain(t("reportNotif.preset.removed_repeat"));
    expect(d.externalUrl).toBe(RULES);
  });

  test("an unknown content type still reads naturally", () => {
    const d = reportNotificationDisplay({ type: "report_resolved", body: body({ outcome: "actioned", target_type: "x" }) }, t);
    expect(d.message).toContain(t("reportNotif.target.other"));
  });
});

test("all three types are handled", () => {
  expect([...REPORT_NOTIFICATION_TYPES].sort()).toEqual(["content_removed", "report_received", "report_resolved"]);
});
