import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { CameraView, useCameraPermissions, useMicrophonePermissions } from "expo-camera";
import { RefreshCw, X } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING } from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import { alertPermissionRefused } from "@/utils/permissionAlert";
import {
  MAX_VIDEO_MS,
  canPost,
  canRecordMore,
  elapsedMs,
  endSegment,
  finish,
  formatSeconds,
  initialRecState,
  isFull,
  pressOutcome,
  startSegment,
} from "@/utils/segmentedRecording";

// 720p at 4 Mbit/s: 30 s ≈ 15 MB, well under the server's 45 MB video cap (uploadValidation MAX_VIDEO_UPLOAD_BYTES).
const VIDEO_BITRATE = 4_000_000;
// Native backstop in case the file grows past the cap anyway (the recording then simply ends).
const MAX_FILE_BYTES = 44 * 1024 * 1024;
const TICK_MS = 100;
const WHITE = "#FFF";

// Can this device pause and resume one recording (so clips become one video)?
// expo-camera's getSupportedFeatures() is an INSTANCE method of CameraView, not a static one: calling it on the class
// returned undefined, so every phone was treated as "cannot pause" and the first pause ended the video (TestFlight
// build 49). Ask the mounted camera, then the class prototype (the method only reads the native module), and as a
// last resort the OS: expo-camera pauses on Android and on iOS 18+.
export function supportsPause(cam) {
  try {
    const features =
      cam?.getSupportedFeatures?.() ??
      CameraView.getSupportedFeatures?.() ??
      CameraView.prototype?.getSupportedFeatures?.call(cam ?? null);
    if (typeof features?.toggleRecordingAsyncAvailable === "boolean") return features.toggleRecordingAsyncAvailable;
  } catch {
    // fall through to the OS check
  }
  if (Platform.OS === "android") return true;
  if (Platform.OS === "ios") return parseInt(String(Platform.Version), 10) >= 18;
  return false;
}

/**
 * Full-screen recorder for a daily video moment: up to 30 s in total, in as many clips as you like.
 * Tap the button to start, tap again to pause, tap to continue. Or hold it: it records while held, and letting go
 * pauses and offers continue, discard or post. The clips are one paused-and-resumed recording, so the result is a
 * single video file. Devices that cannot pause (iOS before 18) record one take: stopping ends it.
 *
 * onDone({ uri, durationMs }) hands the finished video to the composer (preview + caption); onClose cancels.
 */
export function SegmentedVideoRecorder({ visible, onClose, onDone }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [camPerm, requestCamPerm] = useCameraPermissions();
  const [micPerm, requestMicPerm] = useMicrophonePermissions();
  const [rec, setRec] = useState(initialRecState);
  const [now, setNow] = useState(() => Date.now());
  const [facing, setFacing] = useState("back");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [canPause, setCanPause] = useState(() => supportsPause(null));

  const cameraRef = useRef(null);
  const recRef = useRef(rec);
  recRef.current = rec;
  const recordingPromiseRef = useRef(null);
  const resultRef = useRef(null);
  const pressRef = useRef(null);
  const busyRef = useRef(false);
  // Bumped when a recording is finished or thrown away by us, so its late-settling promise changes nothing.
  const takeRef = useRef(0);
  // State changes go through the ref first, so a tap or tick right after sees them before the next render.
  const apply = useCallback((fn) => {
    recRef.current = fn(recRef.current);
    setRec(recRef.current);
  }, []);

  // Fresh state every time the recorder opens; ask for the camera (required) and the mic (sound is optional).
  useEffect(() => {
    // The camera unmounts when hidden, so it reports ready again on the next open.
    if (!visible) {
      setReady(false);
      return;
    }
    apply(() => initialRecState());
    setFacing("back");
    recordingPromiseRef.current = null;
    resultRef.current = null;
    let cancelled = false;
    (async () => {
      const cam = camPerm?.granted ? camPerm : await requestCamPerm();
      if (cancelled) return;
      if (!cam?.granted) {
        alertPermissionRefused(cam, {
          title: t("postComposer.cameraDeniedTitle"),
          body: t("postComposer.cameraDeniedVideoBody"),
          cancelLabel: t("common.cancel"),
          settingsLabel: t("common.openSettings"),
        });
        onClose?.();
        return;
      }
      if (!micPerm?.granted && micPerm?.canAskAgain !== false) await requestMicPerm();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const withBusy = useCallback(async (fn) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const pauseClip = useCallback(async () => {
    const at = Date.now();
    if (recRef.current.phase !== "recording") return;
    if (canPause) {
      apply((s) => endSegment(s, at));
      try {
        await cameraRef.current?.toggleRecordingAsync?.();
      } catch {
        // Could not pause: keep what we have and treat the video as finished.
        cameraRef.current?.stopRecording?.();
        apply((s) => finish(s, at));
      }
    } else {
      // One take only: stopping ends the video.
      apply((s) => finish(s, at));
      cameraRef.current?.stopRecording?.();
    }
  }, [canPause, apply]);

  const startClip = useCallback(async () => {
    const at = Date.now();
    const state = recRef.current;
    if (!ready || !canRecordMore(state, at, { canPause })) return;
    apply((s) => startSegment(s, at, { canPause }));
    if (state.phase === "idle") {
      const take = ++takeRef.current;
      const remainingS = Math.ceil((MAX_VIDEO_MS - state.recordedMs) / 1000);
      // The promise settles when the recording really ends (stop, size cap, an interruption).
      recordingPromiseRef.current = cameraRef.current
        ?.recordAsync({
          codec: "avc1",
          maxFileSize: MAX_FILE_BYTES,
          // Without pause the take is one continuous clip, so the native cap can do the 30 s too.
          ...(canPause ? {} : { maxDuration: remainingS }),
        })
        .then((res) => {
          if (take !== takeRef.current) return res?.uri ? res : null;
          resultRef.current = res?.uri ? res : null;
          // Ended on its own (size cap, a call came in): keep what we have, nothing more can be added.
          if (recRef.current.phase !== "done") apply((s) => finish(s, Date.now()));
          return resultRef.current;
        })
        .catch(() => null);
    } else {
      try {
        await cameraRef.current?.toggleRecordingAsync?.();
      } catch {
        apply((s) => finish(s, Date.now()));
      }
    }
  }, [ready, canPause, apply]);

  // Timer while recording; at 30 s the clip pauses itself and only discard / post remain.
  useEffect(() => {
    if (rec.phase !== "recording") return;
    const id = setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (isFull(recRef.current, at)) pauseClip();
    }, TICK_MS);
    return () => clearInterval(id);
  }, [rec.phase, pauseClip]);

  const onPressIn = useCallback(() => {
    pressRef.current = { at: Date.now(), phase: recRef.current.phase };
    if (recRef.current.phase !== "recording") startClip();
  }, [startClip]);

  const onPressOut = useCallback(() => {
    const press = pressRef.current;
    pressRef.current = null;
    if (!press) return;
    if (pressOutcome(press.phase, Date.now() - press.at) === "pause") pauseClip();
  }, [pauseClip]);

  // Stop the native recording (if still open) and wait for its file.
  const collectFile = useCallback(async () => {
    takeRef.current += 1;
    if (!recordingPromiseRef.current) return resultRef.current;
    cameraRef.current?.stopRecording?.();
    const res = await recordingPromiseRef.current;
    recordingPromiseRef.current = null;
    return res ?? resultRef.current;
  }, []);

  const post = useCallback(
    () =>
      withBusy(async () => {
        const at = Date.now();
        const final = finish(recRef.current, at);
        recRef.current = final;
        setRec(final);
        const res = await collectFile();
        if (!res?.uri) {
          Alert.alert(t("common.error"), t("videoRecorder.saveFailed"));
          apply(() => initialRecState());
          return;
        }
        onDone?.({ uri: res.uri, durationMs: final.recordedMs });
      }),
    [withBusy, collectFile, onDone, t],
  );

  const discardNow = useCallback(
    () =>
      withBusy(async () => {
        await collectFile();
        resultRef.current = null;
        recRef.current = initialRecState();
        setRec(recRef.current);
      }),
    [withBusy, collectFile],
  );

  const confirmDiscard = useCallback(
    (then) => {
      Alert.alert(t("videoRecorder.discardTitle"), t("videoRecorder.discardBody"), [
        { text: t("videoRecorder.keep"), style: "cancel" },
        {
          text: t("videoRecorder.discard"),
          style: "destructive",
          onPress: async () => {
            await discardNow();
            then?.();
          },
        },
      ]);
    },
    [t, discardNow],
  );

  const close = useCallback(() => {
    if (recRef.current.phase === "idle") onClose?.();
    else confirmDiscard(onClose);
  }, [confirmDiscard, onClose]);

  const shownNow = rec.phase === "recording" ? now : Date.now();
  const total = elapsedMs(rec, shownNow);
  const recording = rec.phase === "recording";
  const hasClip = rec.phase === "paused" || rec.phase === "done";
  const full = isFull(rec, shownNow);
  const moreAllowed = canRecordMore(rec, shownNow, { canPause });
  const postable = canPost(rec, shownNow);

  const hint = recording
    ? t("videoRecorder.hintRecording")
    : rec.phase === "idle"
      ? t("videoRecorder.hintIdle")
      : full
        ? t("videoRecorder.full")
        : moreAllowed
          ? t("videoRecorder.hintPaused")
          : null;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={close}>
      <View style={styles.root} testID="video-recorder">
        {visible && camPerm?.granted ? (
          <CameraView
            ref={cameraRef}
            style={StyleSheet.absoluteFill}
            facing={facing}
            mode="video"
            videoQuality="720p"
            videoBitrate={VIDEO_BITRATE}
            mute={!micPerm?.granted}
            onCameraReady={() => {
              setCanPause(supportsPause(cameraRef.current));
              setReady(true);
            }}
            testID="video-recorder-camera"
          />
        ) : null}

        {/* Top: close, progress across the 30 s with a tick between clips, timer, flip camera */}
        <View style={[styles.top, { paddingTop: insets.top + SPACING.sm }]}>
          <View style={styles.progressTrack} testID="video-recorder-progress">
            <View style={[styles.progressFill, { width: `${(total / MAX_VIDEO_MS) * 100}%` }]} />
            {rec.segments.slice(0, -1).reduce(
              (acc, ms) => {
                const at = acc.sum + ms;
                acc.sum = at;
                acc.marks.push(
                  <View key={at} style={[styles.segmentMark, { left: `${(at / MAX_VIDEO_MS) * 100}%` }]} />,
                );
                return acc;
              },
              { sum: 0, marks: [] },
            ).marks}
            {rec.phase === "paused" && rec.segments.length > 0 ? (
              <View style={[styles.segmentMark, { left: `${(rec.recordedMs / MAX_VIDEO_MS) * 100}%` }]} />
            ) : null}
          </View>
          <View style={styles.topRow}>
            <PressableScale
              onPress={close}
              accessibilityRole="button"
              accessibilityLabel={t("common.close")}
              testID="video-recorder-close"
              style={styles.iconBtn}
            >
              <X size={22} color={WHITE} />
            </PressableScale>
            <Text style={[TYPE.headline, styles.timer]} testID="video-recorder-timer">
              {formatSeconds(total)} / {formatSeconds(MAX_VIDEO_MS)}
            </Text>
            {rec.phase === "idle" ? (
              <PressableScale
                onPress={() => setFacing((f) => (f === "back" ? "front" : "back"))}
                accessibilityRole="button"
                accessibilityLabel={t("videoRecorder.flip")}
                testID="video-recorder-flip"
                style={styles.iconBtn}
              >
                <RefreshCw size={20} color={WHITE} />
              </PressableScale>
            ) : (
              <View style={styles.iconBtn} />
            )}
          </View>
        </View>

        {/* Bottom: hint, then continue / discard / post once a clip exists, and the record button */}
        <View style={[styles.bottom, { paddingBottom: insets.bottom + SPACING.xl }]}>
          {hint ? (
            <Text style={[TYPE.callout, styles.hint]} testID="video-recorder-hint">
              {hint}
            </Text>
          ) : null}

          <View style={styles.controlsRow}>
            <View style={styles.side}>
              {hasClip ? (
                <PressableScale
                  onPress={() => confirmDiscard()}
                  disabled={busy}
                  accessibilityRole="button"
                  testID="video-recorder-discard"
                  style={styles.sideBtn}
                >
                  <Text style={[TYPE.subhead, styles.sideText]}>{t("videoRecorder.discard")}</Text>
                </PressableScale>
              ) : null}
            </View>

            {rec.phase === "done" ? (
              <View style={styles.recordOuter} />
            ) : (
              <Pressable
                onPressIn={onPressIn}
                onPressOut={onPressOut}
                disabled={busy || !ready || (!recording && !moreAllowed)}
                accessibilityRole="button"
                accessibilityLabel={
                  recording ? t("videoRecorder.pause") : hasClip ? t("videoRecorder.continue") : t("videoRecorder.record")
                }
                accessibilityState={{ disabled: busy || !ready || (!recording && !moreAllowed) }}
                testID="video-recorder-button"
                style={[styles.recordOuter, !recording && !moreAllowed ? { opacity: 0.4 } : null]}
              >
                <View style={recording ? styles.recordInnerOn : styles.recordInner} />
              </Pressable>
            )}

            <View style={styles.side}>
              {hasClip ? (
                <PressableScale
                  onPress={post}
                  disabled={busy || !postable}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy || !postable }}
                  testID="video-recorder-post"
                  style={[styles.sideBtn, styles.postBtn, !postable ? { opacity: 0.5 } : null]}
                >
                  <Text style={[TYPE.subhead, styles.postText]}>{t("videoRecorder.post")}</Text>
                </PressableScale>
              ) : null}
            </View>
          </View>

          {hasClip && moreAllowed ? (
            <PressableScale
              onPress={startClip}
              disabled={busy}
              accessibilityRole="button"
              testID="video-recorder-continue"
              style={styles.continueBtn}
            >
              <Text style={[TYPE.subhead, styles.sideText]}>{t("videoRecorder.continue")}</Text>
            </PressableScale>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  top: { position: "absolute", top: 0, left: 0, right: 0, paddingHorizontal: SPACING.lg },
  progressTrack: {
    height: 5,
    borderRadius: 3,
    backgroundColor: "rgba(255,255,255,0.3)",
    overflow: "hidden",
  },
  progressFill: { height: 5, backgroundColor: COLORS.coral },
  segmentMark: { position: "absolute", top: 0, width: 2, height: 5, backgroundColor: WHITE },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: SPACING.md },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  timer: { color: WHITE, fontVariant: ["tabular-nums"] },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center", paddingHorizontal: SPACING.lg },
  hint: {
    color: WHITE,
    textAlign: "center",
    marginBottom: SPACING.lg,
    textShadowColor: "rgba(0,0,0,0.6)",
    textShadowRadius: 4,
  },
  controlsRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", alignSelf: "stretch" },
  side: { flex: 1, alignItems: "center" },
  sideBtn: {
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.chip,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  sideText: { color: WHITE, fontWeight: "700" },
  postBtn: { backgroundColor: COLORS.coral },
  postText: { color: WHITE, fontWeight: "800" },
  continueBtn: {
    marginTop: SPACING.md,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.chip,
    borderWidth: 1.5,
    borderColor: WHITE,
  },
  recordOuter: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 5,
    borderColor: WHITE,
    alignItems: "center",
    justifyContent: "center",
  },
  recordInner: { width: 64, height: 64, borderRadius: 32, backgroundColor: COLORS.coral },
  recordInnerOn: { width: 34, height: 34, borderRadius: 8, backgroundColor: COLORS.coral },
});

export default SegmentedVideoRecorder;
