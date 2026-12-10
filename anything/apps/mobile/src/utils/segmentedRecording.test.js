import {
  MAX_VIDEO_MS,
  HOLD_THRESHOLD_MS,
  canPost,
  canRecordMore,
  elapsedMs,
  endSegment,
  finish,
  formatSeconds,
  initialRecState,
  isFull,
  pressOutcome,
  remainingMs,
  startSegment,
} from "./segmentedRecording";

describe("segmented recording (tap to start, tap to stop, tap to start again; 30 s total)", () => {
  it("is 30 seconds in total", () => {
    expect(MAX_VIDEO_MS).toBe(30_000);
  });

  it("adds clips up: 5 s + 7 s = 12 s, with a marker per clip", () => {
    let s = initialRecState();
    s = startSegment(s, 1_000);
    expect(elapsedMs(s, 6_000)).toBe(5_000);
    s = endSegment(s, 6_000);
    expect(s.phase).toBe("paused");
    // Paused time does not count.
    expect(elapsedMs(s, 60_000)).toBe(5_000);
    s = startSegment(s, 60_000);
    s = endSegment(s, 67_000);
    expect(s.recordedMs).toBe(12_000);
    expect(s.segments).toEqual([5_000, 7_000]);
    expect(remainingMs(s, 0)).toBe(18_000);
  });

  it("never goes past 30 s: the running clip is capped and the video is full", () => {
    let s = startSegment(initialRecState(), 0);
    s = endSegment(s, 25_000);
    s = startSegment(s, 100_000);
    expect(elapsedMs(s, 110_000)).toBe(30_000);
    expect(isFull(s, 110_000)).toBe(true);
    s = endSegment(s, 110_000);
    expect(s.recordedMs).toBe(30_000);
    expect(s.segments).toEqual([25_000, 5_000]);
    expect(canRecordMore(s, 110_000)).toBe(false);
    // A start when full changes nothing.
    expect(startSegment(s, 120_000)).toBe(s);
  });

  it("only one clip at a time, and nothing after the video is finished", () => {
    const rec = startSegment(initialRecState(), 0);
    expect(canRecordMore(rec, 1_000)).toBe(false);
    expect(startSegment(rec, 1_000)).toBe(rec);
    const done = finish(rec, 4_000);
    expect(done.phase).toBe("done");
    expect(done.recordedMs).toBe(4_000);
    expect(canRecordMore(done, 5_000)).toBe(false);
  });

  it("devices that cannot pause get one take: no second clip", () => {
    const paused = endSegment(startSegment(initialRecState(), 0), 3_000);
    expect(canRecordMore(paused, 4_000, { canPause: false })).toBe(false);
    expect(canRecordMore(paused, 4_000, { canPause: true })).toBe(true);
  });

  it("an accidental blip is not enough to post", () => {
    const blip = endSegment(startSegment(initialRecState(), 0), 200);
    expect(canPost(blip, 300)).toBe(false);
    const real = endSegment(startSegment(initialRecState(), 0), 2_000);
    expect(canPost(real, 2_100)).toBe(true);
  });

  it("a tap toggles; a hold pauses on release", () => {
    // Tap from idle/paused: starts and keeps recording hands-free.
    expect(pressOutcome("idle", 80)).toBe("keep-recording");
    expect(pressOutcome("paused", 80)).toBe("keep-recording");
    // Tap while recording: pause.
    expect(pressOutcome("recording", 80)).toBe("pause");
    // Hold (from anything): letting go pauses → continue / discard / post.
    expect(pressOutcome("idle", HOLD_THRESHOLD_MS)).toBe("pause");
    expect(pressOutcome("paused", 2_000)).toBe("pause");
  });

  it("formats the timer", () => {
    expect(formatSeconds(0)).toBe("0:00");
    expect(formatSeconds(7_900)).toBe("0:07");
    expect(formatSeconds(30_000)).toBe("0:30");
  });
});
