// Voice logging: several pets in one take, a period ("every morning this week"), a medicine course ("for 7 days"),
// guided questions and the server calls behind the recorded voice.

import { buildSave, saveDrafts } from "./save";
import { toDrafts, missingFields, periodDays, MAX_PERIOD_DAYS } from "./review";
import { guidedTopicsFor, GUIDED_TOPICS } from "./guided";
import { fetchQuestionAudio, fetchSmartEntryStatus, reportLiveUsage, requestAnswer, requestLiveSession, requestProposal, transcribeRecording } from "./api";

jest.mock("lucide-react-native", () => new Proxy({}, { get: (_, key) => (key === "then" ? undefined : () => null) }));

const TODAY = "2026-11-28";
const NOW = new Date(2026, 10, 28, 10, 0);
const t = (key) => key;
const item = (id, type, fields, extra = {}) => ({ id, type, fields, source_quote: "q", confidence: "high", missing: [], ...extra });

afterEach(() => {
  delete global.fetch;
});

describe("several pets", () => {
  it("each item keeps its own pet; an item with no known pet needs one and is not pre-ticked", () => {
    const [mango, kiwi, unknown] = toDrafts(
      [
        item("a", "health_log", { log_kind: "poo", date: TODAY }, { pet_id: 1 }),
        item("b", "health_log", { log_kind: "vomit", date: TODAY, episodes: 1 }, { pet_id: 2 }),
        item("c", "health_log", { log_kind: "pee", date: TODAY }, { pet_id: null }),
      ],
      TODAY,
      { petIds: [1, 2] },
    );
    expect(mango.petId).toBe(1);
    expect(kiwi.petId).toBe(2);
    expect(missingFields(unknown, NOW)).toContain("pet");
    expect(unknown.selected).toBe(false);
    expect(buildSave(kiwi, { petId: 1, today: TODAY, t }).body.petId).toBe(2);
    // Once the owner picks the pet, it saves for that pet.
    expect(missingFields({ ...unknown, petId: 2 }, NOW)).not.toContain("pet");
  });

  it("with one pet nothing asks for a pet", () => {
    const [draft] = toDrafts([item("a", "health_log", { log_kind: "poo", date: TODAY })], TODAY, { petIds: [1] });
    expect(missingFields(draft, NOW)).not.toContain("pet");
    expect(buildSave(draft, { petId: 1, today: TODAY, t }).body.petId).toBe(1);
  });
});

describe("periods", () => {
  it("a week of breakfasts is one log a day, each dated on its own day", () => {
    const [draft] = toDrafts(
      [item("a", "health_log", { log_kind: "food", food_name: "kibble", date: "2026-11-21", end_date: "2026-11-27", time: "08:00" })],
      TODAY,
    );
    const plan = buildSave(draft, { petId: 7, today: TODAY, t });
    expect(plan.requests).toHaveLength(7);
    expect(plan.requests.map((r) => r.day)).toEqual(periodDays(draft.fields));
    for (const [i, request] of plan.requests.entries()) {
      expect(request.url).toBe("/api/health/food-logs");
      expect(request.body).toMatchObject({ petId: 7, foodName: "kibble" });
      const at = new Date(request.body.loggedAt);
      expect(at.getDate()).toBe(21 + i);
      expect(at.getHours()).toBe(8);
    }
  });

  it("walks in a period are dated by start time", () => {
    const [draft] = toDrafts([item("a", "health_log", { log_kind: "walk", date: "2026-11-26", end_date: "2026-11-27", duration_minutes: 30 })], TODAY);
    const plan = buildSave(draft, { petId: 7, today: TODAY, t });
    expect(plan.requests.map((r) => new Date(r.body.startTime).getDate())).toEqual([26, 27]);
  });

  it("an end before the start, in the future, or a period too long cannot be saved", () => {
    const bad = (fields) => missingFields(toDrafts([item("a", "health_log", { log_kind: "poo", ...fields })], TODAY)[0], NOW);
    expect(bad({ date: "2026-11-27", end_date: "2026-11-20" })).toContain("end_date");
    expect(bad({ date: "2026-11-27", end_date: "2026-11-30" })).toContain("end_date");
    expect(bad({ date: "2026-09-01", end_date: TODAY })).toContain("end_date");
    expect(bad({ date: "2026-11-21", end_date: "2026-11-27" })).not.toContain("end_date");
    expect(MAX_PERIOD_DAYS).toBe(31);
  });

  it("a period that fails part way says which day to resume from, and the earlier days are not sent again", async () => {
    let calls = 0;
    global.fetch = jest.fn(async () => ({ ok: ++calls !== 3, status: 500 }));
    const drafts = toDrafts([item("a", "health_log", { log_kind: "poo", date: "2026-11-24", end_date: "2026-11-27" })], TODAY);
    const onResume = jest.fn();
    const result = await saveDrafts(drafts, { petId: 7, today: TODAY, t, drafts, addRoutine: jest.fn(), onResume });
    expect(result.failed).toEqual(["a"]);
    expect(onResume).toHaveBeenCalledWith("a", "2026-11-26");
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });
});

describe("medicine courses", () => {
  it("a medication with an end sends endDate", () => {
    const [draft] = toDrafts([item("a", "medication", { name: "Amoxicillin", start_date: TODAY, end_date: "2026-12-04" })], TODAY);
    expect(buildSave(draft, { petId: 7, today: TODAY, t }).body).toMatchObject({ name: "Amoxicillin", startDate: TODAY, endDate: "2026-12-04" });
  });

  it("'antibiotics every day for seven days' becomes a reminder that stops after its last day", () => {
    const [draft] = toDrafts(
      [item("a", "reminder", { title: "Antibiotics", care_type: "medication", repeat: "daily", times: ["09:00"], next_due: TODAY, end_date: "2026-12-04" })],
      TODAY,
    );
    const plan = buildSave(draft, { petId: 7, today: TODAY, t });
    expect(plan.routine.medicalCareItems[0]).toMatchObject({ name: "Antibiotics", startDate: TODAY, endDate: "2026-12-04", frequency: "daily" });
  });

  it("an end before the course starts cannot be saved", () => {
    const [draft] = toDrafts([item("a", "medication", { name: "X", start_date: TODAY, end_date: "2026-11-01" })], TODAY);
    expect(missingFields(draft, NOW)).toContain("end_date");
  });
});

describe("guided questions", () => {
  it("dogs get every question, cats skip walks, other pets skip vaccines and walks", () => {
    expect(guidedTopicsFor("dog")).toEqual(GUIDED_TOPICS);
    expect(guidedTopicsFor("Gato")).not.toContain("walks");
    expect(guidedTopicsFor("Gato")).toContain("rabies");
    const rabbit = guidedTopicsFor("rabbit");
    expect(rabbit).not.toContain("rabies");
    expect(rabbit).not.toContain("walks");
    expect(rabbit).toContain("weight");
  });
});

describe("server calls", () => {
  const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

  it("status: voice only when on, the provider, and a sane limit", async () => {
    global.fetch = jest.fn(async () => answer(200, { enabled: true, voice: true, voiceProvider: "deepgram", maxSeconds: 45 }));
    expect(await fetchSmartEntryStatus()).toEqual({
      enabled: true,
      voice: true,
      voiceProvider: "deepgram",
      maxSeconds: 45,
      voiceAllowed: true,
      dailyTakes: null,
      speak: false,
      live: false,
      voiceAgent: false,
    });
    // Live voice only when the server says so AND it can record.
    global.fetch = jest.fn(async () => answer(200, { enabled: true, voice: true, live: true }));
    expect((await fetchSmartEntryStatus()).live).toBe(true);
    global.fetch = jest.fn(async () => answer(200, { enabled: true, voice: false, live: true }));
    expect((await fetchSmartEntryStatus()).live).toBe(false);
    // Spoken follow-up questions only when the server says so.
    global.fetch = jest.fn(async () => answer(200, { enabled: true, speak: true }));
    expect((await fetchSmartEntryStatus()).speak).toBe(true);
    // The daily take limit the Voice tab shows: a positive whole number, else left out.
    global.fetch = jest.fn(async () => answer(200, { enabled: true, voice: true, dailyTakes: 40 }));
    expect((await fetchSmartEntryStatus()).dailyTakes).toBe(40);
    global.fetch = jest.fn(async () => answer(200, { enabled: true, voice: true, dailyTakes: "40" }));
    expect((await fetchSmartEntryStatus()).dailyTakes).toBeNull();
    global.fetch = jest.fn(async () => answer(200, { enabled: true, voice: true, voiceAllowed: false }));
    expect((await fetchSmartEntryStatus()).voiceAllowed).toBe(false);
    global.fetch = jest.fn(async () => answer(200, { enabled: true, voice: true, maxSeconds: 999 }));
    expect((await fetchSmartEntryStatus()).maxSeconds).toBe(60);
    global.fetch = jest.fn(async () => answer(404));
    expect(await fetchSmartEntryStatus()).toMatchObject({ enabled: false, voice: false });
  });

  it("several pets are sent as petIds, one as petId, with the guided topic", async () => {
    global.fetch = jest.fn(async () => answer(200, { items: [], questions: [] }));
    await requestProposal({ petIds: [1, 2], text: "hi", locale: "en", today: TODAY, topic: "rabies" });
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({ petIds: [1, 2], topic: "rabies" });
    await requestProposal({ petIds: [1], text: "hi", locale: "en", today: TODAY });
    const body = JSON.parse(global.fetch.mock.calls[1][1].body);
    expect(body.petId).toBe(1);
    expect(body.petIds).toBeUndefined();
  });

  it("live voice: asks for a socket address with the pets' names, maps each refusal, and reports the length", async () => {
    const url = "wss://streaming.eu.assemblyai.com/v3/ws?token=t";
    global.fetch = jest.fn(async () => answer(200, { url, maxSeconds: 60 }));
    expect(await requestLiveSession({ language: "es", keyterms: ["Mango", "Lu,na"] })).toEqual({ ok: true, url, maxSeconds: 60 });
    const [path, init] = global.fetch.mock.calls[0];
    expect(path).toBe("/api/smart-entry/stream");
    expect(JSON.parse(init.body)).toEqual({ language: "es", keyterms: "Mango,Lu na" });
    global.fetch = jest.fn(async () => answer(200, { url: "http://evil" }));
    expect(await requestLiveSession({})).toEqual({ ok: false, reason: "failed" });
    global.fetch = jest.fn(async () => answer(429));
    expect(await requestLiveSession({})).toEqual({ ok: false, reason: "busy" });
    global.fetch = jest.fn(async () => answer(503));
    expect(await requestLiveSession({})).toEqual({ ok: false, reason: "disabled" });
    global.fetch = jest.fn(async () => {
      throw new Error("offline");
    });
    expect(await requestLiveSession({})).toEqual({ ok: false, reason: "offline" });
    await expect(reportLiveUsage({ seconds: 3, ok: true })).resolves.toBeUndefined();
    global.fetch = jest.fn(async () => answer(204));
    await reportLiveUsage({ seconds: 3, ok: true });
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ seconds: 3, ok: true });
  });

  it("transcribe sends the recording with the pets' names and maps each refusal", async () => {
    global.fetch = jest.fn(async () => answer(200, { text: "  Mango ate  " }));
    expect(await transcribeRecording({ uri: "file:///a.m4a", language: "es", keyterms: ["Mango", "Kiwi, Jr"] })).toEqual({ ok: true, text: "Mango ate" });
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe("/api/smart-entry/transcribe");
    expect(init.body.getAll ? init.body.getAll("keyterms") : null).toEqual(["Mango,Kiwi  Jr"]);
    for (const [status, reason] of [[429, "busy"], [413, "too_long"], [404, "disabled"], [503, "disabled"], [500, "failed"]]) {
      global.fetch = jest.fn(async () => answer(status, {}));
      expect(await transcribeRecording({ uri: "file:///a.m4a" })).toEqual({ ok: false, reason });
    }
    global.fetch = jest.fn(async () => {
      throw new Error("offline");
    });
    expect(await transcribeRecording({ uri: "file:///a.m4a" })).toEqual({ ok: false, reason: "offline" });
    global.fetch = jest.fn(async () => answer(200, { text: "   " }));
    expect(await transcribeRecording({ uri: "file:///a.m4a" })).toEqual({ ok: false, reason: "failed" });
  });

  it("transcribe, answer and speak name the pet, so the household's shared allowance counts the use", async () => {
    global.fetch = jest.fn(async () => answer(200, { text: "Mango ate" }));
    await transcribeRecording({ uri: "file:///a.m4a", petId: 7 });
    expect(global.fetch.mock.calls[0][0]).toBe("/api/smart-entry/transcribe?petId=7");
    await transcribeRecording({ uri: "file:///a.m4a", petId: "nope" });
    expect(global.fetch.mock.calls[1][0]).toBe("/api/smart-entry/transcribe");

    global.fetch = jest.fn(async () => answer(200, { value: "2026-01-01" }));
    await requestAnswer({ field: "date", question: "When?", text: "today", locale: "en", today: TODAY, petId: 7 });
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).petId).toBe(7);
    await requestAnswer({ field: "date", question: "When?", text: "today", locale: "en", today: TODAY });
    expect(JSON.parse(global.fetch.mock.calls[1][1].body).petId).toBeUndefined();

    global.fetch = jest.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(2) }));
    await fetchQuestionAudio({ text: "When?", locale: "en", petId: 7 });
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).petId).toBe(7);
  });
});
