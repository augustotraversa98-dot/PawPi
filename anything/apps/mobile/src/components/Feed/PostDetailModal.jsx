import React, { memo, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Image,
  Modal,
  useWindowDimensions,
  ActivityIndicator,
  Alert,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePageSheetTopInset } from "@/hooks/useSheetInsets";
import { useTranslation } from "react-i18next";
import { speciesT } from "@/utils/speciesCopy";
import { ownerDisplayName } from "@/utils/ownerDisplayName";
import { memberDisplayName } from "@/utils/sharingLabels";
import { PawPrint, Megaphone, Trash2, X, Pencil } from "lucide-react-native";
import {
  COLORS,
  TAG_COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
} from "@/constants/theme";
import { PawMark, PressableScale } from "@/components/ui";
import { ModerationMenu } from "@/components/moderation/ModerationMenu";
import { usePostBarks } from "@/hooks/useFeedPosts";
import { PetAvatar } from "@/components/Pets/PetAvatar";
import { DailyShareButton } from "./DailyShareButton";
import { PawersModal } from "./PawersModal";
import { BarkModal } from "./BarkModal";
import { PawablePhoto } from "./PawablePhoto";
import { FeedVideo } from "./FeedVideo";
import { formatRelativeTime } from "@/utils/relativeTime";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";

export const PostDetailModal = memo(function PostDetailModal({
  visible,
  post,
  liked,
  canDelete = false,
  // Did the viewer write it? Decides whether report / block is offered. (A dog's owner may delete a member's moment,
  // and can still report it.) Defaults to canDelete for callers that do not tell them apart.
  isOwnPost,
  canEdit = false,
  onDelete,
  onClose,
  onToggleLike,
  // Barks open in a sheet ON TOP of this post (QA 2026-12-12 R2-03: closing the post first dropped
  // the user back on the Feed when they closed the comments). onBarkAdded(postId, newCount) lets the
  // caller update its counts.
  onBarkAdded,
  onOpenProfile,
  onSaveCaption,
  // The dog's current streak when it is a friend's (0 = no flame).
  streak = 0,
}) {
  const insets = useSafeAreaInsets();
  // iOS pageSheets already start below the status bar; only Android (full-screen, edge-to-edge) needs it.
  const sheetTop = usePageSheetTopInset();
  const { t } = useTranslation();
  // Live window width (not read once at load: on Android it can be stale, and it changes on rotate / split screen / foldables).
  const { width: SCREEN_W } = useWindowDimensions();

  // Real bark thread for this post, scoped by post.id (same hook the BarkModal
  // uses). Called before the early return so hook order stays stable.
  const { data: barks = [], isLoading: loadingBarks } = usePostBarks(post?.id);

  // Caption edit state (ticket 2.65). localCaption holds the just-saved text so
  // the modal reflects the edit immediately even before the feed cache refreshes.
  const [editing, setEditing] = useState(false);
  const [pawersOpen, setPawersOpen] = useState(false);
  // Mounted from the first open on, so the sheet can animate closed (and its dim fade out) instead of vanishing.
  const [pawersMounted, setPawersMounted] = useState(false);
  // barksOpen: { focus } while the comments sheet is up. focus = the user asked to write one.
  const [barksOpen, setBarksOpen] = useState(null);
  const openBarks = (focus) => setBarksOpen({ focus });
  const [draft, setDraft] = useState("");
  const [savingCaption, setSavingCaption] = useState(false);
  const [localCaption, setLocalCaption] = useState(null);

  useEffect(() => {
    // Reset edit state whenever we open a different post.
    setEditing(false);
    setLocalCaption(null);
    setBarksOpen(null);
  }, [post?.id]);

  useEffect(() => {
    if (!visible) setBarksOpen(null);
  }, [visible]);

  // A second tap on Save before the first save re-renders must not send the caption twice.
  const savingRef = useRef(false);

  if (!post) return null;

  // Read the real DB post fields, mirroring PostCard so the viewer matches the
  // feed card exactly (same paw/bark counts). Old denormalized names are kept
  // only as a compatibility fallback — no mock store, no placeholder images.
  const dogName = post.pet_name || post.dogName;
  const petHandle = post.pet_handle;
  const ownerName = memberDisplayName(t, post.username || post.ownerName);
  const avatar = post.pet_avatar || post.avatar;
  const photo = post.image_url || post.photo;
  // Daily video moments (step 4): play video posts inline (poster + tap-to-play),
  // like the unlocked feed card. Image posts are unchanged.
  const isVideo = post.media_type === "video";
  const videoUri = post.video_url;
  const posterUri = post.video_thumbnail_url;
  const caption = post.caption;
  // Real relative time from created_at (ticket 2.38; A2b) — localized, and honest when
  // absent (empty string renders nothing rather than a fabricated "just now").
  const timestamp = formatRelativeTime(post.created_at, { t });
  const pawsCount = post.paw_count ?? post.paws ?? 0;
  const barksCount = post.bark_count ?? post.barks ?? 0;
  // `tag` stays the canonical English string — it's the TAG_COLORS lookup key
  // (@/constants/colors.js) — while `tagLabel` is what actually renders.
  const tag = post.is_daily_update ? "Daily moment" : post.tag || "Moment";
  const tagLabel =
    tag === "Daily moment"
      ? t("feed.dailyMomentTag")
      : tag === "Moment"
        ? t("feed.momentTag")
        : tag;

  // Double-tap the photo to Paw (ticket 2.64): paw only when not already pawed
  // (never un-paws on double-tap); reuses the same toggle the paw button uses so
  // the button + count stay in sync.
  const handleDoubleTapPaw = () => {
    if (!liked && onToggleLike) onToggleLike();
  };

  // Edit-my-caption (ticket 2.65): shown only on the owner's own post (same
  // signal as delete) and when a save handler is wired. Text only.
  const displayCaption = localCaption ?? caption;
  const hasCaption = !!(displayCaption && String(displayCaption).trim());
  const canEditCaption = canEdit && typeof onSaveCaption === "function";

  const startEditCaption = () => {
    setDraft(displayCaption ?? "");
    setEditing(true);
  };

  const saveEditCaption = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    const next = draft;
    setSavingCaption(true);
    try {
      await onSaveCaption(next);
      setLocalCaption(next);
      setEditing(false);
    } catch (e) {
      Alert.alert(t("feed.saveFailedTitle"), t("feed.saveFailedBody"));
    } finally {
      savingRef.current = false;
      setSavingCaption(false);
    }
  };

  // Android Back while editing the caption used to close the whole moment and drop the edit. Back now leaves the
  // editor first; with a changed caption it asks before throwing the change away.
  const handleRequestClose = () => {
    if (!editing) {
      onClose?.();
      return;
    }
    if (draft === (displayCaption ?? "")) {
      setEditing(false);
      return;
    }
    Alert.alert(t("postComposer.discardTitle"), t("postComposer.discardBody"), [
      { text: t("postComposer.keepEditing"), style: "cancel" },
      { text: t("postComposer.discardConfirm"), style: "destructive", onPress: () => setEditing(false) },
    ]);
  };

  // The close X with a changed caption asks first too (it dropped the edit silently); otherwise it just closes.
  const handleCloseX = () => {
    if (editing && draft !== (displayCaption ?? "")) {
      Alert.alert(t("postComposer.discardTitle"), t("postComposer.discardBody"), [
        { text: t("postComposer.keepEditing"), style: "cancel" },
        {
          text: t("postComposer.discardConfirm"),
          style: "destructive",
          onPress: () => {
            setEditing(false);
            onClose?.();
          },
        },
      ]);
      return;
    }
    onClose?.();
  };

  const tagStyle = TAG_COLORS[tag] || {
    bg: COLORS.peach,
    text: COLORS.terracotta,
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleRequestClose}
    >
      <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
        {/* Header. More room under the sheet's rounded top corners (Tats, 2026-12-12: the X and the trash/share
            icons sat almost on the curve): a deeper top inset, wider side padding, and equal-width side slots so
            the title stays centred and truncates instead of pushing the icons out. */}
        <View
          testID="post-detail-header"
          style={{
            paddingTop: sheetTop + 16,
            paddingHorizontal: SPACING.xxl,
            paddingBottom: 14,
            backgroundColor: COLORS.card,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACING.md,
            borderBottomWidth: 1,
            borderBottomColor: COLORS.peach,
          }}
        >
          <View style={{ flex: 1, alignItems: "flex-start" }}>
            <PressableScale accessibilityLabel={t("common.close")} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={handleCloseX} accessibilityRole="button">
              <X size={22} color={COLORS.mutedBrown} />
            </PressableScale>
          </View>
          <Text
            numberOfLines={1}
            style={[TYPE.headline, { color: COLORS.warmBrown, textAlign: "center", flexShrink: 1 }]}
          >
            {t("feed.petMomentTitle")}
          </Text>
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACING.lg }}>
            {canDelete ? (
              <PressableScale onPress={onDelete} accessibilityLabel={t("feed.deletePostLabel")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                <Trash2 size={20} color={COLORS.coral} />
              </PressableScale>
            ) : null}
            {/* Real share: reuses the 2.28 branded capture + system share sheet. */}
            <DailyShareButton petName={dogName} photoUri={photo} />
            {/* Report/Block (T4) — only on someone else's post (own post shows Delete above). */}
            <ModerationMenu
              targetType="post"
              targetId={post?.id}
              authorUserId={post?.user_id}
              isOwn={isOwnPost ?? canDelete}
            />
          </View>
        </View>

        <KeyboardAwareScrollView
          inPageSheet
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        >
          {/* Avatar + name row */}
          <TouchableOpacity
            onPress={onOpenProfile}
            accessibilityRole="button"
            style={{
              flexDirection: "row",
              alignItems: "center",
              padding: 16,
              justifyContent: "space-between",
            }}
          >
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: 1, flexShrink: 1, marginRight: SPACING.sm }}
            >
              <View
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: 23,
                  borderWidth: 2.5,
                  borderColor: COLORS.coral,
                  overflow: "hidden",
                }}
              >
                <PetAvatar uri={avatar || undefined} name={dogName} size={41} />
              </View>
              <View style={{ flexShrink: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <Text numberOfLines={1} style={[TYPE.headline, { color: COLORS.warmBrown, flexShrink: 1 }]}>
                    {dogName}
                  </Text>
                  {streak > 0 ? (
                    <Text accessibilityLabel={t("feedUi.shared.dayStreak", { count: streak })} style={{ fontSize: 13 }}>
                      🔥{streak}
                    </Text>
                  ) : null}
                </View>
                {petHandle ? (
                  <Text numberOfLines={1} style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>
                    @{petHandle}
                  </Text>
                ) : null}
                <Text numberOfLines={1} style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>
                  {/* No dangling " · " when the post carries no time (QA night N-01). */}
                  {[ownerName ? t("search.byOwner", { name: ownerName }) : "", timestamp].filter(Boolean).join(" · ")}
                </Text>
              </View>
            </View>
            <View
              style={{
                backgroundColor: tagStyle.bg,
                paddingHorizontal: SPACING.md,
                paddingVertical: SPACING.xs,
                borderRadius: RADIUS.chip,
              }}
            >
              <Text style={[TYPE.caption, { color: tagStyle.text }]}>
                {tagLabel}
              </Text>
            </View>
          </TouchableOpacity>

          {/* Media — double tap gives a Paw (2.64). Video posts play inline
              (poster + tap-to-play); image posts render exactly as before. */}
          {isVideo ? (
            <FeedVideo
              testID="detail-post-video"
              videoUri={videoUri}
              posterUri={posterUri}
              onDoubleTap={handleDoubleTapPaw}
              species={post.pet_species}
              style={{ width: SCREEN_W, height: SCREEN_W }}
            />
          ) : (
            // Instagram-style: full screen width, height from the image's natural
            // aspect (clamped 1:1 → 4:5), matching the feed card (feed polish #3).
            <PawablePhoto
              testID="detail-post-photo"
              photoUri={photo}
              onDoubleTap={handleDoubleTapPaw}
              species={post.pet_species}
              accessibilityLabel={dogName ? t("feed.photoA11y", { name: dogName }) : undefined}
              responsiveWidth={SCREEN_W}
            />
          )}

          {/* Caption. Tighter bottom (Tats, 2026-12-12), like the feed card: the row's 44pt tap targets already pad it. */}
          <View style={{ padding: 18, paddingBottom: SPACING.xs }}>
            {editing ? (
              <View style={{ marginBottom: 16 }}>
                <TextInput
                  accessibilityLabel={t("feed.captionPlaceholder")}
                  testID="edit-caption-input"
                  value={draft}
                  onChangeText={setDraft}
                  multiline
                  maxLength={2000}
                  placeholder={t("feed.captionPlaceholder")}
                  placeholderTextColor={COLORS.mutedBrown}
                  style={[
                    TYPE.body,
                    {
                      minHeight: 72,
                      backgroundColor: COLORS.card,
                      borderRadius: RADIUS.control,
                      borderWidth: 1.5,
                      borderColor: MATERIALS.hairline,
                      paddingHorizontal: SPACING.md,
                      paddingVertical: SPACING.sm,
                      color: COLORS.warmBrown,
                      textAlignVertical: "top",
                    },
                  ]}
                />
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "flex-end",
                    gap: SPACING.lg,
                    marginTop: SPACING.sm,
                  }}
                >
                  <PressableScale
                    testID="cancel-caption"
                    onPress={() => setEditing(false)}
                    disabled={savingCaption}
                    accessibilityRole="button"
                  >
                    <Text style={[TYPE.subhead, { fontWeight: "700", color: COLORS.mutedBrown }]}>
                      {t("common.cancel")}
                    </Text>
                  </PressableScale>
                  <PressableScale
                    testID="save-caption"
                    onPress={saveEditCaption}
                    disabled={savingCaption}
                    accessibilityRole="button"
                  >
                    <Text style={[TYPE.subhead, { fontWeight: "800", color: COLORS.coral }]}>
                      {savingCaption ? t("feedUi.postDetailModal.saving") : t("common.save")}
                    </Text>
                  </PressableScale>
                </View>
              </View>
            ) : hasCaption ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "flex-start",
                  marginBottom: SPACING.md,
                }}
              >
                <Text style={[TYPE.body, { flex: 1, color: COLORS.warmBrown, lineHeight: 23 }]}>
                  <Text style={{ fontWeight: "800" }}>{dogName} </Text>
                  {displayCaption}
                </Text>
                {canEditCaption ? (
                  <PressableScale
                    testID="edit-caption"
                    onPress={startEditCaption}
                    accessibilityLabel={t("feed.editCaptionLabel")}
                    accessibilityRole="button"
                    style={{ paddingLeft: SPACING.sm, paddingTop: 2 }}
                  >
                    <Pencil size={16} color={COLORS.mutedBrown} />
                  </PressableScale>
                ) : null}
              </View>
            ) : canEditCaption ? (
              // Empty caption + owner: an explicit "Add a caption" affordance that
              // opens the same 2.65 editor. Without this an empty-caption post had
              // no discoverable way to ADD a caption (only a tiny inline pencil).
              <PressableScale
                testID="add-caption"
                onPress={startEditCaption}
                accessibilityLabel={t("feed.addCaptionLabel")}
                accessibilityRole="button"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACING.sm,
                  marginBottom: 16,
                }}
              >
                <Pencil size={16} color={COLORS.coral} />
                <Text style={[TYPE.body, { color: COLORS.coral, fontWeight: "700" }]}>
                  {t("feedUi.postDetailModal.addACaption")}
                </Text>
              </PressableScale>
            ) : null}

            {/* Action row */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                paddingTop: SPACING.xs,
                borderTopWidth: 1,
                borderTopColor: MATERIALS.hairline,
                gap: SPACING.xl,
              }}
            >
              <PressableScale
                onPress={onToggleLike}
                onLongPress={() => {
                  setPawersMounted(true);
                  setPawersOpen(true);
                }}
                delayLongPress={350}
                accessibilityHint={t("feed.pawersModal.longPressHint")}
                testID="detail-paw"
                accessibilityRole="button"
                accessibilityLabel={speciesT(t, post.pet_species, "feed.pawsCount", { count: pawsCount })}
                accessibilityState={{ selected: !!liked }}
                style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}
              >
                <PawPrint
                  size={24}
                  color={liked ? COLORS.coral : COLORS.mutedBrown}
                  fill={liked ? COLORS.coral : "none"}
                />
                <Text
                  style={[
                    TYPE.callout,
                    { fontWeight: "700", color: liked ? COLORS.coral : COLORS.mutedBrown },
                  ]}
                >
                  {speciesT(t, post.pet_species, "feed.pawsCount", { count: pawsCount })}
                </Text>
              </PressableScale>

              <PressableScale
                testID="post-detail-barks-count"
                onPress={() => openBarks(false)}
                accessibilityRole="button"
                accessibilityLabel={speciesT(t, post.pet_species, "feed.barkModal.barksCount", { count: barksCount })}
                style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}
              >
                <Megaphone size={22} color={COLORS.mutedBrown} />
                <Text style={[TYPE.callout, { fontWeight: "700", color: COLORS.mutedBrown }]}>
                  {speciesT(t, post.pet_species, "feed.barkModal.barksCount", { count: barksCount })}
                </Text>
              </PressableScale>
            </View>
          </View>

          {/* Comment previews */}
          <View
            style={{
              paddingHorizontal: SPACING.lg,
              borderTopWidth: 1,
              borderTopColor: MATERIALS.hairline,
              paddingTop: SPACING.md,
            }}
          >
            <Text style={[TYPE.callout, { fontWeight: "800", color: COLORS.warmBrown, marginBottom: SPACING.sm }]}>
              {speciesT(t, post.pet_species, "feedUi.postDetailModal.barksCount", { count: barksCount })}
            </Text>
            {loadingBarks ? (
              <View style={{ alignItems: "center", paddingVertical: SPACING.xl }}>
                <ActivityIndicator size="small" color={COLORS.coral} />
              </View>
            ) : barks.length === 0 ? (
              // Compact empty state (Tats, 2026-12-12: too much space): one centred line, the paws beside the text.
              <View
                testID="detail-no-barks"
                style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: SPACING.sm, paddingVertical: SPACING.sm }}
              >
                <PawMark size={20} color={COLORS.coral} />
                <Text style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>
                  {speciesT(t, post.pet_species, "feed.noBarksYet")}
                </Text>
              </View>
            ) : (
              barks.map((bark) => (
                <View
                  key={bark.id}
                  style={{
                    flexDirection: "row",
                    marginBottom: SPACING.md,
                    gap: SPACING.sm,
                    alignItems: "flex-start",
                  }}
                >
                  <PetAvatar uri={bark.pet_avatar_url} size={32} />
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: COLORS.card,
                      borderRadius: RADIUS.control,
                      padding: SPACING.md,
                      borderWidth: 1,
                      borderColor: MATERIALS.hairline,
                    }}
                  >
                    <Text style={[TYPE.footnote, { fontWeight: "800", color: COLORS.coral, marginBottom: 3 }]}>
                      {bark.pet_handle ? `@${bark.pet_handle}` : ownerDisplayName(bark.username, t)}
                    </Text>
                    <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "500", lineHeight: 19 }]}>
                      {bark.text}
                    </Text>
                  </View>
                </View>
              ))
            )}
            <PressableScale
              testID="post-detail-add-bark"
              onPress={() => openBarks(true)}
              accessibilityRole="button"
              style={{
                borderRadius: RADIUS.control,
                padding: SPACING.md,
                backgroundColor: COLORS.sand,
                alignItems: "center",
                borderWidth: 1,
                borderColor: MATERIALS.hairline,
                marginTop: SPACING.sm,
              }}
            >
              <Text style={[TYPE.callout, { color: COLORS.coral, fontWeight: "700" }]}>
                {speciesT(t, post.pet_species, "feedUi.postDetailModal.addABark")}
              </Text>
            </PressableScale>
          </View>
        </KeyboardAwareScrollView>
      </View>
      {/* Comments, nested so they stack over this post and closing them comes back here. */}
      <BarkModal
        visible={!!barksOpen}
        post={post}
        focusInput={!!barksOpen?.focus}
        onClose={() => setBarksOpen(null)}
        onBarkAdded={onBarkAdded}
      />
      {/* Who pawed (long press on the patitas count). Nested so it stacks over this sheet. */}
      {pawersMounted ? (
        <PawersModal visible={pawersOpen} postId={post?.id} onClose={() => setPawersOpen(false)} onBeforeNavigate={onClose} />
      ) : null}
    </Modal>
  );
});
