// A wellness log was matched to its check only by POSITION (wellness_check_item_index). Removing a check shifted the
// ones after it: with [Coat, Teeth] both checked daily, removing Coat made Teeth index 0, so every past Teeth log
// (index 1) stopped matching and each past Teeth check came back as missed ("Ayer", "mar 10:00", ...), while Coat's
// old logs (index 0) marked Teeth done on days nobody checked its teeth. Built-in checks now match by check_type
// (one per routine); custom checks and old logs with no check_type still match by position.
import { buildResolutionIndex, isInstanceResolved } from "./reminderResolution";
import { generateOverdueInstances } from "./reminderGenerator";
import { ROUTINE_TYPES } from "../data/routinesData";

const local = (m, d, h, min = 0) => new Date(2026, m, d, h, min, 0);
const NOW = local(11, 10, 12); // 10 Dec 2026, 12:00
const dayStr = (d) => `2026-12-${String(d).padStart(2, "0")}`;

const check = (id, checkType, extra = {}) => ({
  id, checkType, frequency: "daily", preferredTime: "10:00", days: [], reminderEnabled: true, ...extra,
});
const routine = (items) => ({
  id: "12",
  petId: "3",
  isActive: true,
  notificationEnabled: true,
  type: ROUTINE_TYPES.WELLNESS_CHECK,
  createdAt: local(11, 8, 9).toISOString(), // first check: 8 Dec 10:00
  wellnessCheckItems: items,
});
const log = (index, checkType, d) => ({
  routine_id: 12,
  wellness_check_item_index: index,
  check_type: checkType,
  values_json: { scheduledDate: dayStr(d) },
});
// Every past check NOT matched by a log, newest first. (Overdue itself lists only the newest open check per check,
// see reminderResolution.checkGroupKey; this file is about which log matches which check.)
const overdue = (r, logs) => {
  const index = buildResolutionIndex({ wellnessLogs: logs });
  return generateOverdueInstances(r, { lookbackDays: 30, now: NOW })
    .filter((o) => !isInstanceResolved(o, index))
    .sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt))
    .map((o) => `${o.checkType} ${new Date(o.scheduledAt).getDate()}`);
};

const COAT = check("w_coat", "skin_coat");
const TEETH = check("w_teeth", "custom", { customName: "Dientes" });
const MOBILITY = check("w_mob", "mobility");

test("removing the first check: the second keeps its past logs (no phantom missed checks)", () => {
  // Mobility checked on 8, 9 and 10 Dec while the routine was [Coat, Mobility]; Coat only on 10 Dec.
  const logs = [...[8, 9, 10].map((d) => log(1, "mobility", d)), log(0, "skin_coat", 10)];
  expect(overdue(routine([COAT, MOBILITY]), logs)).toEqual(["skin_coat 9", "skin_coat 8"]);
  // Coat removed: Mobility is now index 0.
  expect(overdue(routine([MOBILITY]), logs)).toEqual([]);
});

test("a removed check's logs never mark the check that moved into its place as done", () => {
  // Only Coat was checked on 8 and 9 Dec; Mobility never.
  const logs = [8, 9].map((d) => log(0, "skin_coat", d));
  expect(overdue(routine([MOBILITY]), logs)).toEqual(["mobility 10", "mobility 9", "mobility 8"]);
});

test("custom checks still match by position", () => {
  const logs = [8, 9, 10].map((d) => log(1, "custom", d));
  expect(overdue(routine([MOBILITY, TEETH]), logs)).toEqual(["mobility 10", "mobility 9", "mobility 8"]);
});

test("old logs with no check_type still match by position", () => {
  const logs = [8, 9, 10].map((d) => log(0, null, d));
  expect(overdue(routine([MOBILITY]), logs)).toEqual([]);
});
