import React, { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { View, Text, TouchableOpacity, Alert } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { ownerDisplayName } from "@/utils/ownerDisplayName";
import { useRouter, useLocalSearchParams } from "expo-router";
import { ChevronLeft, PawPrint, Grid3X3, MessageCircle, Share2, Camera, Lock } from "lucide-react-native";
import { PetAvatar } from "@/components/Pets/PetAvatar";
import { OwnerMenu } from "@/components/More/OwnerMenu";
import { SharedPetBadge } from "@/components/Pets/SharedPetBadge";
import SmartEntryButton from "@/components/SmartEntry/SmartEntryButton";
import { canDoOnPetOrUnknown } from "@/utils/petPermissions";
import { canManageMoment, canDeleteMoment } from "@/utils/postPermissions";
import { alertFollowFailure } from "@/utils/followError";
import { goBackOr } from "@/utils/navigationBack";
import { useMyProfileId } from "@/hooks/useUserProfile";
import { useMomentAuthors } from "@/hooks/useMomentAuthors";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import { BarkModal } from "@/components/Feed/BarkModal";
import { PostDetailModal } from "@/components/Feed/PostDetailModal";
import { PostComposerModal } from "@/components/Feed/PostComposerModal";
import { ModerationMenu } from "@/components/moderation/ModerationMenu";
import { SocialStatRow } from "@/components/social/SocialStatRow";
import { MomentsGrid } from "@/components/social/MomentsGrid";
import { useCurrentPet, usePetProfile } from "@/hooks/usePetProfile";
import { CareRing } from "@/components/Health/CareRing";
import { StreakBadge, StreakChip } from "@/components/Health/StreakChip";
import ActiveCycleChip from "@/components/Health/ReproductiveCycle/ActiveCycleChip";
import { useFriendStreaks } from "@/hooks/useFriendStreaks";
import { friendDogIds, householdPetIdSet } from "@/utils/feed/householdPosts";
import { MilestoneCountdownBanner } from "@/components/Feed/MilestoneCountdownBanner";
import { ShareCardDeck } from "@/components/Feed/ShareCardDeck";
import { useCareRing } from "@/hooks/useCareRing";
import { useFeedData } from "@/hooks/useFeedData";
import { useTogglePaw, useUpdatePostCaption, useDeletePost } from "@/hooks/useFeedPosts";
import {
  usePetSocialProfile,
  useToggleFollow,
} from "@/hooks/usePetSocialProfile";
import { formatPetAge, getDisplayAgeParts } from "@/utils/petAge";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  ELEVATION,
} from "@/constants/theme";
import { Card, PressableScale, PawMark, ImageLightbox } from "@/components/ui";
import { breedLabel } from "@/data/dogBreeds";
import { speciesName, speciesT } from "@/utils/speciesCopy";

export default function PetProfileScreen({ embedded = false }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams();

  // The real pet whose profile this is, plus the viewer's active pet (drives
  // isFollowing and gates the follow button).
  const { data: currentPet } = useCurrentPet();
  const viewerPetId = currentPet?.id;
  // In the Profile TAB (embedded, ticket 2.60) there's no route param — show the
  // viewer's own active pet. As a pushed route, use the param pet.
  const petId = params.petId || (embedded ? String(currentPet?.id ?? "") : "");
  const updateCaption = useUpdatePostCaption();
  const deletePost = useDeletePost();

  // Every post on this screen belongs to the profile's pet (petId). Whether it is the viewer's OWN dog (any of their
  // pets, not just the active one, String-compared) drives the screen; who may edit/delete a post follows the server's
  // author rule (utils/postPermissions, below).
  const { data: allPets } = usePetProfile();
  const ownsProfilePet = useMemo(
    () => new Set((allPets ?? []).filter((p) => !p.is_shared).map((p) => String(p.id))).has(String(petId)),
    [allPets, petId],
  );

  const { data: profile, isLoading, isError, refetch } = usePetSocialProfile(
    petId,
    viewerPetId,
  );
  const toggleFollow = useToggleFollow(petId);

  // The daily-post unlock — the SAME source the Feed uses (useFeedData's owner-level
  // `feedUnlocked` + its handlePost), not a second copy of the logic. Another owner's
  // Daily moments stay hidden until the viewer has posted their own today; the server
  // withholds them too (GET /api/pets/[id]/profile → momentsLocked, posts: []), so this
  // screen only RENDERS the lock the API reports. The viewer's own pets are never gated.
  const { feedUnlocked, handlePost, petName: viewerPetName, canPostMoment: viewerCanPostMoment } = useFeedData();
  const [composerVisible, setComposerVisible] = useState(false);
  const [viewerUri, setViewerUri] = useState(null);

  // Identity params are instant placeholders only while the fetch is in flight;
  // once data arrives we render entirely from the server. No fake defaults.
  const pet = profile?.pet;
  const owner = profile?.owner;
  const stats = profile?.stats;
  // Private account (0192) the viewer may not see: the server sent only the name, handle and photo. No details, counts
  // or moments, and the route params (which can carry a breed or age from a card) are not used as placeholders either.
  const privateLocked = profile?.privateLocked === true;
  const followRequested = !!profile?.followRequested;

  const name = pet?.name || params.dogName || "";
  const handle = pet?.handle || params.petHandle || "";
  const avatarUrl = pet?.avatar_url || params.avatar || "";
  const ownerName = pet
    ? owner?.full_name || ""
    : params.ownerName || "";
  const breed = privateLocked ? "" : pet?.breed ?? params.breed ?? "";
  const description = privateLocked ? "" : pet?.description ?? "";
  // The kind of pet ("Cat" / "Gato"), so a cat's profile never reads as a dog's. Only once the profile has loaded:
  // the route params carry no species, and guessing "dog" would be wrong for every other pet.
  const species = pet?.species ?? null;
  const ageParts = pet ? getDisplayAgeParts(pet) : null;

  const posts = profile?.posts || [];
  const isFollowing = !!profile?.isFollowing;
  // A friend's dog: its streak shows when the server says it is a live one of 7+ (never asked for a household dog).
  // The resolved numeric id, since the route can be opened by handle.
  const profilePetId = pet?.id;
  const friendIds = useMemo(
    () => (allPets ? friendDogIds([{ pet_id: profilePetId }], householdPetIdSet(allPets)) : []),
    [allPets, profilePetId],
  );
  const { streaks: friendStreaks, refetch: refetchFriendStreaks } = useFriendStreaks(friendIds);
  const friendStreak = friendStreaks[profilePetId] || 0;

  // Locked = the server withheld the moments (not own pet, viewer hasn't posted today).
  // If the viewer has JUST posted (feedUnlocked) but the cached profile still says
  // locked, we're waiting for the post-create invalidation to refetch: show the grid's
  // loading state instead of flashing "locked" or a false "no posts yet", then refetch.
  const serverLocked = profile?.momentsLocked === true && !ownsProfilePet;
  const awaitingUnlock = serverLocked && feedUnlocked;
  const momentsLocked = serverLocked && !feedUnlocked;
  useEffect(() => {
    if (awaitingUnlock) refetch();
  }, [awaitingUnlock, refetch]);

  // You can't follow your own pet (the server rejects it too), and there's
  // nothing to follow with when you have no active pet.
  const canFollow = !!viewerPetId && String(viewerPetId) !== String(petId);
  // "Following ✓" and "Requested" share the quiet style; "Follow +" is the coral call to action.
  const followQuiet = isFollowing || followRequested;
  // The Care Ring on the header is the OWNER's own private ring — only for their own pet.
  const isOwnPet = !!petId && String(viewerPetId) === String(petId);
  const { data: careRing } = useCareRing(isOwnPet ? Number(petId) : null);

  // Message the OWNER (ticket 2.27) — same gate; needs the owner's user id. Starts
  // (or reuses) a 1:1 DM thread, then opens the conversation.
  const { t } = useTranslation();
  const breedText = breed === "Mixed Breed" ? t("petProfile.mixedBreed") : breedLabel(t, breed);
  const speciesText = species ? speciesName(t, species) : "";
  const canMessage = canFollow && !!owner?.id;
  const handleMessage = useCallback(() => {
    if (!owner?.id) return;
    // Push immediately: /chat gets-or-creates the 1:1 thread itself and shows a spinner (perf audit 2026-10-23, F8.2),
    // instead of this tap doing nothing visible for the length of a round trip.
    router.push({
      pathname: "/chat",
      params: {
        otherUserId: String(owner.id),
        otherName: ownerDisplayName(owner.full_name, t),
        otherAvatar: owner.avatar_url || "",
        otherPetId: pet?.id != null ? String(pet.id) : "",
      },
    });
  }, [owner, pet?.id, router, t]);

  // ── Post detail / bark modals (mirror the feed) ──
  const [detailPost, setDetailPost] = useState(null);
  const [barkPost, setBarkPost] = useState(null);
  const [likedPosts, setLikedPosts] = useState({});
  const [shareDeckVisible, setShareDeckVisible] = useState(false);
  // No parts means the age is unknown. If the pet has loaded, that's a real
  // "no age" answer — render nothing, never a stale navigation param (which
  // could otherwise surface a wrong/garbage age). Only while the pet is still
  // loading do we fall back to the param passed from the card as a placeholder.
  const ageText = privateLocked ? "" : formatPetAge(ageParts, t) ?? (pet ? "" : params.age || "");
  const togglePaw = useTogglePaw(detailPost?.id);
  // Edit / delete of the open post: the author rule. The profile payload does not carry authors, so for a dog of the
  // viewer's (own or shared) they are read from the dog's feed while a post is open.
  const { data: myProfileId } = useMyProfileId({ enabled: !!detailPost });
  const isMyDog = (allPets ?? []).some((p) => String(p.id) === String(petId));
  const { data: momentAuthors } = useMomentAuthors(petId, { enabled: !!detailPost && isMyDog });
  const detailWithAuthor = detailPost && {
    ...detailPost,
    user_id: detailPost.user_id ?? momentAuthors?.get(detailPost.id),
  };
  const detailRights = { myProfileId, ownsPet: ownsProfilePet };
  const canManageDetail = canManageMoment(detailWithAuthor, detailRights);
  const canDeleteDetail = canDeleteMoment(detailWithAuthor, detailRights);

  // Compose the post object the modal expects from a grid item + this pet's
  // fetched identity.
  const composeMoment = useCallback(
    (post) => ({
      ...post,
      pet_name: pet?.name,
      pet_handle: pet?.handle,
      pet_avatar: pet?.avatar_url,
      // Display name only — never the username (privacy, QA 2026-10-16 bug 04).
      username: owner?.full_name || null,
    }),
    [pet, owner],
  );
  const openMoment = useCallback((post) => setDetailPost(composeMoment(post)), [composeMoment]);

  // Opened from a notification about one post (?postId=, from a paw / the welcome paw; ?openBarks=1 for a bark): open
  // that post (or its barks) as soon as it is known. An older post beyond the grid page is read on its own; a post that
  // is gone says so once and leaves the profile on screen. Behind a private-account or daily-moments lock the lock
  // itself is the answer (nothing to open yet).
  const focusPostId = (Array.isArray(params.postId) ? params.postId[0] : params.postId) || null;
  const focusOpensBarks = (Array.isArray(params.openBarks) ? params.openBarks[0] : params.openBarks) === "1";
  const postInGrid = focusPostId ? posts.find((p) => String(p.id) === String(focusPostId)) ?? null : null;
  const focusBlocked = privateLocked || serverLocked;
  const needsFocusRead = !!focusPostId && !!profile && !focusBlocked && !postInGrid;
  // A plain one-off read (not a query hook): it runs at most once per notification tap.
  const [focusRead, setFocusRead] = useState({ isSuccess: false, isError: false, data: null });
  useEffect(() => {
    if (!needsFocusRead) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const qs = new URLSearchParams({ postId: String(focusPostId), limit: "1" });
        if (viewerPetId) qs.set("viewerPetId", String(viewerPetId));
        const response = await fetch(`/api/pets/${petId}/profile?${qs.toString()}`);
        if (!response.ok) throw new Error("Failed to fetch post");
        const body = await response.json();
        if (!cancelled) setFocusRead({ isSuccess: true, isError: false, data: body?.focusPost ?? null });
      } catch {
        if (!cancelled) setFocusRead({ isSuccess: false, isError: true, data: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [needsFocusRead, focusPostId, petId, viewerPetId]);
  const handledFocusPostRef = useRef(null);
  useEffect(() => {
    if (!focusPostId || handledFocusPostRef.current === focusPostId || !profile || awaitingUnlock) return;
    if (focusBlocked) {
      handledFocusPostRef.current = focusPostId;
      return;
    }
    const target = postInGrid ?? (focusRead.isSuccess ? focusRead.data : null);
    if (!target && needsFocusRead && !focusRead.isSuccess && !focusRead.isError) return; // still reading it
    handledFocusPostRef.current = focusPostId;
    if (!target) {
      // A failed read (offline) is not "deleted": the profile stays, and the grid shows what loaded.
      if (focusRead.isError) return;
      Alert.alert(t("petProfile.postGoneTitle"), t("petProfile.postGoneBody"));
      return;
    }
    if (focusOpensBarks) setBarkPost(composeMoment(target));
    else openMoment(target);
  }, [
    focusPostId,
    profile,
    awaitingUnlock,
    focusBlocked,
    postInGrid,
    needsFocusRead,
    focusRead.isSuccess,
    focusRead.isError,
    focusRead.data,
    focusOpensBarks,
    composeMoment,
    openMoment,
    t,
  ]);

  // Has the viewer pawed this moment? This screen's own taps win over the server's flag (B-09 fixed:
  // GET /api/pets/[id]/profile now returns user_has_pawed) until this screen's own tap settles.
  const isPawedHere = useCallback(
    (post) => (post ? likedPosts[post.id] ?? post.user_has_pawed === true : false),
    [likedPosts],
  );

  const handleToggleLike = useCallback(() => {
    // One paw request at a time: a fast double tap sent the same POST twice and counted +2.
    if (!detailPost || togglePaw.isPending) return;
    const postId = detailPost.id;
    const isPawed = isPawedHere(detailPost);
    const bump = (pawed) => (prev) =>
      prev && prev.id === postId
        ? {
            ...prev,
            paw_count: pawed
              ? Math.max(0, (prev.paw_count ?? 0) - 1)
              : (prev.paw_count ?? 0) + 1,
          }
        : prev;
    setLikedPosts((m) => ({ ...m, [postId]: !isPawed }));
    setDetailPost(bump(isPawed));
    togglePaw.mutate(
      { isPawed },
      {
        // A failed paw used to leave the filled paw and the +1 on screen: put both back and say so.
        onError: () => {
          setLikedPosts((m) => ({ ...m, [postId]: isPawed }));
          setDetailPost(bump(!isPawed));
          Alert.alert(t("feed.errorSaveTitle"), t("feed.errorSaveBody"));
        },
        // Refresh the grid, then resync the OPEN post's count/flag with the server's real values —
        // this screen's own optimistic bump is only a placeholder until the real count lands (a
        // post already pawed elsewhere no-ops server-side and must not stay bumped here).
        onSuccess: async () => {
          const result = await refetch();
          const fresh = result?.data?.posts?.find((p) => p.id === postId);
          if (!fresh) return;
          setDetailPost((prev) =>
            prev && prev.id === postId
              ? { ...prev, paw_count: fresh.paw_count, user_has_pawed: fresh.user_has_pawed }
              : prev,
          );
          setLikedPosts((m) => ({ ...m, [postId]: fresh.user_has_pawed === true }));
        },
      },
    );
  }, [detailPost, isPawedHere, togglePaw, refetch, t]);

  const handleToggleFollow = useCallback(() => {
    // A second tap while the first request is in flight read the not-yet-flipped state and sent it again.
    if (!canFollow || toggleFollow.isPending) return;
    toggleFollow.mutate(
      { isFollowing, requested: followRequested, viewerPetId },
      { onError: (error) => alertFollowFailure(t, error, currentPet?.name) },
    );
  }, [canFollow, isFollowing, followRequested, viewerPetId, toggleFollow, t, currentPet?.name]);

  // Delete one of your own posts from the profile grid (confirm first). On success
  // refetch the grid so the tile disappears; useDeletePost also invalidates the
  // feed + petProfile caches so it's gone everywhere.
  const handleDeletePost = useCallback(() => {
    const target = detailPost;
    if (!target?.id) return;
    Alert.alert(
      t("feed.deletePostTitle"),
      t("feed.deletePostBodyShort"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.delete"),
          style: "destructive",
          onPress: async () => {
            setDetailPost(null);
            try {
              await deletePost.mutateAsync(target.id);
              await refetch();
            } catch (e) {
              Alert.alert(t("common.error"), t("feed.deletePostFailed"));
            }
          },
        },
      ],
    );
  }, [detailPost, deletePost, refetch, t]);

  // Tapping Followers / Following opens the searchable list (ticket 2.61).
  // Resolve the pet robustly (ticket 2.67): the route param, else — in the
  // embedded Profile tab — the viewer's active pet. Never navigate with an empty
  // petId (that dead-taps and lands the list on no pet). The `follows` route is
  // a ROOT-stack screen, so an ABSOLUTE href string targets it reliably from
  // inside the (tabs) group (no relative-resolution surprise on device).
  const resolvedFollowsPetId = petId || (viewerPetId ? String(viewerPetId) : "");
  const openFollows = useCallback(
    (rel) => {
      if (!resolvedFollowsPetId) return; // currentPet still loading — graceful no-op
      router.navigate(
        `/follows?petId=${encodeURIComponent(resolvedFollowsPetId)}` +
          `&rel=${rel}&petName=${encodeURIComponent(name || "")}`,
      );
    },
    [resolvedFollowsPetId, name, router],
  );

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      {/* Header */}
      <View
        style={{
          paddingTop: insets.top,
          paddingHorizontal: SPACING.lg,
          paddingBottom: SPACING.md,
          backgroundColor: MATERIALS.surface,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottomWidth: 1,
          borderBottomColor: MATERIALS.hairline,
        }}
      >
        {embedded ? (
          // Profile TAB (2.60): no back — the burger holds the former More menu
          // + the My Dogs switcher, so nothing owner-level is orphaned.
          <View style={{ width: 70 }} />
        ) : (
          <PressableScale
            onPress={() => goBackOr(router, "/(tabs)")}
            accessibilityRole="button"
            accessibilityLabel={t("common.back")}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: SPACING.xs,
              padding: SPACING.xs + 2,
            }}
          >
            <ChevronLeft size={22} color={COLORS.coral} />
            <Text style={[TYPE.headline, { flexShrink: 1, color: COLORS.coral }]}>
              {t("common.back")}
            </Text>
          </PressableScale>
        )}
        <Text style={[TYPE.headline, { flexShrink: 1, color: COLORS.warmBrown, fontWeight: "800" }]}>
          {embedded ? t("tabs.profile") : t("petProfile.petProfile")}
        </Text>
        {embedded ? (
          <OwnerMenu />
        ) : (
          // Report this pet profile / block its owner (T4). Hidden on your own pet.
          <View style={{ width: 70, alignItems: "flex-end" }}>
            <ModerationMenu
              targetType="pet_profile"
              targetId={petId ? Number(petId) : null}
              authorUserId={owner?.id}
              isOwn={!canFollow}
              onBlocked={() => goBackOr(router, "/(tabs)")}
            />
          </View>
        )}
      </View>

      <RefreshableScrollView
        refetch={[refetch, refetchFriendStreaks]}
        showsVerticalScrollIndicator={false}
        // Liquid Glass: as the Profile tab root, content scrolls behind the
        // translucent iOS 26 tab bar; `automatic` lets the native tab controller
        // inset the last row (and the home indicator) so we no longer hand-add
        // insets.bottom. iOS-only; ignored on Android (in-flow pill reserves its
        // own footprint).
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: SPACING.xxl }}
      >
        {/* Fetch failure (AUDIT_2026-09 A-09): without this the header showed the params
            placeholders over an empty grid and read as "this pet has nothing". */}
        {isError && !profile ? (
          <View
            testID="pet-profile-error"
            style={{
              margin: SPACING.lg,
              padding: SPACING.lg,
              borderRadius: 16,
              backgroundColor: COLORS.sand,
              alignItems: "center",
              gap: SPACING.sm,
            }}
          >
            <Text style={[TYPE.callout, { color: COLORS.warmBrown, textAlign: "center" }]}>
              {t("petProfile.loadError")}
            </Text>
            <PressableScale
              onPress={() => refetch()}
              accessibilityRole="button"
              style={{
                backgroundColor: COLORS.coral,
                paddingHorizontal: SPACING.xl,
                paddingVertical: SPACING.sm,
                borderRadius: 24,
              }}
            >
              <Text style={[TYPE.callout, { color: COLORS.cream, fontWeight: "700" }]}>
                {t("common.retry")}
              </Text>
            </PressableScale>
          </View>
        ) : null}
        {/* ── Hero section ── */}
        <View
          style={{
            alignItems: "center",
            paddingTop: SPACING.xxxl,
            paddingBottom: SPACING.xxl,
            paddingHorizontal: SPACING.xxl,
            backgroundColor: MATERIALS.surface,
            borderBottomWidth: 1,
            borderBottomColor: MATERIALS.hairline,
          }}
        >
          {/* Avatar — the owner's own pet gets the live Care Ring (E1); others keep the coral ring */}
          {isOwnPet ? (
            <View
              style={{
                width: 128,
                height: 128,
                alignItems: "center",
                justifyContent: "center",
                marginBottom: SPACING.md + 2,
              }}
            >
              <View style={{ position: "absolute" }}>
                <CareRing
                  state={careRing}
                  size={128}
                  strokeWidth={7}
                  showCenter={false}
                  onPressSegment={(seg) =>
                    router.push(seg === "moment" ? "/(tabs)" : "/(tabs)/health")
                  }
                />
              </View>
              <TouchableOpacity
                activeOpacity={avatarUrl ? 0.8 : 1}
                disabled={!avatarUrl}
                onPress={() => setViewerUri(avatarUrl)}
                accessibilityLabel={t("common.viewPhoto")}
                accessibilityRole="button"
              >
                <PetAvatar uri={avatarUrl || undefined} size={104} />
              </TouchableOpacity>
            </View>
          ) : (
            <View
              style={{
                borderWidth: 3.5,
                borderColor: COLORS.coral,
                borderRadius: 62,
                padding: 3,
                marginBottom: SPACING.md + 2,
                shadowColor: COLORS.coral,
                shadowOffset: { width: 0, height: 4 },
                shadowOpacity: 0.2,
                shadowRadius: 12,
              }}
            >
              <TouchableOpacity
                activeOpacity={avatarUrl ? 0.8 : 1}
                disabled={!avatarUrl}
                onPress={() => setViewerUri(avatarUrl)}
                accessibilityLabel={t("common.viewPhoto")}
                accessibilityRole="button"
              >
                <PetAvatar uri={avatarUrl || undefined} size={110} />
              </TouchableOpacity>
            </View>
          )}

          {/* Name */}
          {!!name && (
            <Text style={[TYPE.title, { color: COLORS.warmBrown }]}>
              {name}
            </Text>
          )}

          {/* Role + owner for a dog shared with the viewer (own dogs show nothing). */}
          {isOwnPet ? <SharedPetBadge pet={currentPet} align="center" style={{ marginTop: 4 }} /> : null}

          {/* Handle */}
          {!!handle && (
            <Text
              style={[TYPE.callout, { color: COLORS.coral, fontWeight: "700", marginTop: 2 }]}
            >
              @{handle}
            </Text>
          )}

          {/* Ring-close streak (E2) — own pet only; renders nothing at 0 */}
          {isOwnPet && (
            <StreakChip petId={Number(petId)} style={{ marginTop: SPACING.sm }} />
          )}
          {/* A friend's current streak (7+ only) — same chip */}
          <StreakBadge
            count={friendStreak}
            style={{ marginTop: SPACING.sm }}
            accessibilityLabel={t("feedUi.shared.dayStreak", { count: friendStreak })}
          />

          {/* Milestone countdown (E3) — the 3 days before a birthday / gotcha day */}
          {isOwnPet && (
            <MilestoneCountdownBanner
              birthday={pet?.birthday}
              adoptionDate={pet?.adoption_date}
              petName={name}
              style={{ marginTop: SPACING.sm }}
            />
          )}

          {/* Quick add — own pet only, and only when the server says it is on */}
          {isOwnPet && (
            <SmartEntryButton pet={currentPet} testID="quick-add-entry-profile" style={{ marginTop: SPACING.md }} />
          )}

          {/* Share-card deck entry (E4) — own pet only */}
          {isOwnPet && (
            <TouchableOpacity
              onPress={() => setShareDeckVisible(true)}
              accessibilityRole="button"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                marginTop: SPACING.md,
                paddingVertical: 8,
                paddingHorizontal: 16,
                borderRadius: 999,
                backgroundColor: COLORS.coral,
              }}
            >
              <Share2 size={16} color="#FFF" />
              <Text style={{ flexShrink: 1, color: "#FFF", fontWeight: "800", fontSize: 13 }}>
                {t("share.openDeck")}
              </Text>
            </TouchableOpacity>
          )}

          {/* Active heat-cycle chip (phase 2) — own pet only; renders nothing when not eligible/active */}
          {isOwnPet && <ActiveCycleChip pet={pet} style={{ marginTop: SPACING.sm }} />}

          {/* Owner */}
          {!!ownerName && (
            <Text
              style={[TYPE.subhead, { color: COLORS.mutedBrown, marginTop: SPACING.xs }]}
            >
              {t("petProfile.withOwner", { name: ownerName })}
            </Text>
          )}

          {/* Follow + Message — hidden on your own pet and when you have no
              active pet (the server rejects both too). */}
          {canFollow && (
            <View
              testID="pet-profile-actions"
              style={{
                marginTop: SPACING.lg + 2,
                flexDirection: "row",
                // Wrap: "Siguiendo ✓" + "Mensaje" (~330dp) is wider than the hero on a 360dp phone; without
                // wrapping the Message button ran off the screen (worse at a larger font size).
                flexWrap: "wrap",
                justifyContent: "center",
                alignItems: "center",
                gap: SPACING.sm + 2,
              }}
            >
              <PressableScale
                onPress={handleToggleFollow}
                testID="pet-profile-follow"
                accessibilityRole="button"
                style={{
                  paddingVertical: SPACING.md + 1,
                  paddingHorizontal: SPACING.xxxl - 2,
                  borderRadius: RADIUS.control,
                  backgroundColor: followQuiet ? MATERIALS.surfaceSunken : COLORS.coral,
                  borderWidth: followQuiet ? 1.5 : 0,
                  borderColor: COLORS.peach,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACING.sm,
                  ...(followQuiet ? {} : { shadowColor: COLORS.coral, ...ELEVATION.sm }),
                }}
              >
                <PawPrint size={18} color={followQuiet ? COLORS.mutedBrown : "#FFF"} />
                <Text
                  style={[
                    TYPE.headline,
                    { fontWeight: "800", color: followQuiet ? COLORS.mutedBrown : "#FFF" },
                  ]}
                >
                  {isFollowing
                    ? `${t("storefront.follow.following")} ✓`
                    : followRequested
                      ? t("petProfile.requested")
                      : `${t("storefront.follow.follow")} +`}
                </Text>
              </PressableScale>

              {canMessage && (
                <PressableScale
                  onPress={handleMessage}
                  testID="message-owner"
                  accessibilityRole="button"
                  style={{
                    paddingVertical: SPACING.md + 1,
                    paddingHorizontal: SPACING.xxl - 2,
                    borderRadius: RADIUS.control,
                    backgroundColor: MATERIALS.surfaceSunken,
                    borderWidth: 1.5,
                    borderColor: COLORS.peach,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACING.sm,
                  }}
                >
                  <MessageCircle size={18} color={COLORS.terracotta} />
                  <Text
                    style={[TYPE.headline, { fontWeight: "800", color: COLORS.terracotta }]}
                  >
                    {t("providers.message")}
                  </Text>
                </PressableScale>
              )}
            </View>
          )}
        </View>

        {/* ── Stats strip (shared SocialStatRow — same row as the business storefront) ──
            Not for a private account the viewer may not see: the server sends no counts. */}
        {privateLocked ? null : (
        <SocialStatRow
          stats={[
            { key: "posts", value: stats?.totalPosts ?? 0, label: t("petProfile.dailyPosts") },
            {
              key: "paws",
              value: stats?.totalPaws ?? 0,
              label: speciesT(t, species, "storefront.social.paws"),
              color: COLORS.coral,
            },
            { key: "barks", value: stats?.totalBarks ?? 0, label: speciesT(t, species, "storefront.social.barks") },
            {
              key: "followers",
              value: stats?.followers ?? 0,
              label: t("storefront.social.followers"),
              // Brand brown like the other counts (it was off-brand green, R2-07).
              color: COLORS.warmBrown,
              // Nothing to show at 0 → render a plain (non-tappable) pill instead of a dead tap
              // (QA 2026-10-16 bug 06).
              onPress:
                resolvedFollowsPetId && (stats?.followers ?? 0) > 0
                  ? () => openFollows("followers")
                  : undefined,
            },
            {
              key: "following",
              value: stats?.following ?? 0,
              label: t("storefront.follow.following"),
              onPress:
                resolvedFollowsPetId && (stats?.following ?? 0) > 0
                  ? () => openFollows("following")
                  : undefined,
            },
          ]}
        />
        )}

        {/* ── Daily posts grid ── */}
        <View style={{ padding: SPACING.lg }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: SPACING.sm,
              marginBottom: SPACING.md + 2,
            }}
          >
            <Grid3X3 size={18} color={COLORS.warmBrown} />
            <Text style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800" }]}>
              {t("petProfile.dailyMoments")}
            </Text>
          </View>

          {privateLocked ? (
            <View
              testID="pet-profile-private"
              style={{
                alignItems: "center",
                paddingVertical: SPACING.xxl,
                paddingHorizontal: SPACING.xl,
                backgroundColor: MATERIALS.surface,
                borderRadius: RADIUS.card,
                borderWidth: 1,
                borderColor: COLORS.peach,
              }}
            >
              <View
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 26,
                  backgroundColor: COLORS.coral,
                  justifyContent: "center",
                  alignItems: "center",
                  marginBottom: SPACING.md,
                }}
              >
                <Lock size={24} color={COLORS.cream} />
              </View>
              <Text style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800", textAlign: "center" }]}>
                {t("petProfile.privateTitle")}
              </Text>
              <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, marginTop: SPACING.xs, textAlign: "center" }]}>
                {followRequested
                  ? t("petProfile.privateRequestedBody", { name: name || "" })
                  : t("petProfile.privateBody", { name: name || "" })}
              </Text>
            </View>
          ) : momentsLocked ? (
            <View
              testID="pet-profile-moments-locked"
              style={{
                alignItems: "center",
                paddingVertical: SPACING.xxl,
                paddingHorizontal: SPACING.xl,
                backgroundColor: MATERIALS.surface,
                borderRadius: RADIUS.card,
                borderWidth: 1,
                borderColor: COLORS.peach,
              }}
            >
              <View
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 26,
                  backgroundColor: COLORS.coral,
                  justifyContent: "center",
                  alignItems: "center",
                  marginBottom: SPACING.md,
                }}
              >
                <Lock size={24} color={COLORS.cream} />
              </View>
              <Text
                style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800", textAlign: "center" }]}
              >
                {name
                  ? t("petProfile.momentsLockedTitle", { name })
                  : t("petProfile.momentsLockedTitleGeneric")}
              </Text>
              <Text
                style={[
                  TYPE.subhead,
                  { color: COLORS.mutedBrown, marginTop: SPACING.xs, textAlign: "center" },
                ]}
              >
                {t("petProfile.momentsLockedBody")}
              </Text>
              <PressableScale
                testID="pet-profile-moments-locked-cta"
                onPress={() => {
                  if (!(viewerCanPostMoment ?? canDoOnPetOrUnknown(currentPet, "postMoment"))) {
                    Alert.alert(t("sharedDog.cannotPostTitle"), t("sharedDog.cannotPostBody", { name: viewerPetName }));
                    return;
                  }
                  setComposerVisible(true);
                }}
                accessibilityRole="button"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACING.sm,
                  marginTop: SPACING.lg,
                  backgroundColor: COLORS.coral,
                  paddingVertical: SPACING.sm + 2,
                  paddingHorizontal: SPACING.xl,
                  borderRadius: RADIUS.chip,
                }}
              >
                <Camera size={18} color={COLORS.cream} />
                <Text style={[TYPE.subhead, { flexShrink: 1, color: COLORS.cream, fontWeight: "800" }]}>
                  {t("petProfile.momentsLockedCta")}
                </Text>
              </PressableScale>
            </View>
          ) : (
            <MomentsGrid
              isLoading={isLoading || awaitingUnlock}
              tileTestID="pet-profile-moment-tile"
              moments={posts.map((p) => ({
                id: p.id,
                // A video moment has no photo: its tile is the poster frame with a play mark (Judy's blank tile, 2026-12-12).
                imageUri: p.image_url || p.video_thumbnail_url || null,
                isVideo: p.media_type === "video",
                post: p,
                badge: {
                  icon: <PawPrint size={10} color="#FFF" fill="#FFF" />,
                  count: p.paw_count,
                },
              }))}
              onOpen={(m) => openMoment(m.post)}
              empty={
                <View
                  style={{
                    alignItems: "center",
                    paddingVertical: SPACING.huge,
                    backgroundColor: MATERIALS.surface,
                    borderRadius: RADIUS.card,
                    borderWidth: 1,
                    borderColor: COLORS.peach,
                    borderStyle: "dashed",
                  }}
                >
                  <PawMark size={36} color={COLORS.warmBrown} />
                  <Text
                    style={[TYPE.body, { color: COLORS.mutedBrown, fontWeight: "600", marginTop: SPACING.md }]}
                  >
                    {t("petProfile.noDailyPosts")}
                  </Text>
                  <Text
                    style={[
                      TYPE.subhead,
                      {
                        color: COLORS.mutedBrown,
                        marginTop: SPACING.xs,
                        textAlign: "center",
                        paddingHorizontal: SPACING.xl,
                      },
                    ]}
                  >
                    {name
                      ? t("petProfile.momentsEmpty", { name })
                      : t("petProfile.momentsEmptyGeneric")}
                  </Text>
                </View>
              }
            />
          )}
        </View>

        {/* ── Pet info card ── */}
        <Card
          level="sm"
          style={{
            marginHorizontal: SPACING.lg,
            padding: SPACING.lg + 2,
            marginBottom: SPACING.sm + 2,
          }}
        >
          <Text
            style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800", marginBottom: SPACING.md + 2 }]}
          >
            {t("petProfile.aboutName", { name })}
          </Text>
          {!!description && (
            <Text style={[TYPE.subhead, { color: COLORS.warmBrown, marginBottom: SPACING.md + 2 }]}>
              {description}
            </Text>
          )}
          {[
            speciesText ? { label: t("petProfile.species"), value: speciesText } : null,
            breed
              ? {
                  label: t("petProfile.breed"),
                  // "Mixed Breed" is the stored picker value (never translated in data) — show it localized.
                  value: breedText,
                }
              : null,
            ageText ? { label: t("petProfile.age"), value: ageText } : null,
            ownerName ? { label: t("petProfile.owner"), value: ownerName } : null,
          ]
            .filter(Boolean)
            .map((row) => (
              <View
                key={row.label}
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  paddingVertical: SPACING.sm + 2,
                  borderBottomWidth: 1,
                  borderBottomColor: MATERIALS.hairline,
                }}
              >
                <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, marginRight: SPACING.md }]}>
                  {row.label}
                </Text>
                {/* A long owner name or breed wraps inside its half instead of pushing the label off the card. */}
                <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "700", flexShrink: 1, textAlign: "right" }]}>
                  {row.value}
                </Text>
              </View>
            ))}
        </Card>
      </RefreshableScrollView>

      {/* ── POST DETAIL MODAL ── */}
      <PostDetailModal
        visible={!!detailPost}
        post={detailPost}
        streak={friendStreak}
        liked={isPawedHere(detailPost)}
        canDelete={canDeleteDetail}
        canEdit={canManageDetail}
        isOwnPost={canManageDetail}
        onDelete={handleDeletePost}
        onSaveCaption={async (caption) => {
          const postId = detailPost.id;
          const result = await updateCaption.mutateAsync({ postId, caption });
          // Keep the open moment in step: Barks opens from it and showed the old caption (QA night N-03).
          setDetailPost((prev) => (prev && prev.id === postId ? { ...prev, caption } : prev));
          return result;
        }}
        onClose={() => setDetailPost(null)}
        onToggleLike={handleToggleLike}
        // Barks open over the post, which already carries a caption just edited (QA night N-03).
        onBarkAdded={() => refetch()}
        onOpenProfile={() => setDetailPost(null)}
      />

      {/* ── BARK MODAL ── */}
      <BarkModal
        visible={!!barkPost}
        post={barkPost}
        onClose={() => setBarkPost(null)}
        onBarkAdded={() => refetch()}
      />

      {/* ── POST COMPOSER — opened by the locked-moments CTA (same handlePost as the Feed) ── */}
      <PostComposerModal
        visible={composerVisible}
        petName={viewerPetName}
        onClose={() => setComposerVisible(false)}
        onPost={handlePost}
      />

      {/* ── SHARE-CARD DECK (E4) — own pet only ── */}
      {isOwnPet && (
        <ShareCardDeck
          visible={shareDeckVisible}
          onClose={() => setShareDeckVisible(false)}
          petId={Number(petId)}
          petDates={{ birthday: pet?.birthday, adoption_date: pet?.adoption_date }}
        />
      )}
      <ImageLightbox uri={viewerUri} onClose={() => setViewerUri(null)} />
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
