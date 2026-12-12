// @vitest-environment node
// What the server fills in deterministically when the model reads a sentence but leaves part of it out (Tats, 2026-12-12):
//   • a medicine "cada 12 horas" with no repeat or times → repeat daily at 08:00 and 20:00, so its reminder is offered;
//   • "por 7 días" with no course_days → the course ends on the 7th day;
//   • food "200 gramos de carne" all in amount → amount 200 g, food carne.
// The model is MOCKED (as in fixtures.test.js): each case pins the answer a model gave and proves what the server does.

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { parseSmartEntry } from "./parse";
import { courseDays, medicationTimes } from "./frequency";

const TODAY = "2026-12-12";
const PHOEBE = { species: "dog", birthday: "2020-05-10", ageMonths: 79, petName: "Phoebe" };

const m = (type, source_quote, fields = {}, extra = {}) => ({
  type,
  source_quote,
  confidence: "high",
  fields: Object.entries(fields).map(([key, value]) => ({ key, value: String(value) })),
  question: "",
  question_field: "",
  ...extra,
});

async function run(text, modelItems, { locale = "es" } = {}) {
  const callModel = vi.fn(async () => ({ items: modelItems }));
  return parseSmartEntry({ text, locale, timezone: "America/Argentina/Buenos_Aires", today: TODAY, ...PHOEBE }, { callModel });
}

const only = (result, type) => result.items.filter((i) => i.type === type && !i.suggested);
const suggestions = (result) => result.items.filter((i) => i.suggested);

beforeEach(() => vi.stubEnv("ANTHROPIC_API_KEY", "test-key"));
afterEach(() => vi.unstubAllEnvs());

describe("frequency table (the same fixtures as the app's medicationFrequency)", () => {
  it.each([
    ["cada 12 horas", ["08:00", "20:00"]],
    ["Cada 12 hs", ["08:00", "20:00"]],
    ["cada doce horas", ["08:00", "20:00"]],
    ["12/12", ["08:00", "20:00"]],
    ["q12h", ["08:00", "20:00"]],
    ["twice a day", ["08:00", "20:00"]],
    ["two times a day", ["08:00", "20:00"]],
    ["dos veces al día", ["08:00", "20:00"]],
    ["cada 8 horas", ["06:00", "14:00", "22:00"]],
    ["every 8 hours", ["06:00", "14:00", "22:00"]],
    ["cada 6 horas", ["00:00", "06:00", "12:00", "18:00"]],
    ["tres veces al día", ["08:00", "14:00", "20:00"]],
    ["una vez al día", ["09:00"]],
    ["cada 24 horas", ["09:00"]],
  ])("%s", (text, times) => expect(medicationTimes(text)).toEqual(times));

  it.each(["", "cuando le duela", "as needed", "dos veces por semana", "twice a week", "día por medio", "cada 48 horas", "el 12/12 le dieron un antibiótico"])(
    "no daily schedule for %p",
    (text) => expect(medicationTimes(text)).toBeNull(),
  );

  it("course lengths", () => {
    expect(courseDays("cada 12 horas por 7 días")).toBe(7);
    expect(courseDays("durante una semana")).toBe(7);
    expect(courseDays("for 10 days")).toBe(10);
    expect(courseDays("cada 12 horas")).toBeNull();
  });
});

describe("a medicine said with a frequency always gets its reminder", () => {
  it("Tats's sentence: 'un antibiótico. Cada 12 horas' with the model leaving repeat and times out", async () => {
    const text = "El veterinario le recetó a Phoebe, ¿cómo se dice?, un antibiótico. Cada 12 horas.";
    const r = await run(text, [m("medication", text, { name: "antibiótico", frequency: "cada 12 horas" })]);
    expect(only(r, "medication")[0].fields).toEqual({ name: "antibiótico", frequency: "cada 12 horas" });
    expect(suggestions(r)).toEqual([
      expect.objectContaining({
        type: "reminder",
        linked_to: "i1",
        basis: "owner_said",
        confidence: "high",
        missing: [],
        fields: { title: "antibiótico", care_type: "medication", next_due: TODAY, repeat: "daily", times: ["08:00", "20:00"] },
      }),
    ]);
  });

  it("the frequency only in the quote ('two times a day') still gives the doses", async () => {
    const text = "Phoebe takes Apoquel two times a day";
    const r = await run(text, [m("medication", text, { name: "Apoquel" })], { locale: "en" });
    expect(suggestions(r)[0].fields).toMatchObject({ repeat: "daily", times: ["08:00", "20:00"] });
  });

  it("'cada 8 horas' with ONE time from the model is three doses, evenly spaced", async () => {
    const text = "Le doy el antibiótico cada 8 horas";
    const r = await run(text, [m("medication", text, { name: "antibiótico", frequency: "cada 8 horas", repeat: "daily", times: "08:00" })]);
    expect(suggestions(r)[0].fields.times).toEqual(["06:00", "14:00", "22:00"]);
  });

  it("times the owner said that match the frequency are kept", async () => {
    const text = "Le doy el antibiótico cada 12 horas, a las 10 y a las 22";
    const r = await run(text, [m("medication", text, { name: "antibiótico", frequency: "cada 12 horas", times: "10:00,22:00" })]);
    expect(suggestions(r)[0].fields.times).toEqual(["10:00", "22:00"]);
  });

  it("the Voz tab's own example: 'Recordame la pastilla de Phoebe cada 12 horas por 7 días'", async () => {
    const text = "Recordame la pastilla de Phoebe cada 12 horas por 7 días";
    const r = await run(text, [m("reminder", text, { title: "pastilla", care_type: "medication", next_due: TODAY })]);
    const reminder = only(r, "reminder")[0];
    expect(reminder.fields).toEqual({
      title: "pastilla",
      care_type: "medication",
      next_due: TODAY,
      repeat: "daily",
      times: ["08:00", "20:00"],
      end_date: "2026-12-18",
    });
    expect(reminder.missing).toEqual([]);
  });

  it("a medication 'cada 12 horas por 7 días': the record ends on day 7 and so does its reminder", async () => {
    const text = "Le recetaron amoxicilina cada 12 horas por 7 días";
    const r = await run(text, [m("medication", text, { name: "amoxicilina", frequency: "cada 12 horas" })]);
    expect(only(r, "medication")[0].fields.end_date).toBe("2026-12-18");
    expect(suggestions(r)[0].fields).toMatchObject({ repeat: "daily", times: ["08:00", "20:00"], end_date: "2026-12-18" });
  });

  it("no reminder is invented without a daily frequency", async () => {
    const text = "Le doy Apoquel cuando se rasca";
    const r = await run(text, [m("medication", text, { name: "Apoquel", frequency: "cuando se rasca" })]);
    expect(suggestions(r)).toEqual([]);
  });
});

describe("food: the amount is the quantity, the food is the food", () => {
  it("Tats's sentence: '200 gramos de carne' all in amount", async () => {
    const text = "Hoy comió el desayuno, almuerzo y cena su porción de siempre, 200 gramos de carne.";
    const r = await run(text, [m("health_log", text, { log_kind: "food", date: TODAY, amount: "200 gramos de carne", appetite: "normal" })]);
    expect(only(r, "health_log")[0].fields).toMatchObject({
      log_kind: "food",
      amount: "200 g",
      food_name: "carne",
      notes: "desayuno, almuerzo, cena",
    });
  });

  it.each([
    ["le di 2 tazas de balanceado", "2 tazas de balanceado", "2 tazas", "balanceado"],
    ["comió 150 g de pollo", "150 g de pollo", "150 g", "pollo"],
    ["ate 1 can of wet food", "1 can of wet food", "1 can", "wet food"],
  ])("%s", async (text, amount, wantAmount, wantFood) => {
    const r = await run(text, [m("health_log", text, { log_kind: "food", amount })]);
    expect(only(r, "health_log")[0].fields).toMatchObject({ amount: wantAmount, food_name: wantFood });
  });

  it("a food the model already read is left alone", async () => {
    const text = "comió 200 gramos de carne";
    const r = await run(text, [m("health_log", text, { log_kind: "food", amount: "200 gramos", food_name: "carne" })]);
    expect(only(r, "health_log")[0].fields).toMatchObject({ amount: "200 gramos", food_name: "carne" });
  });
});
