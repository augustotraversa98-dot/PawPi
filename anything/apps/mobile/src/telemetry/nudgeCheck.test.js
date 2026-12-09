// nudge_check: numbers only, at most once an hour, accepted by the on-device allow-list, and anything with text is not.
jest.mock("./track", () => ({ track: jest.fn() }));

import { track } from "./track";
import { reportNudgeCheck, resetNudgeCheckMemory, NUDGE_CHECK_MIN_GAP_MS } from "./nudgeCheck";
import { sanitizeEvent } from "./validate";

const report = (over = {}) => ({ daily_before: 2, daily_after: 1, same_pending: 3, same_shown: 0, result: "ok", ...over });

beforeEach(() => {
  resetNudgeCheckMemory();
  track.mockReset();
  track.mockImplementation(() => {});
});

it("sends the numbers as short strings plus the result word, and nothing else", () => {
  expect(reportNudgeCheck(report(), 1000)).toBe(true);
  expect(track.mock.calls).toEqual([
    ["nudge_check", { daily_before: "2", daily_after: "1", same_pending: "3", same_shown: "0", result: "ok" }],
  ]);
});

it("is at most once an hour", () => {
  reportNudgeCheck(report(), 1000);
  expect(reportNudgeCheck(report(), 1000 + NUDGE_CHECK_MIN_GAP_MS - 1)).toBe(false);
  expect(reportNudgeCheck(report(), 1000 + NUDGE_CHECK_MIN_GAP_MS)).toBe(true);
  expect(track).toHaveBeenCalledTimes(2);
});

it("caps big numbers at 999 and treats junk as 0, so nothing can fail the allow-list", () => {
  reportNudgeCheck(report({ daily_before: 5000, same_pending: -4, same_shown: Number.NaN, daily_after: "x" }), 1);
  expect(track.mock.calls[0][1]).toMatchObject({ daily_before: "999", same_pending: "0", same_shown: "0", daily_after: "0" });
});

it("sends nothing for a missing report and never throws", () => {
  expect(reportNudgeCheck(null, 1)).toBe(false);
  expect(reportNudgeCheck(undefined, 1)).toBe(false);
  track.mockImplementation(() => {
    throw new Error("no");
  });
  expect(() => reportNudgeCheck(report(), 2)).not.toThrow();
});

it("an unknown result word is reported as a read failure, never passed through", () => {
  reportNudgeCheck(report({ result: "A Mango le encantaría" }), 1);
  expect(track.mock.calls[0][1].result).toBe("list_failed");
});

it("what it sends passes the on-device allow-list, and text or extra props do not", () => {
  reportNudgeCheck(report(), 1);
  const [name, props] = track.mock.calls[0];
  expect(sanitizeEvent(name, props)).toBeTruthy();
  expect(sanitizeEvent(name, { ...props, same_pending: "A Mango le encantaría" })).toBeFalsy();
  expect(sanitizeEvent(name, { ...props, body: "x" })).toBeFalsy();
  expect(sanitizeEvent(name, { ...props, result: "maybe" })).toBeFalsy();
});
