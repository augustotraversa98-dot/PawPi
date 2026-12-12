import React, { useState, useEffect, useRef, useCallback, memo } from "react";
import {
  View,
  Text,
  Image,
  TextInput,
  Modal,
  Platform,
  Alert,
  Keyboard,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePageSheetTopInset } from "@/hooks/useSheetInsets";
import { Camera, ChevronLeft, Video as VideoIcon, X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import * as ImagePicker from "expo-image-picker";
import { Video, ResizeMode } from "expo-av";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  ELEVATION,
} from "@/constants/theme";
import { PawMark, PressableScale } from "@/components/ui";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { alertPermissionDenied } from "@/utils/permissionAlert";
import { speciesEmoji } from "@/constants/species";
import { fetchDailyAllowance } from "@/hooks/useDailyAllowance";
import { queryClient } from "@/utils/queryClient";
import { SegmentedVideoRecorder } from "@/components/Feed/SegmentedVideoRecorder";
import { MAX_VIDEO_MS } from "@/utils/segmentedRecording";
import { keyboardFirstBack } from "@/utils/keyboardFirstBack";

// Celebratory treatment for the daily "lucky" user (up to 4 photos or videos today instead of
// 1 photo + 1 video: daily carousel, migration 0181). Shown above the capture buttons ONLY when
// the server says they're lucky today. Pure presentation — it never gates capture/posting (the
// server re-checks on POST).
const LuckyDayBanner = memo(function LuckyDayBanner() {
  return (
    <View
      testID="composer-lucky-banner"
      style={{
        backgroundColor: COLORS.peach,
        borderRadius: RADIUS.card,
        padding: SPACING.lg,
        marginBottom: SPACING.xl,
        borderWidth: 1,
        borderColor: COLORS.honey,
      }}
    >
      <LuckyDayBannerContent />
    </View>
  );
});

function LuckyDayBannerContent() {
  const { t } = useTranslation();
  return (
    <>
      <Text style={[TYPE.headline, { color: COLORS.terracotta }]}>
        {t("postComposer.luckyTitle")}
      </Text>
      <Text
        style={[
          TYPE.callout,
          { color: COLORS.warmBrown, marginTop: SPACING.xs },
        ]}
      >
        {t("postComposer.luckyBody")}
      </Text>
    </>
  );
}

// "Photo or video?": the choice already used today, shown greyed with why (not tappable).
function UsedTodayOption({ icon: Icon, label, note, testID }) {
  return (
    <View
      testID={testID}
      accessibilityState={{ disabled: true }}
      accessibilityLabel={`${label}. ${note}`}
      style={{
        backgroundColor: MATERIALS.surfaceSunken,
        borderRadius: RADIUS.control,
        padding: SPACING.lg,
        alignItems: "center",
        opacity: 0.75,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md }}>
        <Icon size={22} color={COLORS.mutedBrown} />
        <Text style={[TYPE.headline, { color: COLORS.mutedBrown }]}>{label}</Text>
      </View>
      <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: SPACING.xs, textAlign: "center" }]}>{note}</Text>
    </View>
  );
}

// How long the page sheet takes to slide in before a camera can be presented over it.
export const SHEET_SETTLE_MS = 450;

// Matches the caption limit of PATCH /api/posts/[id].
export const MAX_CAPTION_LENGTH = 2000;

export const PostComposerModal = memo(function PostComposerModal({
  visible,
  petName,
  petSpecies,
  // The dog this moment is for: the server answers what is left of its day (daily carousel).
  petId,
  onClose,
  onPost,
  // ── Reuse controls (default = the pet daily-moment behavior, unchanged) ──
  // allowVideo: undefined → ask the server (/api/posts/video-eligibility?pet_id=…): everyone may add
  //   1 photo + 1 video to the day, the day's lucky users up to 4 items (daily carousel, 0181);
  //   true → always offer video (e.g. business moments, no daily lottery);
  //   false → never offer video (photo only).
  allowVideo,
  // showLuckyBanner: the celebratory "you're one of today's lucky users" treatment + the
  //   "Today only" chip. Pet moments show it; business moments don't (video is always available).
  showLuckyBanner = true,
  // startWith: "photo" | "video" when the caller's button already named the choice (e.g. "Add a video to today's
  //   post"): the composer opens that camera right away instead of asking "Photo or video?" again.
  startWith = null,
  // copy: optional string overrides so the SAME composer serves the business "Post a moment" flow
  //   with its own (localized) copy. Any omitted key falls back to the pet daily-moment string.
  copy,
}) {
  const { t: i18nT } = useTranslation();
  const insets = useSafeAreaInsets();
  // iOS pageSheets already start below the status bar; only Android (full-screen, edge-to-edge) needs it.
  const sheetTop = usePageSheetTopInset();
  // Preview mirrors the feed frame: 4:5 portrait (height = 1.25 × width) so what you
  // crop is what the card will show. Width = screen minus the ScrollView's 20pt gutters.
  // Live window width (not read once at load: on Android it can be stale, and it changes on rotate / split screen / foldables).
  const { width: SCREEN_W } = useWindowDimensions();
  const PREVIEW_W = SCREEN_W - 40;
  const PREVIEW_H = Math.round((PREVIEW_W * 5) / 4);
  const [step, setStep] = useState("picker"); // "picker" | "compose"
  const [mediaUri, setMediaUri] = useState(null);
  const [mediaType, setMediaType] = useState("image"); // "image" | "video"
  const [caption, setCaption] = useState("");
  // Whether to OFFER the video option. For the pet flow only the daily "lucky" user gets it (the
  // server is the real gate, POST re-checks); a caller can force it on/off via allowVideo.
  const [videoEligible, setVideoEligible] = useState(false);
  // Daily carousel: lucky today (up to 4 items), the server predates the carousel (video was the
  // lucky-only "Today only" bonus), and what is left of today's allowance (null = unknown → offer all).
  const [lucky, setLucky] = useState(false);
  const [legacyVideo, setLegacyVideo] = useState(false);
  const [allowance, setAllowance] = useState(null);
  // The in-app recorder (tap or hold, clips adding up to 30 s). Native only; web keeps the system picker.
  const [recorderOpen, setRecorderOpen] = useState(false);
  // What to open straight away when this open already knows the choice (see startWith), and whether this open
  // went straight to a camera: backing out of that camera then closes the composer instead of showing a question.
  const autoStartRef = useRef(null);
  const [directStart, setDirectStart] = useState(false);
  const captionRef = useRef(null);
  const scrollRef = useRef(null);
  const keyboardUpRef = useRef(false);

  // While the keyboard is up, keep the end of the form (caption + Post button) pinned in view.
  // KeyboardAwareScrollView scrolls the focused input above the keyboard when it opens; this
  // covers the content growing afterwards (it adds the keyboard padding a beat later, and the
  // caption grows as you type) so the Post button never slides back under the keyboard.
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const subs = [
      Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", () => {
        keyboardUpRef.current = true;
      }),
      Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => {
        keyboardUpRef.current = false;
      }),
    ];
    return () => subs.forEach((sub) => sub.remove());
  }, []);
  const handleContentSizeChange = useCallback(() => {
    if (keyboardUpRef.current) scrollRef.current?.scrollToEnd?.({ animated: true });
  }, []);

  // Effective copy — pet daily-moment defaults, overridable per key by the `copy` prop.
  const c = copy ?? {};
  const t = {
    pickerHeader: c.pickerHeader ?? i18nT("postComposer.pickerHeader"),
    composeHeader: c.composeHeader ?? i18nT("postComposer.composeHeader"),
    heading: c.heading ?? i18nT("postComposer.heading"),
    subheading:
      c.subheading ?? i18nT("postComposer.subheading", { petName }),
    takePhoto: c.takePhoto ?? i18nT("postComposer.takePhoto"),
    recordVideo: c.recordVideo ?? i18nT("postComposer.recordVideo"),
    todayOnly: c.todayOnly ?? i18nT("postComposer.todayOnly"),
    captionLabel:
      c.captionLabel ?? i18nT("postComposer.captionLabel", { petName }),
    captionPlaceholder:
      c.captionPlaceholder ??
      i18nT("postComposer.captionPlaceholder", { petName, emoji: speciesEmoji(petSpecies) }).trim(),
    submit: c.submit ?? i18nT("postComposer.submit"),
  };

  // Reset every time modal opens, then decide whether to offer video. When the caller fixes
  // allowVideo we honor it directly; otherwise (pet flow) we ask the server what is left of the day.
  // "Photo or video?" must show both choices at once (Tats, TestFlight build 43: the video button popped in a second
  // or two late, so it looked like photo-only). So the composer starts from the day's answer the feed already holds
  // (the daily card's ["daily-allowance", petId] query), or, with none cached, offers both (everyone may add a video
  // a day); the fresh answer then corrects it. The server re-checks every post anyway.
  useEffect(() => {
    if (!visible) return;
    setStep("picker");
    setMediaUri(null);
    setMediaType("image");
    setCaption("");
    setRecorderOpen(false);

    setDirectStart(false);
    autoStartRef.current = null;

    if (allowVideo !== undefined) {
      autoStartRef.current = startWith === "photo" || (startWith === "video" && allowVideo === true) ? startWith : null;
      setVideoEligible(allowVideo === true);
      setLucky(false);
      setLegacyVideo(false);
      setAllowance(null);
      return;
    }

    const applyAnswer = (r) => {
      setVideoEligible(r.videoAllowed);
      setLucky(r.lucky);
      setLegacyVideo(r.legacy);
      setAllowance(r.allowance);
    };
    const cached = petId ? queryClient.getQueryData(["daily-allowance", petId]) : null;
    // No question when there is only one thing left to add today: open that camera.
    const onlyChoice = cached?.allowance && cached.allowance.remaining > 0
      ? cached.allowance.can_post_photo && !(cached.videoAllowed && cached.allowance.can_post_video)
        ? "photo"
        : cached.videoAllowed && cached.allowance.can_post_video && !cached.allowance.can_post_photo
          ? "video"
          : null
      : null;
    autoStartRef.current = startWith ?? onlyChoice;
    if (cached) {
      applyAnswer(cached);
    } else {
      setVideoEligible(true);
      setLucky(false);
      setLegacyVideo(false);
      setAllowance(null);
    }

    let cancelled = false;
    (async () => {
      try {
        const r = await fetchDailyAllowance(petId);
        if (!r || cancelled) return; // no answer → keep what is shown; the server decides on POST
        applyAnswer(r);
        if (petId) queryClient.setQueryData(["daily-allowance", petId], r);
      } catch {
        // Network/parse failure → keep what is shown, never block posting.
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- startWith is read once per open
  }, [visible, allowVideo, petId]);

  // What to offer. Unknown allowance → offer what the server allows in general (it re-checks on POST).
  const offerPhoto = !allowance || allowance.can_post_photo !== false;
  const offerVideo = videoEligible && (!allowance || allowance.can_post_video !== false);
  // "Photo or video?": the option already used today stays on screen, greyed, with why, so the question is always
  // the same two choices (Tats, TestFlight build 43). Only when the other one is still open.
  const photoUsedToday = !!allowance && allowance.can_post_photo === false && offerVideo;
  const videoUsedToday = !!allowance && videoEligible && allowance.can_post_video === false && offerPhoto;
  // Something is already in today's post: the new item joins it as a slide.
  const addingToToday = !!allowance && allowance.used > 0;

  // The camera can fail to open (no camera app, the activity was destroyed, storage full): say so instead of an
  // unhandled rejection and a button that does nothing.
  const launchCamera = useCallback(async (options) => {
    try {
      return await ImagePicker.launchCameraAsync(options);
    } catch {
      Alert.alert(i18nT("common.error"), i18nT("postComposer.cameraFailed"));
      return null;
    }
  }, [i18nT]);

  // Android Back / swipe-down on the preview step used to close the whole composer and drop the photo and caption
  // without a word. With a photo picked, ask first (same pattern as the vet-record discard guard).
  const requestClose = useCallback(() => {
    if (step !== "compose" || !mediaUri) {
      onClose();
      return;
    }
    Alert.alert(i18nT("postComposer.discardTitle"), i18nT("postComposer.discardBody"), [
      { text: i18nT("postComposer.keepEditing"), style: "cancel" },
      { text: i18nT("postComposer.discardConfirm"), style: "destructive", onPress: onClose },
    ]);
  }, [step, mediaUri, onClose, i18nT]);

  const takePhoto = useCallback(async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      // Posting needs the camera, so a refusal always offers the way back: Cancel + Open settings, already after the
      // first "Don't allow" (it used to be a lone OK telling people to go to Settings; Android QA 2026-12-12, R2-02).
      alertPermissionDenied(i18nT, i18nT("postComposer.cameraDeniedTitle"), i18nT("postComposer.cameraDeniedBody"));
      return;
    }
    const result = await launchCamera({
      allowsEditing: true,
      aspect: [4, 5], // 4:5 portrait — matches the feed frame (PostCard)
      quality: 0.85,
    });
    if (!result) return "cancelled";
    if (!result.canceled) {
      setMediaUri(result.assets[0].uri);
      setMediaType("image");
      setStep("compose");
      return "taken";
    }
    return "cancelled";
  }, [launchCamera, i18nT]);
  const takePhotoRef = useRef(null);
  takePhotoRef.current = takePhoto;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // The recorder hands back one finished video (all clips together) → straight to preview + caption.
  const handleRecorded = useCallback(({ uri }) => {
    setRecorderOpen(false);
    setMediaUri(uri);
    setMediaType("video");
    setStep("compose");
  }, []);

  const takeVideo = useCallback(async () => {
    if (Platform.OS !== "web") {
      // Permissions are asked by the recorder itself (camera + microphone).
      setRecorderOpen(true);
      return;
    }
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      // Posting needs the camera, so a refusal always offers the way back: Cancel + Open settings, already after the
      // first "Don't allow" (it used to be a lone OK telling people to go to Settings; Android QA 2026-12-12, R2-02).
      alertPermissionDenied(i18nT, i18nT("postComposer.cameraDeniedTitle"), i18nT("postComposer.cameraDeniedVideoBody"));
      return;
    }
    const result = await launchCamera({
      mediaTypes: ["videos"],
      videoMaxDuration: MAX_VIDEO_MS / 1000,
      quality: 0.85,
    });
    if (!result) return;
    if (!result.canceled) {
      setMediaUri(result.assets[0].uri);
      setMediaType("video");
      setStep("compose");
    }
  }, [launchCamera, i18nT]);

  const takeVideoRef = useRef(takeVideo);
  takeVideoRef.current = takeVideo;

  // Remove friction (Tats): a choice made before the composer opened is not asked again. Opens that camera once
  // per open; a cancel there closes the composer, since the user never saw the question.
  useEffect(() => {
    if (!visible || !autoStartRef.current) return;
    const kind = autoStartRef.current;
    autoStartRef.current = null;
    setDirectStart(true);
    // Let the sheet finish sliding in first: iOS will not present the camera over a sheet that is still animating.
    const timer = setTimeout(async () => {
      if (kind === "video") takeVideoRef.current?.();
      else if ((await takePhotoRef.current?.()) === "cancelled") onCloseRef.current?.();
    }, SHEET_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [visible]);

  // Double-tap guard: a second tap before the sheet finishes closing must not post twice.
  const submittedRef = useRef(false);
  useEffect(() => {
    if (visible) submittedRef.current = false;
  }, [visible]);
  const handleSubmit = useCallback(() => {
    if (!mediaUri || submittedRef.current) return;
    submittedRef.current = true;
    onPost({ uri: mediaUri, caption, mediaType });
    onClose();
  }, [mediaUri, caption, mediaType, onPost, onClose]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={keyboardFirstBack(requestClose)}
    >
      {/* No KeyboardAvoidingView: it measures against the screen, not the pageSheet, so it
          under-pads by the sheet's top offset. KeyboardAwareScrollView below measures in
          window coordinates and is the single keyboard mechanism for the compose step. */}
      <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
        {/* Header */}
        <View
          style={{
            paddingTop: sheetTop + 6,
            paddingHorizontal: 20,
            paddingBottom: 14,
            backgroundColor: COLORS.card,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            borderBottomWidth: 1,
            borderBottomColor: COLORS.peach,
          }}
        >
          {step === "compose" ? (
            <PressableScale
              onPress={() => setStep("picker")}
              accessibilityRole="button"
              style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
            >
              <ChevronLeft size={20} color={COLORS.coral} />
              <Text style={[TYPE.body, { color: COLORS.coral, fontWeight: "700" }]}>
                {i18nT("common.back")}
              </Text>
            </PressableScale>
          ) : (
            <PressableScale accessibilityLabel={i18nT("common.close")} onPress={onClose} accessibilityRole="button">
              <X size={22} color={COLORS.mutedBrown} />
            </PressableScale>
          )}
          <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
            {step === "picker" ? t.pickerHeader : t.composeHeader}
          </Text>
          <View style={{ width: 40 }} />
        </View>

        {step === "picker" ? (
          // ── STEP 1: Photo picker ──
          <View style={{ flex: 1, justifyContent: "center", padding: SPACING.xxl }}>
            <View style={{ alignItems: "center", marginBottom: SPACING.huge }}>
              <PawMark size={48} color={COLORS.coral} />
              <Text
                style={[
                  TYPE.title,
                  { color: COLORS.warmBrown, marginTop: SPACING.md, textAlign: "center" },
                ]}
              >
                {t.heading}
              </Text>
              <Text
                style={[
                  TYPE.callout,
                  { color: COLORS.mutedBrown, marginTop: SPACING.sm, textAlign: "center" },
                ]}
              >
                {t.subheading}
              </Text>
            </View>

            {/* Celebratory treatment for the daily "lucky" user — only when the
                server says they're eligible today. Suppressed for callers where
                video isn't a daily bonus (e.g. business moments). */}
            {lucky && showLuckyBanner ? <LuckyDayBanner /> : null}

            {addingToToday ? (
              <Text
                testID="composer-adding-to-today"
                style={[
                  TYPE.footnote,
                  { color: COLORS.terracotta, textAlign: "center", marginBottom: SPACING.lg, fontWeight: "600" },
                ]}
              >
                {i18nT("postComposer.addingToToday", { count: allowance.remaining })}
              </Text>
            ) : null}

            {allowance && !offerPhoto && !offerVideo ? (
              <Text
                testID="composer-day-full"
                style={[TYPE.callout, { color: COLORS.mutedBrown, textAlign: "center" }]}
              >
                {i18nT("postComposer.dayFull")}
              </Text>
            ) : null}

            {photoUsedToday ? <UsedTodayOption icon={Camera} label={t.takePhoto} note={i18nT("postComposer.photoUsed")} testID="composer-photo-used" /> : null}

            {offerPhoto ? (
            <PressableScale
              onPress={takePhoto}
              accessibilityRole="button"
              testID="composer-take-photo"
              style={{
                backgroundColor: COLORS.coral,
                borderRadius: RADIUS.control,
                padding: SPACING.lg,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: SPACING.md,
                shadowColor: COLORS.coral,
                ...ELEVATION.sm,
              }}
            >
              <Camera size={22} color="#FFF" />
              <Text style={[TYPE.headline, { color: "#FFF" }]}>{t.takePhoto}</Text>
            </PressableScale>
            ) : null}

            {/* Video: everyone may add one a day (daily carousel); hidden once today's video is in,
                unless the user is lucky (up to 4 items). The server re-checks on POST. */}
            {offerVideo ? (
              <PressableScale
                onPress={takeVideo}
                accessibilityRole="button"
                testID="composer-take-video"
                style={{
                  marginTop: offerPhoto || photoUsedToday ? SPACING.md : 0,
                  backgroundColor: COLORS.card,
                  borderRadius: RADIUS.control,
                  padding: SPACING.lg,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: SPACING.md,
                  borderWidth: 1.5,
                  borderColor: COLORS.coral,
                }}
              >
                <VideoIcon size={22} color={COLORS.coral} />
                <Text style={[TYPE.headline, { color: COLORS.coral }]}>
                  {t.recordVideo}
                </Text>
                {/* "Today only" tag marks the pet flow's special, time-limited option. Hidden for
                    callers where video isn't a daily bonus (e.g. business moments). */}
                {showLuckyBanner && legacyVideo ? (
                  <View
                    style={{
                      backgroundColor: COLORS.coral,
                      borderRadius: RADIUS.chip,
                      paddingHorizontal: SPACING.sm,
                      paddingVertical: 2,
                    }}
                  >
                    <Text style={[TYPE.caption, { color: "#FFF" }]}>
                      {t.todayOnly}
                    </Text>
                  </View>
                ) : null}
              </PressableScale>
            ) : null}

            {offerVideo ? (
              <Text
                testID="composer-video-hint"
                style={[TYPE.footnote, { color: COLORS.mutedBrown, textAlign: "center", marginTop: SPACING.sm }]}
              >
                {i18nT("postComposer.videoHint")}
              </Text>
            ) : null}

            {videoUsedToday ? (
              <View style={{ marginTop: SPACING.md }}>
                <UsedTodayOption icon={VideoIcon} label={t.recordVideo} note={i18nT("postComposer.videoUsed")} testID="composer-video-used" />
              </View>
            ) : null}
          </View>
        ) : (
          // ── STEP 2: Preview + caption ──
          <KeyboardAwareScrollView
            inPageSheet
            ref={scrollRef}
            testID="composer-scroll"
            contentContainerStyle={{ padding: 20, paddingBottom: 40 + insets.bottom }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            onContentSizeChange={handleContentSizeChange}
          >
            {/* Media preview — a looping muted video for video posts, the photo
                as before for image posts. */}
            <View style={{ position: "relative", marginBottom: 18 }}>
              {mediaType === "video" ? (
                <Video
                  testID="composer-video-preview"
                  source={{ uri: mediaUri }}
                  style={{
                    width: PREVIEW_W,
                    height: PREVIEW_H,
                    borderRadius: RADIUS.control,
                    backgroundColor: "#000",
                  }}
                  resizeMode={ResizeMode.COVER}
                  isLooping
                  shouldPlay
                  isMuted
                />
              ) : (
                <Image
                  source={{ uri: mediaUri }}
                  style={{
                    width: PREVIEW_W,
                    height: PREVIEW_H,
                    borderRadius: RADIUS.control,
                  }}
                  resizeMode="cover"
                />
              )}
              <PressableScale
                onPress={() => setStep("picker")}
                accessibilityRole="button"
                accessibilityLabel={
                  mediaType === "video"
                    ? i18nT("postComposer.changeVideo")
                    : i18nT("postComposer.changePhoto")
                }
                style={{
                  position: "absolute",
                  top: SPACING.md,
                  right: SPACING.md,
                  backgroundColor: MATERIALS.overlay,
                  borderRadius: RADIUS.chip,
                  padding: SPACING.sm,
                }}
              >
                <Camera size={18} color="#FFF" />
              </PressableScale>
            </View>

            {/* Caption */}
            <Text
              style={[
                TYPE.callout,
                { fontWeight: "800", color: COLORS.warmBrown, marginBottom: SPACING.sm },
              ]}
            >
              {t.captionLabel}
            </Text>
            <TextInput
              accessibilityLabel={t.captionPlaceholder}
              ref={captionRef}
              style={[
                TYPE.body,
                {
                  backgroundColor: MATERIALS.surfaceSunken,
                  borderRadius: RADIUS.control,
                  padding: SPACING.lg,
                  minHeight: 100,
                  // Bounded so a long caption scrolls inside the field instead of pushing the
                  // Post button off-screen above the keyboard (small iPhones, ES copy).
                  maxHeight: 160,
                  textAlignVertical: "top",
                  marginBottom: SPACING.xxl,
                  color: COLORS.warmBrown,
                  borderWidth: 1.5,
                  borderColor: MATERIALS.hairline,
                },
              ]}
              testID="composer-caption"
              placeholder={t.captionPlaceholder}
              placeholderTextColor={COLORS.mutedBrown}
              multiline
              // Same limit the server applies to a caption edit, so a long caption never fails after the upload.
              maxLength={MAX_CAPTION_LENGTH}
              value={caption}
              onChangeText={setCaption}
            />

            <PressableScale
              onPress={handleSubmit}
              accessibilityRole="button"
              style={{
                backgroundColor: COLORS.coral,
                borderRadius: RADIUS.control,
                padding: SPACING.lg,
                alignItems: "center",
                shadowColor: COLORS.coral,
                ...ELEVATION.sm,
              }}
            >
              <Text style={[TYPE.headline, { color: "#FFF" }]}>
                {t.submit}
              </Text>
            </PressableScale>
          </KeyboardAwareScrollView>
        )}

        {Platform.OS !== "web" ? (
          <SegmentedVideoRecorder
            visible={recorderOpen}
            onClose={() => {
              setRecorderOpen(false);
              // Opened straight into the recorder: backing out goes back to the feed, not to a question.
              if (directStart && step === "picker") onClose();
            }}
            onDone={handleRecorded}
          />
        ) : null}
      </View>
    </Modal>
  );
});
