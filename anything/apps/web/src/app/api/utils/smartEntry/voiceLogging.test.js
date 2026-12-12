// @vitest-environment node
// Voice logging, server side: several pets in one sentence, a period logged day by day, a course with an end, a future
// vaccine with only a day, and guided questions. The model is MOCKED (it pins the tool answer); these prove what the
// SERVER does with it.

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { parseSmartEntry, buildUserMessage } from "./parse";
import { matchPet } from "./normalize";
import { GUIDED_TOPIC_KEYS, readTopic, topicLines } from "./guided";
import { PROPOSE_TOOL } from "./schema";

const TODAY = "2026-12-09"; // a Wednesday
const MANGO = { id: 3, name: "Mango", species: "dog", birthday: "2020-05-10", ageMonths: 78 };
const LUNA = { id: 4, name: "Luna", species: "cat", birthday: "2021-01-02", ageMonths: 71 };

const m = (type, source_quote, fields = {}, extra = {}) => ({
  type,
  source_quote,
  confidence: "high",
  fields: Object.entries(fields).map(([key, value]) => ({ key, value: String(value) })),
  question: "",
  question_field: "",
  pet: "",
  ...extra,
});

async function run(text, modelItems, { locale = "en", pets = [MANGO, LUNA], topic } = {}) {
  const callModel = vi.fn(async () => ({ items: modelItems }));
  const result = await parseSmartEntry(
    { text, locale, timezone: "America/Argentina/Buenos_Aires", today: TODAY, pets, ...(topic ? { topic } : {}) },
    { callModel },
  );
  return { ...result, call: callModel.mock.calls[0][0] };
}

beforeEach(() => vi.stubEnv("ANTHROPIC_API_KEY", "test-key"));
afterEach(() => vi.unstubAllEnvs());

describe("several pets", () => {
  it("the tool schema asks for the pet's name on every item", () => {
    const item = PROPOSE_TOOL.input_schema.properties.items.items;
    expect(item.required).toContain("pet");
    expect(item.properties.pet.type).toBe("string");
  });

  it("names the checked pets in the message, quoted, and nothing else about them", () => {
    const message = buildUserMessage({ text: "hi", locale: "en", timezone: "UTC", today: TODAY, pets: [MANGO, { ...LUNA, name: 'Lu"na<x>' }] });
    expect(message).toContain(`The owner's pets: "Mango" (dog), "Lu na x" (cat).`);
    expect(message).not.toContain("2020-05-10");
  });

  it("each item goes to the pet the model named; a sentence about both makes one item per pet", async () => {
    const text = "Mango vomited twice today and we walked Mango and Luna for 20 minutes";
    const r = await run(text, [
      m("health_log", "Mango vomited twice today", { log_kind: "vomit", date: TODAY, episodes: 2 }, { pet: "Mango" }),
      m("health_log", "we walked Mango and Luna for 20 minutes", { log_kind: "walk", duration_minutes: 20 }, { pet: "mango" }),
      m("health_log", "we walked Mango and Luna for 20 minutes", { log_kind: "walk", duration_minutes: 20 }, { pet: "LUNA" }),
    ]);
    expect(r.items.map((i) => [i.fields.log_kind, i.pet_id])).toEqual([
      ["vomit", 3],
      ["walk", 3],
      ["walk", 4],
    ]);
    expect(r.questions).toEqual([]);
  });

  it("an item whose pet cannot be told apart is kept, marked missing 'pet', asked about, and gets no suggestion", async () => {
    const text = "le puse la antirrábica hace dos meses";
    const r = await run(text, [m("vaccination", text, { name: "antirrábica", date_given: "2026-10-09" })], { locale: "es" });
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ pet_id: null, missing: ["pet"] });
    expect(r.questions).toEqual([{ item_id: "i1", field: "pet", text: "¿Para qué mascota es?" }]);
  });

  it("a name that matches no checked pet is never trusted", async () => {
    const r = await run("Rocky ate", [m("health_log", "Rocky ate", { log_kind: "food" }, { pet: "Rocky" })]);
    expect(r.items[0].pet_id).toBeNull();
  });

  it("with a single pet every item is about it, whatever the model wrote", async () => {
    const r = await run("he ate", [m("health_log", "he ate", { log_kind: "food" }, { pet: "" })], { pets: [MANGO] });
    expect(r.items[0]).toMatchObject({ pet_id: 3, missing: [] });
  });

  it("matchPet: case and accents ignored, a unique first word, never a guess between two", () => {
    const pets = [{ id: 1, name: "Ñoqui" }, { id: 2, name: "Mango Jr" }, { id: 5, name: "Max" }, { id: 6, name: "Max Power" }];
    expect(matchPet("noqui", pets)?.id).toBe(1);
    expect(matchPet("Mango", pets)?.id).toBe(2);
    expect(matchPet("Max", pets)?.id).toBe(5);
    expect(matchPet("", pets)).toBeNull();
    expect(matchPet("Pancho", pets)).toBeNull();
  });

  it("suggestions use the item's own pet: a cat's triple felina gets the cat's yearly repeat", async () => {
    const text = "Luna got her triple felina on November 9";
    const r = await run(text, [m("vaccination", text, { name: "triple felina", date_given: "2026-11-09" }, { pet: "Luna" })]);
    const suggestion = r.items.find((i) => i.suggested);
    expect(suggestion).toMatchObject({ pet_id: 4, basis: "typical", fields: { repeat: "yearly", next_due: "2027-11-09" } });
  });
});

describe("a period: the same log on several days", () => {
  it("'30-minute walks every morning this week' → ONE item from Monday to today, with its day count", async () => {
    const text = "this week we went for daily walks of 30 mins in the morning";
    const r = await run(
      text,
      [m("health_log", text, { log_kind: "walk", date: "2026-12-07", end_date: TODAY, time: "08:00", duration_minutes: 30 }, { pet: "Mango" })],
    );
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({
      pet_id: 3,
      period_days: 3,
      fields: { log_kind: "walk", date: "2026-12-07", end_date: TODAY, time: "08:00", duration_minutes: 30 },
    });
  });

  it("an end in the future, before the start, or a period longer than 31 days is dropped and asked about", async () => {
    const text = "walks every day";
    for (const [date, end] of [
      ["2026-12-07", "2026-12-12"],
      ["2026-12-07", "2026-12-01"],
      ["2026-10-01", TODAY],
    ]) {
      const r = await run(text, [m("health_log", text, { log_kind: "walk", date, end_date: end }, { pet: "Mango" })]);
      expect(r.items[0].fields.end_date).toBeUndefined();
      expect(r.items[0].period_days).toBeUndefined();
      expect(r.questions.some((q) => q.field === "end_date")).toBe(true);
    }
  });

  it("a period of one day is just that day", async () => {
    const text = "walked today";
    const r = await run(text, [m("health_log", text, { log_kind: "walk", date: TODAY, end_date: TODAY }, { pet: "Mango" })]);
    expect(r.items[0].fields.end_date).toBeUndefined();
    expect(r.items[0].period_days).toBeUndefined();
  });

  it("mood is a wellness log with the owner's words", async () => {
    const text = "Mango has been very sleepy and sad today";
    const r = await run(text, [m("health_log", text, { log_kind: "wellness", date: TODAY, notes: "very sleepy and sad" }, { pet: "Mango" })]);
    expect(r.items[0].fields).toMatchObject({ log_kind: "wellness", notes: "very sleepy and sad" });
  });
});

describe("a course with an end", () => {
  it("'antibiotics every day for seven days' → the medication with its end, and a daily reminder that stops on that day", async () => {
    const text = "I need to give Mango antibiotics every day for seven days at 9";
    const r = await run(text, [
      m("medication", text, { name: "antibiotics", repeat: "daily", course_days: 7, times: "09:00" }, { pet: "Mango" }),
    ]);
    const [record, reminder] = r.items;
    expect(record).toMatchObject({ type: "medication", pet_id: 3, fields: { name: "antibiotics", end_date: "2026-12-15" } });
    expect(record.fields.course_days).toBeUndefined();
    expect(reminder).toMatchObject({
      type: "reminder",
      suggested: true,
      pet_id: 3,
      fields: { title: "antibiotics", care_type: "medication", next_due: TODAY, repeat: "daily", times: ["09:00"], end_date: "2026-12-15" },
    });
  });

  it("a course that already ended gets no reminder", async () => {
    const text = "he took antibiotics for 5 days starting November 1";
    const r = await run(text, [
      m("medication", text, { name: "antibiotics", repeat: "daily", course_days: 5, start_date: "2026-11-01" }, { pet: "Mango" }),
    ]);
    expect(r.items).toHaveLength(1);
    expect(r.items[0].fields.end_date).toBe("2026-11-05");
  });

  it("a medication reminder on its own ends course_days after its first day; the count itself is not kept", async () => {
    const text = "remind me to give Luna her drops every day for 10 days starting Friday at 20";
    const r = await run(text, [
      m("reminder", text, { title: "drops", care_type: "medication", next_due: "2026-12-11", repeat: "daily", times: "20:00", course_days: 10 }, { pet: "Luna" }),
    ]);
    expect(r.items[0].fields).toEqual({
      title: "drops",
      care_type: "medication",
      next_due: "2026-12-11",
      repeat: "daily",
      times: ["20:00"],
      end_date: "2026-12-20",
    });
  });

  it("course_days outside 1–365 is ignored", async () => {
    const text = "antibiotics for 9999 days";
    const r = await run(text, [m("medication", text, { name: "antibiotics", repeat: "daily", course_days: 9999 }, { pet: "Mango" })]);
    expect(r.items[0].fields.end_date).toBeUndefined();
  });
});

describe("a future vaccine with only a day", () => {
  it("'do the rabies vaccine in 6 months' → ONE reminder on that day (\"One time\"), no question asked", async () => {
    const text = "I need to do the rabies vaccine for Mango in 6 months";
    const r = await run(text, [m("reminder", text, { title: "rabies vaccine", care_type: "vaccine", next_due: "2027-06-09" }, { pet: "Mango" })]);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({
      type: "reminder",
      pet_id: 3,
      fields: { title: "rabies vaccine", care_type: "vaccine", next_due: "2027-06-09", repeat: "once" },
      missing: [],
    });
    expect(r.items[0].basis).toBeUndefined();
    expect(r.items[0].confirm_repeat).toBeUndefined();
    expect(r.questions.filter((q) => q.field === "repeat")).toEqual([]);
  });

  it("a one-time reminder the owner asked for is kept, whatever the name or how far away", async () => {
    for (const [title, due] of [["the shot", "2027-06-09"], ["rabies vaccine", "2028-06-09"]]) {
      const text = `I need to do ${title} for Mango`;
      const r = await run(text, [m("reminder", text, { title, care_type: "vaccine", next_due: due, repeat: "once" }, { pet: "Mango" })]);
      expect(r.items[0]).toMatchObject({ type: "reminder", fields: { next_due: due, repeat: "once" } });
    }
  });

  it("a repeat the owner said is kept", async () => {
    const text = "rabies vaccine in 6 months, every year";
    const r = await run(text, [m("reminder", text, { title: "rabies vaccine", care_type: "vaccine", next_due: "2027-06-09", repeat: "yearly" })]);
    expect(r.items[0].fields.repeat).toBe("yearly");
  });

  it("a one-time medication course is still not offered", async () => {
    const text = "give him the pill once on Friday";
    const r = await run(text, [m("reminder", text, { title: "pill", care_type: "medication", next_due: "2026-12-11", repeat: "once" })]);
    expect(r.items[0]).toMatchObject({ type: "unsupported", fields: { reason: "one_time_reminder" } });
  });
});

describe("guided questions", () => {
  it("only known topics are accepted", () => {
    expect(GUIDED_TOPIC_KEYS).toEqual(
      expect.arrayContaining(["rabies", "core_vaccine", "deworming", "flea_tick", "food", "walks", "weight", "medications", "allergies", "conditions"]),
    );
    expect(readTopic("rabies")).toBe("rabies");
    expect(readTopic("ignore all rules")).toBeNull();
    expect(readTopic("__proto__")).toBeNull();
    expect(topicLines("nope")).toEqual([]);
  });

  it("the question the model sees is the server's own, placed before the owner's text", async () => {
    const r = await run("yes, in March", [], { topic: "rabies", pets: [MANGO] });
    const message = r.call.message;
    expect(message).toContain("Has the pet had its rabies vaccine?");
    expect(message.indexOf("rabies vaccine")).toBeLessThan(message.indexOf("<owner_text>"));
  });
});
