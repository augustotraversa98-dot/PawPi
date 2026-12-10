// Segmented ("tap to start, tap to stop, tap to start again") recording for daily video moments.
//
// Pure state helpers, no React and no camera: the recorder screen (SegmentedVideoRecorder) drives the camera and
// asks these what to do. One native recording is paused and resumed (expo-camera toggleRecordingAsync, iOS 18+ and
// Android), so the clips come out as ONE file and the post stays a single video. Devices without pause/resume get a
// single take instead (stop = done).
//
// Times are milliseconds. `now` is always passed in so tests need no fake timers.

// Total length of a daily video, all clips together (Tats, TestFlight build 43 feedback).
export const MAX_VIDEO_MS = 30_000;

// A press held at least this long is a "hold to record": letting go pauses and offers continue / discard / post.
// A shorter press is a tap that toggles recording on or off.
export const HOLD_THRESHOLD_MS = 300;

// A clip shorter than this is treated as nothing recorded (an accidental double tap), so Post stays off.
export const MIN_VIDEO_MS = 500;

/** @typedef {{ phase: "idle"|"recording"|"paused"|"done", recordedMs: number, segmentStartedAt: number|null, segments: number[] }} RecState */

/** @returns {RecState} */
export function initialRecState() {
  return { phase: "idle", recordedMs: 0, segmentStartedAt: null, segments: [] };
}

/** Recorded time so far, counting the clip that is running now. Never above MAX_VIDEO_MS. */
export function elapsedMs(state, now) {
  const running = state.phase === "recording" && state.segmentStartedAt != null ? Math.max(0, now - state.segmentStartedAt) : 0;
  return Math.min(MAX_VIDEO_MS, state.recordedMs + running);
}

export function remainingMs(state, now) {
  return Math.max(0, MAX_VIDEO_MS - elapsedMs(state, now));
}

/** True once the clips add up to the 30 s limit. */
export function isFull(state, now) {
  return remainingMs(state, now) <= 0;
}

/** Can another clip start? Not while one runs, after the video is finished, or once 30 s are used. */
export function canRecordMore(state, now, { canPause = true } = {}) {
  if (state.phase === "recording" || state.phase === "done") return false;
  if (state.phase === "paused" && !canPause) return false;
  return !isFull(state, now);
}

/** Is there enough to post? */
export function canPost(state, now) {
  return elapsedMs(state, now) >= MIN_VIDEO_MS;
}

/** Start the first clip, or the next one. Returns the same state when no clip may start. */
export function startSegment(state, now, opts) {
  if (!canRecordMore(state, now, opts)) return state;
  return { ...state, phase: "recording", segmentStartedAt: now };
}

/** Stop the running clip and keep what it recorded (capped so the total never passes 30 s). */
export function endSegment(state, now) {
  if (state.phase !== "recording") return state;
  const total = elapsedMs(state, now);
  const clip = total - state.recordedMs;
  return {
    ...state,
    phase: "paused",
    recordedMs: total,
    segmentStartedAt: null,
    segments: clip > 0 ? [...state.segments, clip] : state.segments,
  };
}

/** The video is final (posting, or a device that cannot pause). */
export function finish(state, now) {
  const ended = endSegment(state, now);
  return { ...ended, phase: "done" };
}

/**
 * What a press on the record button means, decided when the finger lifts.
 * @param {"idle"|"recording"|"paused"|"done"} phaseAtPressIn  phase when the finger went down
 * @param {number} pressMs how long the finger was down
 * @returns {"keep-recording"|"pause"} keep-recording = it was a tap that started a clip (stays on, hands-free);
 *   pause = a tap while recording, or the end of a hold.
 */
export function pressOutcome(phaseAtPressIn, pressMs) {
  if (pressMs >= HOLD_THRESHOLD_MS) return "pause";
  return phaseAtPressIn === "recording" ? "pause" : "keep-recording";
}

/** "0:07" style label for the timer. */
export function formatSeconds(ms) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return `0:${String(s).padStart(2, "0")}`;
}
