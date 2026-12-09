import { toEpochMs, repairEpochIso } from "./epochMs";

const MS = Date.parse("2026-12-09T09:00:00.000Z");

test("seconds become milliseconds; milliseconds stay", () => {
  expect(toEpochMs(MS / 1000)).toBe(MS);
  expect(toEpochMs(MS)).toBe(MS);
  expect(toEpochMs(String(MS / 1000))).toBe(MS);
  expect(toEpochMs("2026-12-09T09:00:00.000Z")).toBe(MS);
});

test("missing or broken values are NaN", () => {
  for (const v of [null, undefined, "", "nope", 0, -5]) expect(toEpochMs(v)).toBeNaN();
});

test("a 1970 time saved from a seconds value is put back; a real time is left alone", () => {
  const broken = new Date(MS / 1000).toISOString(); // what the bell stored on iOS: 1970-01-21…
  expect(broken.startsWith("1970-01-21")).toBe(true);
  expect(repairEpochIso(broken)).toBe("2026-12-09T09:00:00.000Z");
  expect(repairEpochIso("2026-12-09T09:00:00.000Z")).toBe("2026-12-09T09:00:00.000Z");
  expect(repairEpochIso(undefined)).toBeUndefined();
});
