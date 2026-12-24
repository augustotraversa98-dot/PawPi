import React, { memo } from "react";
import { View, Text } from "react-native";
import { Camera } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { COLORS, SPACING, RADIUS } from "@/constants/theme";
import { PawMark, PressableScale } from "@/components/ui";
import { PostCard } from "./PostCard";
import { BusinessPostCard } from "./BusinessPostCard";
import { isHouseholdPost } from "@/utils/feed/householdPosts";

// LockedFeedOverlay — the "post to unlock" FOMO feed (feed polish #4).
//
// The feed query already returns the full following+suggested feed regardless of
// whether the viewer has posted. While locked we render ALL of it as a normal,
// SCROLLABLE list where each card shows clear identity (avatar / pet name /
// @handle / "by owner") but a BLURRED photo and an obscured caption (PostCard
// owns that blur + the Reduce-Transparency fallback). Each card carries a
// rotating, name-aware CTA ("Post today's moment to see what {petName} is up
// to") — so scrolling reveals WHO posted and drives the urge to post to see
// WHAT. The old frozen "single lock message over a 3-post backdrop" is gone: a
// frozen wall read as buggy, and one repeated message had no pull.
//
// VISUAL: the locked-state chrome is the pre-glass "warm solid" look — solid
// cream cards with a soft terracotta shadow + peach hairline border.

// Solid warm card (pre-glass aesthetic): opaque card surface, soft terracotta
// shadow, peach border. Used by the zero-post "be the first" empty state.
const WARM_CARD = {
  backgroundColor: COLORS.card,
  borderRadius: RADIUS.card,
  shadowColor: COLORS.terracotta,
  shadowOffset: { width: 0, height: 8 },
  shadowOpacity: 0.12,
  shadowRadius: 24,
  elevation: 8,
  borderWidth: 1.5,
  borderColor: COLORS.peach,
};

// Solid coral CTA button (pre-glass aesthetic).
const WARM_BUTTON = {
  backgroundColor: COLORS.coral,
  borderRadius: RADIUS.control,
  paddingVertical: 14,
  paddingHorizontal: 28,
  flexDirection: "row",
  alignItems: "center",
  alignSelf: "flex-start",
  gap: 8,
  shadowColor: COLORS.coral,
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.3,
  shadowRadius: 8,
};

// The "be the first" empty locked state — brand-new account or no friends have
// posted yet today. Friendly message + CTA; never crashes with zero posts.
function EmptyLockedState({ petName, onPostPress, waitingFor }) {
  const { t } = useTranslation();
  return (
    <View
      style={{
        ...WARM_CARD,
        marginHorizontal: SPACING.lg,
        marginTop: SPACING.lg,
        padding: 26,
        alignItems: "center",
      }}
    >
      <View style={{ marginBottom: 8 }}>
        <PawMark size={40} color={COLORS.coral} />
      </View>
      <Text
        style={{
          fontSize: 18,
          fontWeight: "800",
          color: COLORS.warmBrown,
          textAlign: "center",
          letterSpacing: -0.3,
          marginBottom: 8,
        }}
      >
        {t("feed.lockedEmptyTitle")}
      </Text>
      <Text
        style={{
          fontSize: 13,
          color: COLORS.mutedBrown,
          textAlign: "center",
          lineHeight: 19,
          marginBottom: 20,
        }}
      >
        {waitingFor
          ? t("feed.lockedWaiting", { petName: waitingFor })
          : t("feed.lockedEmptyBody", { petName })}
      </Text>
      {waitingFor ? null : <UnlockCTA onPostPress={onPostPress} centered />}
    </View>
  );
}

function UnlockCTA({ onPostPress, centered }) {
  const { t } = useTranslation();
  return (
    <PressableScale
      onPress={onPostPress}
      accessibilityRole="button"
      style={[WARM_BUTTON, centered && { alignSelf: "center" }]}
    >
      <Camera size={18} color="#FFF" />
      <Text style={{ color: "#FFF", fontWeight: "800", fontSize: 15 }}>
        {t("feed.lockedPostToday")}
      </Text>
    </PressableScale>
  );
}

// Memoized row so PostCard's own memo holds: the per-card closures used to be created inline in the list's map,
// so ANY re-render of the Feed screen re-rendered every locked card. The callbacks the screen passes down are
// stable; the row rebuilds the per-post closure internally and only re-renders when its own post changes.
const LockedPostRow = memo(function LockedPostRow({
  post,
  lockedCtaIndex,
  onPostPress,
  onOpenProfile,
  waitingFor,
  streak,
  viewerPetName,
}) {
  return (
    <PostCard
      post={post}
      liked={false}
      locked
      streak={streak}
      lockedCtaIndex={lockedCtaIndex}
      onLockedPress={onPostPress}
      onOpenProfile={() => onOpenProfile?.(post)}
      waitingFor={waitingFor}
      viewerPetName={viewerPetName}
    />
  );
});

// A post of the viewer's OWN household (a dog they own, or one they are family / caregiver on) is never part of the lock: the
// server does not withhold it, so it shows exactly as it does on the unlocked Feed (photo, caption, paw, comments).
const HouseholdPostRow = memo(function HouseholdPostRow({
  post,
  liked,
  onToggleLike,
  onOpenBarks,
  onOpenDetail,
  onOpenProfile,
}) {
  return (
    <PostCard
      post={post}
      liked={liked}
      locked={false}
      onToggleLike={() => onToggleLike?.(post.id)}
      onOpenBarks={() => onOpenBarks?.(post)}
      onOpenDetail={() => onOpenDetail?.(post)}
      onOpenProfile={() => onOpenProfile?.(post)}
    />
  );
});

export function LockedFeedOverlay({
  posts,
  petName,
  onPostPress,
  onOpenProfile,
  onOpenBusinessPost,
  waitingFor = null,
  // The viewer's household (Set<string> of dog ids) and what its cards need to behave like unlocked ones.
  householdPetIds = null,
  likedPosts = {},
  onToggleLike,
  onOpenBarks,
  onOpenDetail,
  // Friends' current streaks (petId → days): the flame shows by the name even while the photo is locked.
  streakByPetId = {},
}) {
  const list = Array.isArray(posts) ? posts : [];

  if (list.length === 0) {
    return (
      <EmptyLockedState petName={petName} onPostPress={onPostPress} waitingFor={waitingFor} />
    );
  }

  // Render the WHOLE feed — the enclosing ScrollView scrolls it (feed polish #4).
  // Only PET moments are locked: a followed business's post is public marketing
  // content (the server leaves it unredacted), so it renders normally with the
  // business name + logo — never the "See 's day / posted today" lock. Each locked
  // pet card gets its pet-only position so its FOMO CTA rotates through the
  // name-aware variants instead of repeating one line down the list.
  let petIndex = 0;
  return (
    <View>
      {list.map((post) => {
        if (post.item_type === "provider_post") {
          return (
            <BusinessPostCard
              key={`business-${post.id}`}
              post={post}
              onPress={() => onOpenBusinessPost?.(post)}
            />
          );
        }
        if (isHouseholdPost(post, householdPetIds)) {
          return (
            <HouseholdPostRow
              key={post.id}
              post={post}
              liked={!!likedPosts?.[post.id]}
              onToggleLike={onToggleLike}
              onOpenBarks={onOpenBarks}
              onOpenDetail={onOpenDetail}
              onOpenProfile={onOpenProfile}
            />
          );
        }
        const lockedCtaIndex = petIndex++;
        return (
          <LockedPostRow
            key={post.id}
            post={post}
            lockedCtaIndex={lockedCtaIndex}
            onPostPress={onPostPress}
            onOpenProfile={onOpenProfile}
            waitingFor={waitingFor}
            streak={streakByPetId[post.pet_id] || 0}
            viewerPetName={petName}
          />
        );
      })}
    </View>
  );
}
