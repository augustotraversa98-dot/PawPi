// @vitest-environment node
// The follow-up conversation, server side: what the SERVER does with a model answer that needs a question (which days,
// which date, when again), and the tiny /answer reader that turns one spoken answer into one checked value.

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { parseSmartEntry } from "./parse";
import { answerQuestion, checkAnswer, periodRange } from "./answer";

const TODAY = "2026-12-10"; // a Thursday
const MANGO = { pets: [{ id: 4, name: "Mango", species: "dog", birthday: "2021-03-01", ageMonths: 69 }] };

const m = (type, source_quote, fields = {}, extra = {}) => ({
  type,
  pet: "Mango",
  source_quote,
  confidence: "high",
  fields: Object.entries(fields).map(([key, value]) => ({ key, value: String(value) })),
  question: "",
  question_field: "",
  ...extra,
});

async function run(text, items, locale = "es") {
  const callModel = vi.fn(async () => ({ items }));
  return parseSmartEntry({ text, locale, timezone: "America/Argentina/Buenos_Aires", today: TODAY, ...MANGO }, { callModel });
}

beforeEach(() => vi.stubEnv("ANTHROPIC_API_KEY", "test-key"));
afterEach(() => vi.unstubAllEnvs());

describe("which days (rule 16)", () => {
  it("'esta semana Mango corrió' → one walk over Mon–today that cannot be saved until the days are picked", async () => {
    const text = "esta semana Mango corrió";
    const r = await run(text, [
      m("health_log", text, { log_kind: "walk", date: "2026-12-07", end_date: "2026-12-10" }, { question: "¿Qué días corrió Mango?", question_field: "days" }),
    ]);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ type: "health_log", ask_days: true, period_days: 4, missing: ["days"], fields: { date: "2026-12-07", end_date: "2026-12-10" } });
    expect(r.questions).toEqual([{ item_id: "i1", field: "days", text: "¿Qué días corrió Mango?" }]);
  });

  it("no end day from the model → the period runs to today; the server's own question when the model wrote none", async () => {
    const text = "esta semana Mango corrió";
    const r = await run(text, [m("health_log", text, { log_kind: "walk", date: "2026-12-07" }, { question_field: "days" })]);
    expect(r.items[0].fields.end_date).toBe(TODAY);
    expect(r.questions).toEqual([{ item_id: "i1", field: "days", text: "¿Qué días fue?" }]);
  });

  it("a single day is not a period: no days question", async () => {
    const text = "hoy Mango corrió";
    const r = await run(text, [m("health_log", text, { log_kind: "walk", date: TODAY }, { question: "¿Qué días?", question_field: "days" })]);
    expect(r.items[0].ask_days).toBeUndefined();
    expect(r.items[0].missing).toEqual([]);
    expect(r.questions).toEqual([]);
  });
});

describe("le dimos la antirrábica, volver a dar dentro de 6 meses", () => {
  const text = "le dimos la antirrábica, volver a dar dentro de 6 meses";

  it("asks the date it was given, and pre-fills the reminder 6 months out with the offer to find a vet", async () => {
    const r = await run(text, [m("vaccination", text, { name: "antirrábica", next_due: "2027-06-10" })]);
    const record = r.items.find((i) => i.type === "vaccination");
    expect(record.missing).toEqual(["date_given"]);
    expect(r.questions).toContainEqual({ item_id: "i1", field: "date_given", text: "¿Cuándo se aplicó?" });
    const reminder = r.items.find((i) => i.suggested);
    expect(reminder).toMatchObject({
      type: "reminder",
      basis: "owner_said",
      offer: "book_vet",
      fields: { title: "antirrábica", care_type: "vaccine", next_due: "2027-06-10", repeat: "once" },
    });
    // "En 6 meses" said when, not how often: one reminder on that day ("Única vez"); the card offers the repeats.
    expect(reminder.confirm_repeat).toBeUndefined();
    expect(r.questions.filter((q) => q.field === "repeat")).toEqual([]);
  });

  it("'cada 6 meses' is the owner's own repeat: nothing to confirm", async () => {
    const said = "le dimos la antirrábica hoy, se repite cada 6 meses";
    const r = await run(said, [m("vaccination", said, { name: "antirrábica", date_given: TODAY, repeat: "every_6_months" })]);
    const reminder = r.items.find((i) => i.suggested);
    expect(reminder.fields.repeat).toBe("every_6_months");
    expect(reminder.confirm_repeat).toBeUndefined();
    expect(r.questions.filter((q) => q.field === "repeat")).toEqual([]);
  });

  it("a stand-alone 'necesito la vacuna antirrábica en 6 meses' reminder: one time, on that day, nothing asked", async () => {
    const said = "necesito la vacuna antirrábica en 6 meses";
    const r = await run(said, [m("reminder", said, { title: "antirrábica", care_type: "vaccine", next_due: "2027-06-10" })]);
    expect(r.items[0]).toMatchObject({ offer: "book_vet", fields: { next_due: "2027-06-10", repeat: "once" }, missing: [] });
    expect(r.items[0].confirm_repeat).toBeUndefined();
    expect(r.questions.filter((q) => q.field === "repeat")).toEqual([]);
  });

  it("a non-vaccine reminder gets no vet offer", async () => {
    const said = "darle la pastilla todos los días a las 8";
    const r = await run(said, [m("reminder", said, { title: "pastilla", care_type: "medication", next_due: TODAY, repeat: "daily", times: "08:00" })]);
    expect(r.items[0].offer).toBeUndefined();
  });
});

describe("answer: one spoken answer → one checked value", () => {
  const ctx = { question: "¿Cuándo se aplicó?", locale: "es", timezone: "America/Argentina/Buenos_Aires", today: TODAY };

  it("a past date from the model", async () => {
    const callModel = vi.fn(async () => ({ understood: true, value: "2026-11-03" }));
    expect(await answerQuestion({ ...ctx, field: "date_given", text: "el 3 de noviembre" }, { callModel })).toEqual({ value: "2026-11-03" });
    expect(callModel.mock.calls[0][0].message).toContain("<owner_answer>\nel 3 de noviembre\n</owner_answer>");
  });

  it("a 'given' date in the future, a garbled value or 'no sé' → null", async () => {
    for (const reply of [{ understood: true, value: "2027-01-01" }, { understood: true, value: "pronto" }, { understood: false, value: "" }]) {
      const callModel = vi.fn(async () => reply);
      expect((await answerQuestion({ ...ctx, field: "date_given", text: "no sé" }, { callModel })).value).toBeNull();
    }
  });

  it("days: only days inside the period survive; no usable period → no model call", async () => {
    const callModel = vi.fn(async () => ({ understood: true, value: "2026-12-08, 2026-12-01, 2026-12-10" }));
    const r = await answerQuestion({ ...ctx, field: "days", text: "el martes y hoy", from: "2026-12-07", to: TODAY }, { callModel });
    expect(r).toEqual({ value: ["2026-12-08", "2026-12-10"] });
    const none = vi.fn();
    expect(await answerQuestion({ ...ctx, field: "days", text: "x", from: "2026-12-07", to: "2027-01-01" }, { callModel: none })).toEqual({ value: null });
    expect(none).not.toHaveBeenCalled();
  });

  it("free text must be in the owner's own words; a model error degrades softly", async () => {
    expect(checkAnswer("name", "Nobivac Rabies", { text: "la antirrábica", today: TODAY })).toBeNull();
    expect(checkAnswer("name", "antirrábica", { text: "la antirrábica", today: TODAY })).toBe("antirrábica");
    expect(checkAnswer("appointment_time", "20:30", { text: "8 y media de la noche", today: TODAY })).toBe("20:30");
    const callModel = vi.fn(async () => {
      throw Object.assign(new Error("x"), { status: 529 });
    });
    expect(await answerQuestion({ ...ctx, field: "date_given", text: "ayer" }, { callModel })).toEqual({ value: null, degraded: true });
  });

  it("periodRange refuses a period ending after today or longer than 31 days", () => {
    expect(periodRange("2026-12-07", TODAY, TODAY)).toHaveLength(4);
    expect(periodRange("2026-12-07", "2026-12-11", TODAY)).toBeNull();
    expect(periodRange("2026-10-01", TODAY, TODAY)).toBeNull();
  });
});

describe("appetite: 'Copete tampoco come mucho'", () => {
  it("is food with appetite low (the trackers' 'something changed'), the owner's words in notes", async () => {
    const text = "Copete tampoco come mucho";
    const callModel = vi.fn(async () => ({
      items: [{ type: "health_log", pet: "Copete", source_quote: text, confidence: "high", fields: [{ key: "log_kind", value: "food" }, { key: "appetite", value: "low" }, { key: "notes", value: text }], question: "", question_field: "" }],
    }));
    const r = await parseSmartEntry(
      { text, locale: "es", timezone: "America/Argentina/Buenos_Aires", today: TODAY, pets: [{ id: 9, name: "Copete", species: "dog" }] },
      { callModel },
    );
    expect(r.items[0]).toMatchObject({ type: "health_log", fields: { log_kind: "food", appetite: "low", notes: text }, missing: [] });
  });

  it("an appetite that is not one of the three is dropped", async () => {
    const text = "comió";
    const callModel = vi.fn(async () => ({
      items: [{ type: "health_log", pet: "Copete", source_quote: text, confidence: "high", fields: [{ key: "log_kind", value: "food" }, { key: "appetite", value: "terrible" }], question: "", question_field: "" }],
    }));
    const r = await parseSmartEntry({ text, locale: "es", timezone: "UTC", today: TODAY, pets: [{ id: 9, name: "Copete", species: "dog" }] }, { callModel });
    expect(r.items[0].fields.appetite).toBeUndefined();
  });
});

describe("something changed: 'no está saliendo a correr', 'no está de buen humor'", () => {
  it("a walk the pet is not taking is a walk log marked changed; low mood is wellness marked changed", async () => {
    const text = "Copete no está saliendo a correr y no está de buen humor";
    const item = (kind, quote) => ({ type: "health_log", pet: "Copete", source_quote: quote, confidence: "high", fields: [{ key: "log_kind", value: kind }, { key: "usual", value: "changed" }, { key: "notes", value: quote }, { key: "appetite", value: "low" }], question: "", question_field: "" });
    const callModel = vi.fn(async () => ({ items: [item("walk", "no está saliendo a correr"), item("wellness", "no está de buen humor")] }));
    const r = await parseSmartEntry({ text, locale: "es", timezone: "UTC", today: TODAY, pets: [{ id: 9, name: "Copete", species: "dog" }] }, { callModel });
    expect(r.items.map((i) => i.fields)).toEqual([
      { log_kind: "walk", usual: "changed", notes: "no está saliendo a correr" },
      { log_kind: "wellness", usual: "changed", notes: "no está de buen humor" },
    ]);
  });

  it("low appetite on food always reads as changed", async () => {
    const text = "comió poco";
    const callModel = vi.fn(async () => ({ items: [{ type: "health_log", pet: "Copete", source_quote: text, confidence: "high", fields: [{ key: "log_kind", value: "food" }, { key: "appetite", value: "low" }], question: "", question_field: "" }] }));
    const r = await parseSmartEntry({ text, locale: "es", timezone: "UTC", today: TODAY, pets: [{ id: 9, name: "Copete", species: "dog" }] }, { callModel });
    expect(r.items[0].fields).toEqual({ log_kind: "food", appetite: "low", usual: "changed" });
  });
});

describe("several General notes about the same pet are one entry", () => {
  it("two wellness notes the same day merge; food and walk stay their own items", async () => {
    const text = "Copete no está de buen humor, está cansado, no sale a correr";
    const w = (quote, extra = []) => ({ type: "health_log", pet: "Copete", source_quote: quote, confidence: "high", fields: [{ key: "log_kind", value: "wellness" }, { key: "notes", value: quote }, ...extra], question: "", question_field: "" });
    const walk = { ...w("no sale a correr"), fields: [{ key: "log_kind", value: "walk" }, { key: "notes", value: "no sale a correr" }] };
    const callModel = vi.fn(async () => ({ items: [w("no está de buen humor", [{ key: "usual", value: "changed" }]), walk, w("está cansado")] }));
    const r = await parseSmartEntry({ text, locale: "es", timezone: "UTC", today: TODAY, pets: [{ id: 9, name: "Copete", species: "dog" }] }, { callModel });
    expect(r.items.map((i) => i.fields.log_kind)).toEqual(["wellness", "walk"]);
    expect(r.items[0].fields).toEqual({ log_kind: "wellness", notes: "no está de buen humor. está cansado", usual: "changed" });
  });
});
