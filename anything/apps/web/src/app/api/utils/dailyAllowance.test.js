import { describe, it, expect, vi } from "vitest";

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));

import {
  computeDailyAllowance,
  allowanceRefusal,
  isLuckyDay,
  STANDARD_DAILY_LIMIT,
  LUCKY_DAILY_LIMIT,
} from "./dailyAllowance";

const photo = (slot = 1) => ({ media_type: "image", daily_slot: slot });
const video = (slot = 1) => ({ media_type: "video", daily_slot: slot });

describe("computeDailyAllowance — everyone: 1 photo + 1 video a day", () => {
  it("nothing posted yet: both offered, slot 1", () => {
    const a = computeDailyAllowance([], { lucky: false });
    expect(a).toMatchObject({ limit: STANDARD_DAILY_LIMIT, used: 0, remaining: 2, can_post_photo: true, can_post_video: true, next_slot: 1 });
  });

  it("photo posted: only the video is left, slot 2", () => {
    const a = computeDailyAllowance([photo(1)], { lucky: false });
    expect(a).toMatchObject({ remaining: 1, can_post_photo: false, can_post_video: true, next_slot: 2 });
  });

  it("video posted first: only the photo is left", () => {
    const a = computeDailyAllowance([video(1)], { lucky: false });
    expect(a).toMatchObject({ can_post_photo: true, can_post_video: false, next_slot: 2 });
  });

  it("photo + video: the day is full", () => {
    const a = computeDailyAllowance([photo(1), video(2)], { lucky: false });
    expect(a).toMatchObject({ remaining: 0, can_post_photo: false, can_post_video: false, next_slot: null });
  });

  it("a deleted slot-1 item frees slot 1", () => {
    const a = computeDailyAllowance([video(2)], { lucky: false });
    expect(a.next_slot).toBe(1);
  });

  it("rows written before migration 0181 (no slot) count as slot 1", () => {
    const a = computeDailyAllowance([{ media_type: "image", daily_slot: null }], { lucky: false });
    expect(a.next_slot).toBe(2);
  });
});

describe("computeDailyAllowance — lucky: up to 4 items, any mix", () => {
  it("two photos and a video are fine, the 4th item is still open", () => {
    const a = computeDailyAllowance([photo(1), photo(2), video(3)], { lucky: true });
    expect(a).toMatchObject({ lucky: true, limit: LUCKY_DAILY_LIMIT, remaining: 1, can_post_photo: true, can_post_video: true, next_slot: 4 });
  });

  it("4 items: full", () => {
    const a = computeDailyAllowance([photo(1), photo(2), video(3), video(4)], { lucky: true });
    expect(a).toMatchObject({ remaining: 0, can_post_photo: false, can_post_video: false, next_slot: null });
  });
});

describe("allowanceRefusal", () => {
  it("names the reason with a stable code", () => {
    expect(allowanceRefusal(computeDailyAllowance([photo(1)]), "image").code).toBe("daily_photo_used");
    expect(allowanceRefusal(computeDailyAllowance([video(1)]), "video").code).toBe("daily_video_used");
    expect(allowanceRefusal(computeDailyAllowance([photo(1), video(2)]), "image").code).toBe("daily_limit_reached");
    expect(allowanceRefusal(computeDailyAllowance([photo(1)]), "video")).toBeNull();
  });
});

describe("isLuckyDay — the selection rule", () => {
  it("is deterministic per (user, day) and re-rolls across days", () => {
    expect(isLuckyDay(42, "2026-12-09", 50)).toBe(isLuckyDay(42, "2026-12-09", 50));
    const days = Array.from({ length: 60 }, (_, i) => `2026-10-${String((i % 28) + 1).padStart(2, "0")}`);
    const results = new Set(days.map((d) => isLuckyDay(42, d, 50)));
    expect(results.size).toBe(2); // sometimes lucky, sometimes not
  });

  it("tracks the rollout percentage across users (≈10% by default)", () => {
    let lucky = 0;
    for (let u = 1; u <= 5000; u += 1) if (isLuckyDay(u, "2026-12-09", 10)) lucky += 1;
    expect(lucky / 5000).toBeGreaterThan(0.07);
    expect(lucky / 5000).toBeLessThan(0.13);
  });

  it("0% → nobody, 100% → everybody, missing input → not lucky", () => {
    expect(isLuckyDay(1, "2026-12-09", 0)).toBe(false);
    expect(isLuckyDay(1, "2026-12-09", 100)).toBe(true);
    expect(isLuckyDay(null, "2026-12-09", 100)).toBe(false);
  });

  it("LUCKY_ROLLOUT_PCT wins over VIDEO_ROLLOUT_PCT", () => {
    const prev = { l: process.env.LUCKY_ROLLOUT_PCT, v: process.env.VIDEO_ROLLOUT_PCT };
    process.env.LUCKY_ROLLOUT_PCT = "100";
    process.env.VIDEO_ROLLOUT_PCT = "0";
    try {
      expect(isLuckyDay(7, "2026-12-09")).toBe(true);
    } finally {
      if (prev.l === undefined) delete process.env.LUCKY_ROLLOUT_PCT; else process.env.LUCKY_ROLLOUT_PCT = prev.l;
      if (prev.v === undefined) delete process.env.VIDEO_ROLLOUT_PCT; else process.env.VIDEO_ROLLOUT_PCT = prev.v;
    }
  });
});
