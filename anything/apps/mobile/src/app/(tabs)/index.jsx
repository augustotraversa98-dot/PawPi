import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { View, ActivityIndicator, Text, Alert } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useGuardedRouter } from "@/hooks/useGuardedRouter";
import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, ELEVATION } from "@/constants/theme";
import { PressableScale, PawMark } from "@/components/ui";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import { FeedHeader } from "@/components/Feed/FeedHeader";
import { DailyPromptCard } from "@/components/Feed/DailyPromptCard";
import { GettingStartedCard } from "@/components/Home/GettingStartedCard";
import { LockedFeedOverlay } from "@/components/Feed/LockedFeedOverlay";
import { UnlockedFeed } from "@/components/Feed/UnlockedFeed";
import { FollowedMilestones } from "@/components/Feed/MilestoneEventCard";
import { PostComposerModal } from "@/components/Feed/PostComposerModal";
import { BarkModal } from "@/components/Feed/BarkModal";
import { PostDetailModal } from "@/components/Feed/PostDetailModal";
import { useFeedData } from "@/hooks/useFeedData";
import { canDoOnPetOrUnknown } from "@/utils/petPermissions";
import { canManageMoment, canDeleteMoment } from "@/utils/postPermissions";
import { useMyProfileId } from "@/hooks/useUserProfile";
import { useFeedSuggestions } from "@/hooks/useFeedSuggestions";
import { usePostingStreak, useUpdatePostCaption, useTogglePaw } from "@/hooks/useFeedPosts";
import { useFriendStreaks } from "@/hooks/useFriendStreaks";
import { friendDogIds } from "@/utils/feed/householdPosts";
import { stashProviderPost } from "@/utils/providerPostHandoff";
import useBottomClearance from "@/hooks/useBottomClearance";
import FeedSkeleton from "@/components/Feed/FeedSkeleton";

export default function FeedScreen() {
  const bottomClearance = useBottomClearance();
  const router = useGuardedRouter();
  const { t } = useTranslation();
  const {
    petProfile,
    canPostMoment: canPostMomentFromFeed,
    postingPet,
    ownedPetIds,
    householdPetIds,
    petName,
    petSpecies,
    hasPostedToday,
    dailyAllowance,
    feedUnlocked,
    todayPostId,
    todayDailyUpdatePost,
    posts,
    likedPosts,
    handlePost,
    handleToggleLike,
    handleBarkAdded,
    handleDeletePost,
    refetchPosts,
    refetchTodayDailyUpdate,
    loadingPosts,
    lockResolving,
    postsError,
    uploading,
    uploadingVideo,
  } = useFeedData();

  // Posting streak for the active pet (ticket 2.37) — the 🔥 badge shows on its
  // own cards.
  const { streak: activeStreak } = usePostingStreak(petProfile?.id);
  // Friends' dogs on this page (never a household dog): one request for all of them; the server returns only
  // friends with a live streak of 7+.
  const friendIds = useMemo(() => friendDogIds(posts, householdPetIds), [posts, householdPetIds]);
  const { streaks: friendStreaks, refetch: refetchFriendStreaks } = useFriendStreaks(friendIds);
  // (AUDIT A-15) Memoize so the map identity is stable across renders — a fresh
  // object each render would change FeedPostRow's prop and re-render every card.
  // The active dog's own entry wins.
  const streakByPetId = useMemo(
    () => ({ ...friendStreaks, ...(petProfile?.id ? { [petProfile.id]: activeStreak } : {}) }),
    [friendStreaks, petProfile?.id, activeStreak],
  );

  // Phase 2 ticket 2.13 — public provider/adoption suggestion cards, interleaved into the
  // UNLOCKED feed at a capped cadence. Independent query from the posts feed (never disturbs the
  // BeReal lock or the Following/Suggested ordering).
  const { data: suggestions } = useFeedSuggestions();

  // Modal states — each isolated from the other
  const [composerVisible, setComposerVisible] = useState(false);
  // "photo" | "video" when the button that opened the composer already said which: it opens that camera directly.
  const [composerStartWith, setComposerStartWith] = useState(null);
  // A caregiver on a shared dog cannot post its moments (owner + family can): every "post" entry explains that instead of opening the composer
  // — unless they also own a dog: the Feed then posts for THAT dog (useFeedData → postingPet), which also opens the Feed.
  const canPostMoment = canPostMomentFromFeed ?? canDoOnPetOrUnknown(petProfile, "postMoment");
  // …so the locked Feed and the daily prompt tell them what opens it instead of asking them to post.
  const waitingFor = canPostMoment ? null : petName;
  const openComposer = useCallback((kind) => {
    if (!canPostMoment) {
      Alert.alert(t("sharedDog.cannotPostTitle"), t("sharedDog.cannotPostBody", { name: petName }));
      return;
    }
    // Buttons pass a press event, not a kind: only an explicit "photo" / "video" skips the question.
    setComposerStartWith(kind === "photo" || kind === "video" ? kind : null);
    setComposerVisible(true);
  }, [canPostMoment, petName, t]);
  // Other screens (e.g. the weekly-digest "post a daily moment" prompt) ask the Feed to open the
  // composer by navigating here with a fresh `compose` param.
  // Handle each `compose` value ONCE: the param stays on the route after the composer closes, and openComposer
  // changes identity whenever the pet / permission / language loads or changes, which used to reopen the
  // composer (or re-show the caregiver alert) the user had already dismissed.
  const { compose } = useLocalSearchParams();
  const handledComposeRef = useRef(null);
  useEffect(() => {
    if (!compose || handledComposeRef.current === compose) return;
    handledComposeRef.current = compose;
    openComposer();
  }, [compose, openComposer]);
  const [barkPost, setBarkPost] = useState(null);
  const [detailPost, setDetailPost] = useState(null);

  // Single source of truth for the open post (feed polish #2): read the LIVE copy
  // from the feed query by id so the detail modal's paw fill AND count always
  // reflect the shared cache — never a frozen snapshot that drifts out of sync
  // (e.g. a filled paw over a stale "0"). Falls back to the captured post when it
  // isn't in the current page (e.g. viewing today's own post before it lands).
  const detailPostLive = detailPost
    ? posts.find((p) => p.id === detailPost.id) || detailPost
    : null;
  // Edit / delete follow the server's rules (utils/postPermissions): the AUTHOR edits and deletes — so a member can
  // remove their own moment on a dog shared with them — and the dog's owner may also delete any daily moment of it.
  // When the author is not known, the post's pet being the viewer's own (ANY of their pets, string-compared) decides.
  const { data: myProfileId } = useMyProfileId({ enabled: !!detailPostLive });
  const detailRights = {
    myProfileId,
    ownsPet:
      !!detailPostLive && !!ownedPetIds && ownedPetIds.has(String(detailPostLive.pet_id)),
  };
  const ownsDetailPost = canManageMoment(detailPostLive, detailRights);
  const canDeleteDetail = canDeleteMoment(detailPostLive, detailRights);
  // Toggle the open post's paw through the SAME mutation the feed card uses, so
  // pawing/un-pawing in the modal updates the shared query and the feed card's
  // fill + count move together.
  const detailPawToggle = useTogglePaw(detailPost?.id);
  const toggleDetailPaw = useCallback(() => {
    if (!detailPostLive) return;
    detailPawToggle.mutate({ isPawed: !!detailPostLive.user_has_pawed });
  }, [detailPawToggle, detailPostLive]);

  // ── Navigate to pet profile ──
  const openProfile = useCallback(
    (post) => {
      router.push({
        pathname: "/pet-profile",
        params: {
          // Real identity of the tapped dog — the source of truth for the
          // separate Dog Social Profile data-fetch ticket.
          petId: String(post.pet_id ?? ""),
          petHandle: post.pet_handle || "",
          dogName: post.pet_name || post.dogName,
          ownerName: post.username || post.ownerName,
          avatar: post.pet_avatar || post.avatar || "",
          breed: post.breed || "",
          age: post.age || "",
          bio: post.bio || "",
          location: post.location || "",
          totalPosts: String(post.totalPosts || 0),
          totalPaws: String(post.totalPaws || 0),
          totalBarks: String(post.totalBarks || 0),
          friends: String(post.friends || 0),
        },
      });
    },
    [router],
  );

  // ── Open a provider's public profile (2.13 suggestion card tap) ──
  const openProvider = useCallback(
    (provider) => {
      if (!provider?.slug) return;
      router.push({
        pathname: "/service/provider",
        params: { slug: String(provider.slug) },
      });
    },
    [router],
  );

  // ── Open a SPECIFIC adoption listing (2.30 deep-link) — the "Adopt me" card opens
  //    that exact dog's detail, not the generic hub. Routes into the root-level service/
  //    stack (2.19), so the More tab is never buried. Falls back to the hub if the card
  //    lacks ids. ──
  const openAdoption = useCallback(
    (item) => {
      if (item?.id != null && item?.provider_id != null) {
        router.push({
          pathname: "/service/adoption",
          params: {
            listingId: String(item.id),
            providerId: String(item.provider_id),
          },
        });
      } else {
        router.push("/service/adoption");
      }
    },
    [router],
  );

  // ── Open a followed BUSINESS's post (business daily moment) ──
  //    Stash the rich post (incl. the business identity) in memory + open the existing
  //    provider-post detail with clean, URL-safe params (ticket 2.88's handoff pattern), so
  //    the detail renders instantly and paws + comments work there.
  const openBusinessPost = useCallback(
    (post) => {
      const providerId = post?.provider_id;
      if (providerId == null || post?.id == null) return;
      const provider = post.provider ?? {};
      stashProviderPost(String(providerId), String(post.id), {
        ...post,
        business: {
          name: provider.name ?? post.provider_name ?? "",
          slug: provider.slug ?? post.provider_slug ?? "",
          logo_url: provider.logo_url ?? post.provider_logo_url ?? null,
        },
      });
      router.push({
        pathname: "/service/provider-post",
        params: { providerId: String(providerId), postId: String(post.id) },
      });
    },
    [router],
  );

  // ── View today's post ──
  // Open the real post. Prefer the copy already in the feed (own posts now appear
  // there, ticket 2.36); fall back to the today's-daily object from the API so it
  // opens even before the feed refetch lands.
  const handleViewTodayPost = useCallback(() => {
    if (!todayPostId) return;
    const post =
      posts.find((p) => p.id === todayPostId) || todayDailyUpdatePost || null;
    if (post) {
      setDetailPost(post);
    }
  }, [todayPostId, posts, todayDailyUpdatePost]);

  // ── Edit own post caption (ticket 2.65) ──
  const updateCaption = useUpdatePostCaption();

  // ── Delete own post (confirm first) ──
  const handleConfirmDelete = useCallback(
    (post) => {
      if (!post?.id) return;
      Alert.alert(
        t("feed.deletePostTitle"),
        t("feed.deletePostBody"),
        [
          { text: t("common.cancel"), style: "cancel" },
          {
            text: t("common.delete"),
            style: "destructive",
            onPress: async () => {
              setDetailPost(null);
              await handleDeletePost(post.id);
            },
          },
        ],
      );
    },
    [handleDeletePost, t],
  );

  const handleBarkAddedWithUpdate = useCallback(
    (postId, newCount) => {
      handleBarkAdded(postId, newCount);
      // Also update detailPost if open
      setDetailPost((prev) =>
        prev && prev.id === postId ? { ...prev, bark_count: newCount } : prev,
      );
    },
    [handleBarkAdded],
  );

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <FeedHeader />

      {loadingPosts ? (
        <View
          style={{ flex: 1, justifyContent: "center", alignItems: "center" }}
        >
          <ActivityIndicator size="large" color={COLORS.coral} />
          <Text style={[TYPE.callout, { color: COLORS.mutedBrown, marginTop: SPACING.md, fontWeight: "600" }]}>
            {t("feed.loadingPosts")}
          </Text>
        </View>
      ) : postsError && posts.length === 0 ? (
        // The feed FAILED to load (not just empty) and we have nothing cached —
        // show a real error + Retry so an outage never reads as "no posts yet".
        <View
          style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: SPACING.huge }}
        >
          <PawMark size={40} color={COLORS.warmBrown} />
          <Text
            style={[
              TYPE.headline,
              { color: COLORS.warmBrown, fontWeight: "800", marginTop: SPACING.md, textAlign: "center" },
            ]}
          >
            {t("common.somethingWrong")}
          </Text>
          <PressableScale
            onPress={() => refetchPosts()}
            accessibilityRole="button"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: SPACING.sm,
              marginTop: SPACING.lg,
              paddingHorizontal: SPACING.xl,
              paddingVertical: SPACING.md,
              borderRadius: RADIUS.control,
              backgroundColor: COLORS.coral,
            }}
          >
            <RotateCcw size={16} color="#FFF" />
            <Text style={[TYPE.subhead, { color: "#FFF", fontWeight: "800" }]}>
              {t("common.retry")}
            </Text>
          </PressableScale>
        </View>
      ) : (
        // Relative container so the locked floating card can be an absolute
        // SIBLING of the ScrollView — pinned over the blurred feed while it
        // scrolls behind, rather than scrolling away inside the content.
        <View style={{ flex: 1 }}>
          <RefreshableScrollView
            testID="feed-scroll"
            // The feed scrolls whether locked or unlocked (feed polish #4): while
            // locked it's a blurred, FOMO-driving tease you can scroll through to
            // see WHO posted; pull-to-refresh + full content return once unlocked.
            scrollEnabled
            refetch={[refetchPosts, refetchTodayDailyUpdate, refetchFriendStreaks]}
            showsVerticalScrollIndicator={false}
            // Liquid Glass: content scrolls BEHIND the translucent iOS 26 tab bar
            // (the scroll-edge effect). `automatic` lets the native tab controller
            // inset the last row so it clears the bar — replacing the old
            // hard-coded paddingBottom hack. iOS-only prop; ignored on Android,
            // where the in-flow pill already reserves its footprint.
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ paddingBottom: SPACING.xxl }}
          >
            {/* ── Getting-started activation card (ticket 2.98) + Daily Prompt Card ──
                The activation card retires itself at 100%, so most of the time this
                is just the prompt — the primary "post today" CTA at the top of the
                feed (per active pet). The locked feed below adds its own per-card
                FOMO nudges (feed polish #4). */}
            <View>
              <GettingStartedCard onSharePost={openComposer} />
              <DailyPromptCard
                petName={petName}
                petSpecies={petSpecies}
                hasPostedToday={hasPostedToday}
                todayPostId={todayPostId}
                dailyAllowance={dailyAllowance}
                onPostPress={openComposer}
                onViewTodayPost={handleViewTodayPost}
                waitingFor={waitingFor}
              />
            </View>

            {/* ── Milestone events (E3): a followed pet's birthday / gotcha day ── */}
            {feedUnlocked && <FollowedMilestones viewerPetId={petProfile?.id} />}

            {/* ── Feed: locked or unlocked ──
                Lock is per-OWNER: unlocked once any of the user's dogs posted
                today. The DailyPromptCard above stays per-active-pet. While
                locked this renders the blurred, scrollable background; the
                floating lock card is pinned over it (below). */}
            {lockResolving ? (
              // Lock state still unknown: neutral skeleton (no post data), never the locked CTA cards or the
              // full feed. Replaced in place as soon as the lock query answers.
              <FeedSkeleton />
            ) : !feedUnlocked ? (
              <LockedFeedOverlay
                posts={posts}
                petName={petName}
                onPostPress={openComposer}
                onOpenProfile={openProfile}
                onOpenBusinessPost={openBusinessPost}
                waitingFor={waitingFor}
                householdPetIds={householdPetIds}
                likedPosts={likedPosts}
                onToggleLike={handleToggleLike}
                onOpenBarks={setBarkPost}
                onOpenDetail={setDetailPost}
                streakByPetId={friendStreaks}
              />
            ) : (
              <UnlockedFeed
                posts={posts}
                likedPosts={likedPosts}
                onToggleLike={handleToggleLike}
                onOpenBarks={setBarkPost}
                onOpenDetail={setDetailPost}
                onOpenProfile={openProfile}
                suggestions={suggestions}
                onOpenProvider={openProvider}
                onOpenAdoption={openAdoption}
                onOpenBusinessPost={openBusinessPost}
                streakByPetId={streakByPetId}
              />
            )}
          </RefreshableScrollView>
        </View>
      )}

      {/* ── POST COMPOSER MODAL ── */}
      <PostComposerModal
        visible={composerVisible}
        petName={petName}
        petSpecies={petSpecies}
        petId={postingPet?.id ?? petProfile?.id}
        startWith={composerStartWith}
        onClose={() => setComposerVisible(false)}
        onPost={handlePost}
      />

      {/* ── BARK MODAL ── */}
      <BarkModal
        visible={!!barkPost}
        post={barkPost}
        onClose={() => setBarkPost(null)}
        onBarkAdded={handleBarkAddedWithUpdate}
      />

      {/* ── POST DETAIL MODAL ── */}
      <PostDetailModal
        visible={!!detailPost}
        post={detailPostLive}
        streak={friendStreaks[detailPostLive?.pet_id] || 0}
        // Fill + count both read from the same live post (feed polish #2).
        liked={!!detailPostLive?.user_has_pawed}
        // The viewer can delete/edit any post they own (any of their pets).
        canDelete={canDeleteDetail}
        canEdit={ownsDetailPost}
        isOwnPost={ownsDetailPost}
        onSaveCaption={(caption) =>
          updateCaption.mutateAsync({ postId: detailPost.id, caption })
        }
        onDelete={() => detailPostLive && handleConfirmDelete(detailPostLive)}
        onClose={() => setDetailPost(null)}
        onToggleLike={toggleDetailPaw}
        onOpenBarks={() => {
          // The live copy, so a caption just edited here shows in Barks too (QA night N-03).
          setBarkPost(detailPostLive);
          setDetailPost(null);
        }}
        onOpenProfile={() => {
          if (detailPost) {
            openProfile(detailPost);
            setDetailPost(null);
          }
        }}
      />

      {/* Upload indicator */}
      {uploading && (
        <View
          style={{
            position: "absolute",
            bottom: bottomClearance + 16,
            left: 0,
            right: 0,
            alignItems: "center",
          }}
        >
          <View
            style={{
              backgroundColor: COLORS.warmBrown,
              paddingVertical: SPACING.md,
              paddingHorizontal: SPACING.xxl,
              borderRadius: RADIUS.chip,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACING.md,
              ...ELEVATION.lg,
              shadowColor: COLORS.warmBrown,
            }}
          >
            <ActivityIndicator size="small" color="#FFF" />
            <Text style={[TYPE.callout, { color: "#FFF", fontWeight: "700" }]}>
              {t(uploadingVideo ? "feed.uploadingVideo" : "feed.uploadingPhoto")}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}
