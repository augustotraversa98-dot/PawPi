import React, { useMemo, memo } from "react";
import { View, Text } from "react-native";
import { PawPrint } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { COLORS, TYPE, SPACING } from "@/constants/theme";
import { PostCard } from "./PostCard";
import { PawMark } from "@/components/ui";

// (AUDIT A-15) Memoized row wrapper so React.memo(PostCard) actually holds. The
// feed used to pass fresh `() => onToggleLike(item.id)` closures to PostCard on
// every render, defeating its memo — so ANY state change on the Feed screen
// (opening a modal, a paw elsewhere) re-rendered every card. The callbacks the
// screen hands down are already stable; this wrapper is memoized on the item +
// its primitive liked/streak + those stable callbacks, and builds the per-item
// closures internally, so a card only re-renders when its own data changes.
const FeedPostRow = memo(function FeedPostRow({
  item,
  liked,
  streak,
  onToggleLike,
  onOpenBarks,
  onOpenDetail,
  onOpenProfile,
}) {
  return (
    <PostCard
      post={item}
      liked={liked}
      locked={false}
      streak={streak}
      onToggleLike={() => onToggleLike(item.id)}
      onOpenBarks={() => onOpenBarks(item)}
      onOpenDetail={() => onOpenDetail(item)}
      onOpenProfile={() => onOpenProfile(item)}
    />
  );
});
import { BusinessPostCard } from "./BusinessPostCard";
import { ProviderFeedCard } from "./ProviderFeedCard";
import { AdoptionFeedCard } from "./AdoptionFeedCard";
import { DayCard } from "./DayCard";
import { interleaveSuggestions } from "@/utils/feed/interleaveSuggestions";
import { groupFeedDayCards } from "@/utils/feed/groupFeedDayCards";

// Module-level (it used to be declared inside UnlockedFeed's render, so every render created a NEW component
// type and React unmounted + remounted the divider each time).
const SuggestedDivider = memo(function SuggestedDivider() {
  const { t } = useTranslation();
  return (
    <View
      testID="suggested-divider"
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: SPACING.xl,
        paddingTop: 6,
        paddingBottom: SPACING.md,
        gap: 6,
      }}
    >
      <PawPrint size={14} color={COLORS.terracotta} />
      <Text style={[TYPE.overline, { flexShrink: 1, color: COLORS.mutedBrown }]}>
        {t("feed.suggestedForYou")}
      </Text>
    </View>
  );
});

export function UnlockedFeed({
  posts,
  likedPosts,
  onToggleLike,
  onOpenBarks,
  onOpenDetail,
  onOpenProfile,
  suggestions,
  onOpenProvider,
  onOpenAdoption,
  onOpenBusinessPost,
  streakByPetId = {},
}) {
  const { t } = useTranslation();
  // Phase 2 ticket 2.13 — interleave provider/adoption "suggestion" cards between pet posts at a
  // controlled cadence + cap (see interleaveSuggestions). Posts keep their order/identity; the
  // BeReal lock upstream is unaffected (this only runs in the UNLOCKED feed).
  // FF3: collapse a pet's same-day daily moments into one multi-caregiver DayCard BEFORE interleaving
  // suggestions, so suggestion cadence counts a day card as one item (and never splits a group).
  const grouped = useMemo(() => groupFeedDayCards(posts), [posts]);
  const items = useMemo(
    () => interleaveSuggestions(grouped, suggestions),
    [grouped, suggestions],
  );

  // "Suggested for you" divider (ticket 2.58): the feed comes Following-first then
  // Suggested (each pet post carries feed_group from the API). Show the divider before
  // the FIRST suggested pet post — but only when there's followed content above it, so
  // it's a real boundary and never a dangling label over an empty Following section.
  // A day card (FF3) counts as pet content here so the boundary still lands correctly.
  const { dividerBeforeId } = useMemo(() => {
    const isPetContent = (it) =>
      (!it.kind || it.kind === "daycard") && it.item_type !== "provider_post";
    const hasFollowing = items.some(
      (it) => isPetContent(it) && it.feed_group === "following",
    );
    const firstSuggested = items.find(
      (it) => isPetContent(it) && it.feed_group === "suggested",
    );
    return {
      dividerBeforeId:
        hasFollowing && firstSuggested ? firstSuggested.id : null,
    };
  }, [items]);

  return (
    <>
      {/* Pet friends label */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md,
          gap: 6,
        }}
      >
        <PawPrint size={14} color={COLORS.terracotta} />
        <Text style={[TYPE.overline, { flexShrink: 1, color: COLORS.mutedBrown }]}>
          {t("feed.petFriendsMoments")}
        </Text>
      </View>

      {items.map((item) => {
        // Items render at full opacity with NO entrance animation — content
        // visibility must never depend on a layout animation completing (see
        // src/constants/motion.js). Motion here is limited to PostCard's
        // PressableScale press + the 2.64 double-tap paw, which can't hide rows.
        //
        // Suggestion cards carry a `kind` discriminator; pet posts never do, so they can never
        // be confused (no fake pet posts).
        if (item.kind === "provider") {
          return (
            <ProviderFeedCard
              key={`provider-${item.id}`}
              provider={item}
              onPress={() => onOpenProvider?.(item)}
            />
          );
        }
        if (item.kind === "adoption") {
          return (
            <AdoptionFeedCard
              key={`adoption-${item.id}`}
              listing={item}
              onPress={() => onOpenAdoption?.(item)}
            />
          );
        }
        // Business "daily moment" from a followed provider — its own card + detail route.
        // Keyed distinctly so its id space never collides with a pet post's.
        if (item.item_type === "provider_post") {
          return (
            <BusinessPostCard
              key={`business-${item.id}`}
              post={item}
              onPress={() => onOpenBusinessPost?.(item)}
            />
          );
        }
        // FF3 — a pet's same-day daily moments, grouped into one multi-caregiver day card.
        // Tapping opens the currently-shown slide's real post (paws/barks/comments live there).
        if (item.kind === "daycard") {
          const slides = item.dayCard?.slides || [];
          // A LONE daily moment (single author → single slide, the common case) is just a
          // normal post. Render it through the canonical PostCard so it inherits the 4:5
          // media, @handle, 🔥 streak, "Daily moment" tag, timestamp and the REAL paw
          // toggle/state for free — the divergent DayCard carousel is reserved for genuine
          // multi-caregiver days (2+ slides). groupFeedDayCards is left untouched, so the
          // interleave cadence + "Suggested" divider order are unaffected.
          if (slides.length <= 1) {
            const postItem = slides[0]?._post;
            if (!postItem) return null;
            return (
              <React.Fragment key={item.id}>
                {item.id === dividerBeforeId && <SuggestedDivider />}
                <FeedPostRow
                  item={postItem}
                  liked={!!likedPosts[postItem.id]}
                  streak={streakByPetId[postItem.pet_id] || 0}
                  onToggleLike={onToggleLike}
                  onOpenBarks={onOpenBarks}
                  onOpenDetail={onOpenDetail}
                  onOpenProfile={onOpenProfile}
                />
              </React.Fragment>
            );
          }
          return (
            <React.Fragment key={item.id}>
              {item.id === dividerBeforeId && <SuggestedDivider />}
              <DayCard
                dayCard={item.dayCard}
                likedByPostId={likedPosts}
                streak={streakByPetId[item.pet_id] || 0}
                onOpenDetail={(post) => post && onOpenDetail?.(post)}
              />
            </React.Fragment>
          );
        }
        return (
          <React.Fragment key={item.id}>
            {item.id === dividerBeforeId && <SuggestedDivider />}
            <FeedPostRow
              item={item}
              liked={!!likedPosts[item.id]}
              streak={streakByPetId[item.pet_id] || 0}
              onToggleLike={onToggleLike}
              onOpenBarks={onOpenBarks}
              onOpenDetail={onOpenDetail}
              onOpenProfile={onOpenProfile}
            />
          </React.Fragment>
        );
      })}

      {posts.length === 0 && (
        <View style={{ alignItems: "center", padding: 50 }}>
          <PawMark size={40} color={COLORS.coral} />
          <Text style={[TYPE.headline, { color: COLORS.mutedBrown, marginTop: SPACING.md }]}>
            {t("feed.emptyTitle")}
          </Text>
          <Text
            style={[
              TYPE.subhead,
              { color: COLORS.mutedBrown, marginTop: 4, textAlign: "center", fontWeight: "500" },
            ]}
          >
            {t("feed.emptyBody")}
          </Text>
        </View>
      )}
    </>
  );
}
