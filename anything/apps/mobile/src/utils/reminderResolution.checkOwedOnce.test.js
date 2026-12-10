// A recurring check (wellness or photo) is owed once. A weekly "Chequeo de bienestar" never done showed one "Vencidos"
// card per missed Sunday back to the start of the 30-day window (TestFlight build 44: 15, 22, 29 November on
// 10 December), and a daily photo check missed for a month showed ~30 cards, each skipped by hand. Overdue now lists
// only the newest past occurrence of each check, and none once that one is done or skipped. Missed doses are untouched.
import { buildResolutionIndex, buildOverdueReminders } from "./reminderResolution";
import { ROUTINE_TYPES } from "../data/routinesData";

const local = (m, d, h, min = 0) => new Date(2026, m, d, h, min, 0);
const NOW = local(11, 10, 11, 23); // Thu 10 Dec 2026
const dayStr = (m, d) => `2026-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

// Mango's routine: weekly general check on Sunday (preferredDay 6, Mon=0) at 10:00, since August.
const weekly = (extraItems = []) => ({
  id: "37",
  petId: "6",
  isActive: true,
  notificationEnabled: true,
  type: ROUTINE_TYPES.WELLNESS_CHECK,
  createdAt: local(7, 22, 13).toISOString(),
  wellnessCheckItems: [
    { id: "w1", checkType: "general", frequency: "weekly", preferredDay: 6, preferredTime: "10:00", reminderEnabled: true },
    ...extraItems,
  ],
});
const wlog = (m, d, checkType = "general", index = 0) => ({
  routine_id: 37,
  wellness_check_item_index: index,
  check_type: checkType,
  values_json: { scheduledDate: dayStr(m, d) },
});
const list = (routines, { wellnessLogs = [], medicalLogs = [], photoChecks = [], dismissed = [] } = {}) =>
  buildOverdueReminders({
    routines,
    index: buildResolutionIndex({ wellnessLogs, medicalLogs, photoChecks }),
    dismissedKeys: new Set(dismissed),
    now: NOW,
    petId: "6",
  }).map((o) => `${o.type}:${o.checkType ?? o.relatedBodyArea ?? o.medicalCareItemId} ${new Date(o.scheduledAt).getMonth() + 1}/${new Date(o.scheduledAt).getDate()}`);

test("a weekly check never done: only last Sunday's is listed, not every Sunday since 15 Nov", () => {
  expect(list([weekly()])).toEqual(["wellness_check:general 12/6"]);
});

test("last Sunday's check logged: the older Sundays are gone too (Mango, 10 Dec)", () => {
  expect(list([weekly()], { wellnessLogs: [wlog(11, 6)] })).toEqual([]);
});

test("last Sunday's check skipped: the older Sundays are gone too", () => {
  const all = buildOverdueReminders({ routines: [weekly()], index: buildResolutionIndex({}), now: NOW, petId: "6" });
  expect(list([weekly()], { dismissed: [all[0].id] })).toEqual([]);
});

test("an older Sunday logged but last Sunday not: last Sunday's is still listed", () => {
  expect(list([weekly()], { wellnessLogs: [wlog(10, 29)] })).toEqual(["wellness_check:general 12/6"]);
});

test("each check of a routine is owed on its own", () => {
  const teeth = { id: "w2", checkType: "teeth", frequency: "daily", preferredTime: "09:00", reminderEnabled: true };
  expect(list([weekly([teeth])], { wellnessLogs: [wlog(11, 6)] })).toEqual(["wellness_check:teeth 12/10"]);
});

test("a daily photo check missed all month: one card, not thirty", () => {
  const photo = {
    id: "34",
    petId: "6",
    isActive: true,
    notificationEnabled: true,
    type: ROUTINE_TYPES.PHOTO_CHECK,
    createdAt: local(7, 1, 9).toISOString(),
    photoCheckSchedule: [{ id: "p1", bodyArea: "Paws", frequency: "daily", preferredTime: "09:00", reminderEnabled: true }],
  };
  expect(list([photo])).toEqual(["photo_check:Paws 12/10"]);
});

test("missed doses are NOT grouped: each missed dose of a daily med still shows", () => {
  const med = {
    id: "47",
    petId: "6",
    isActive: true,
    notificationEnabled: true,
    type: ROUTINE_TYPES.MEDICAL_CARE,
    createdAt: local(11, 7, 9).toISOString(),
    medicalCareItems: [
      { id: "m1", type: "medication", name: "Ibuprofeno", frequency: "daily", times: ["08:00"], startDate: "2026-12-08", reminderEnabled: true },
    ],
  };
  expect(list([med])).toEqual(["medical_care:m1 12/10", "medical_care:m1 12/9", "medical_care:m1 12/8"]);
});
