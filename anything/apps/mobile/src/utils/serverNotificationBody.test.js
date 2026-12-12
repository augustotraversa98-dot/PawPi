import { localizeServerBody } from "./serverNotificationBody";

const es = require("../i18n/locales/es.json").notifications;
const fill = (s, vars = {}) => s.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => vars[k]);
const t = (key, vars) => fill(es[key.replace("notifications.", "")], vars);

describe("localizeServerBody (Spanish bell)", () => {
  test("re-renders the English food-recall sentence in Spanish, keeping the reason", () => {
    const out = localizeServerBody({ type: "food_recall", body: "A product matching your pet's food was recalled: Salmonella" }, t);
    expect(out).toBe(fill(es.foodRecallBody, { reason: "Salmonella" }));
    expect(out).not.toMatch(/recalled/);
  });
  test("re-renders old English lost-pet alerts", () => {
    expect(localizeServerBody({ type: "lost_alert", body: "Rex is missing near Palermo. Keep an eye out!" }, t)).toBe(
      fill(es.lostAlertBodyNear, { name: "Rex", area: "Palermo" }),
    );
    expect(localizeServerBody({ type: "lost_alert", body: "Rex is missing. Keep an eye out!" }, t)).toBe(
      fill(es.lostAlertBody, { name: "Rex" }),
    );
    expect(localizeServerBody({ type: "lost_alert", body: "New sighting reported for your lost pet" }, t)).toBe(es.lostSightingBody);
  });
  test("leaves already-localized or unknown text alone", () => {
    expect(localizeServerBody({ type: "lost_alert", body: "Rex se perdió. ¡Prestá atención!" }, t)).toBe("Rex se perdió. ¡Prestá atención!");
    expect(localizeServerBody({ type: "other", body: "hola" }, t)).toBe("hola");
  });
  test("never shows a raw JSON body (a type newer than this build)", () => {
    const body = '{"service":"Chequeos","provider":"Vet Krauss","date":"2026-12-25","time":"17:30"}';
    expect(localizeServerBody({ type: "some_future_type", body }, t)).toBe(es.newActivity);
    // Text that only looks a bit like JSON is still shown as written.
    expect(localizeServerBody({ type: "other", body: "{hola}" }, t)).toBe("{hola}");
  });
  test("an empty body falls back to the generic line", () => {
    expect(localizeServerBody({ type: "food_recall", body: "" }, t)).toBe(es.newActivity);
  });
});
