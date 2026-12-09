// Another member logged it, or this person marked it done: which of this phone's instances are done.
import { fetchResolvedIds, resolutionCandidates } from "./householdResolution";
import { generateRemindersFromRoutine } from "./reminderGenerator";

const NOW = new Date(2026, 5, 10, 12, 0, 0);
const wellness = {
  id: "100",
  petId: "7",
  type: "wellness_check",
  isActive: true,
  notificationEnabled: true,
  createdAt: new Date(2026, 5, 1).toISOString(),
  wellnessCheckItems: [
    { checkType: "general", frequency: "daily", preferredTime: "20:00", reminderEnabled: true },
    { checkType: "weight", frequency: "daily", preferredTime: "21:00", reminderEnabled: true },
  ],
};
const feeding = {
  id: "200",
  petId: "7",
  type: "feeding",
  isActive: true,
  notificationEnabled: true,
  meals: [{ id: "m", name: "Dinner", time: "20:00", frequency: "daily", reminderEnabled: true }],
};
const serve = (byPath) => {
  global.fetch = jest.fn(async (url) => {
    const path = String(url).split("/api/health/")[1].split("?")[0];
    const body = byPath[path];
    if (body === undefined) return { ok: true, json: async () => ({ logs: [], photoChecks: [] }) };
    if (body === null) return { ok: false, status: 500 };
    return { ok: true, json: async () => body };
  });
};

beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }).setSystemTime(NOW));
afterEach(() => jest.useRealTimers());

const generated = () => [wellness, feeding].flatMap((r) => generateRemindersFromRoutine(r));
const generalToday = () =>
  generated().find((r) => r.type === "wellness_check" && r.checkType === "general");
const weightToday = () =>
  generated().find((r) => r.type === "wellness_check" && r.checkType === "weight");
const scheduledDay = "2026-06-10";

it("every type is a candidate (a feeding Done is stored as a dismissal)", () => {
  const candidates = resolutionCandidates(generated(), [wellness, feeding]);
  expect(candidates.some((r) => r.type === "wellness_check")).toBe(true);
  expect(candidates.some((r) => r.type === "feeding")).toBe(true);
});

it("a feeding instance marked done (dismissal) is resolved after a restart; heads-up closes are not", async () => {
  const dinner = generateRemindersFromRoutine(feeding);
  serve({
    "reminder-dismissals": {
      dismissals: [{ instance_key: dinner[0].id }, { instance_key: `${dinner[1].id}::early` }],
    },
  });
  const { resolved, complete } = await fetchResolvedIds(7, resolutionCandidates(dinner, [feeding]));
  expect(complete).toBe(true);
  expect([...resolved]).toEqual([dinner[0].id]);
});

it("a failed dismissals read resolves nothing from it and says the answer is incomplete", async () => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
  serve({ "reminder-dismissals": null });
  const { resolved, complete } = await fetchResolvedIds(7, resolutionCandidates(generateRemindersFromRoutine(feeding), [feeding]));
  expect(complete).toBe(false);
  expect(resolved.size).toBe(0);
});

it("a wellness log for today's item resolves that instance and no other", async () => {
  serve({
    "wellness-logs": {
      logs: [{ routine_id: 100, wellness_check_item_index: 0, values_json: { scheduledDate: scheduledDay } }],
    },
  });
  const { resolved, complete } = await fetchResolvedIds(7, resolutionCandidates(generated(), [wellness]));
  expect(complete).toBe(true);
  expect([...resolved]).toEqual([generalToday().id]);
});

it("a weigh-in today resolves today's weight check, not tomorrow's", async () => {
  serve({ "weight-logs": { logs: [{ logged_at: NOW.toISOString() }] } });
  const { resolved } = await fetchResolvedIds(7, resolutionCandidates(generated(), [wellness]));
  expect([...resolved]).toEqual([weightToday().id]);
});

it("asks only for the logs the instances need", async () => {
  serve({});
  await fetchResolvedIds(7, resolutionCandidates(generated(), [wellness]));
  const asked = global.fetch.mock.calls.map(([u]) => String(u).split("?")[0]).sort();
  expect(asked).toEqual(["/api/health/reminder-dismissals", "/api/health/weight-logs", "/api/health/wellness-logs"]);
});

it("nothing persistent: only the dismissals are read", async () => {
  serve({});
  await fetchResolvedIds(7, resolutionCandidates(generateRemindersFromRoutine(feeding), [feeding]));
  const asked = global.fetch.mock.calls.map(([u]) => String(u).split("?")[0]);
  expect(asked).toEqual(["/api/health/reminder-dismissals"]);
});

it("no instances, nothing fetched", async () => {
  serve({});
  await fetchResolvedIds(7, []);
  expect(global.fetch).not.toHaveBeenCalled();
});

it("a failed read resolves nothing from it and says the answer is incomplete", async () => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
  serve({ "wellness-logs": null, "weight-logs": { logs: [{ logged_at: NOW.toISOString() }] } });
  const { resolved, complete } = await fetchResolvedIds(7, resolutionCandidates(generated(), [wellness]));
  expect(complete).toBe(false);
  expect([...resolved]).toEqual([weightToday().id]);
});

it("a snoozed PAST instance is a candidate too", () => {
  const evening = new Date(2026, 5, 10, 20, 30);
  const upcoming = generateRemindersFromRoutine(wellness).filter((r) => r.id !== generalToday().id);
  const later = new Date(2026, 5, 10, 22).toISOString();
  const ids = resolutionCandidates(upcoming, [wellness], { [generalToday().id]: later }, evening).map((r) => r.id);
  expect(ids).toContain(generalToday().id);
});
