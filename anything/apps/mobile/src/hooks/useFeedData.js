import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Alert } from "react-native";
import { alertError, alertText, friendlyErrorMessage, translate } from "@/utils/appAlert";
import {
  useFeedPosts,
  useCreatePost,
  useDeletePost,
  useTogglePaw,
} from "./useFeedPosts";
import { useCurrentPet, usePetProfile } from "./usePetProfile";
import { useTodayDailyUpdate } from "./useTodayDailyUpdate";
import { useDailyAllowance } from "./useDailyAllowance";
import { useOwnerPostedToday } from "./useOwnerPostedToday";
import { useUpload } from "@/utils/useUpload";
import * as VideoThumbnails from "expo-video-thumbnails";
import { Platform } from "react-native";
import { getLocalPostDateString, normalizePostDate } from "@/utils/dateUtils";
import useUser from "@/utils/auth/useUser";
import { householdPetIdSet, isHouseholdPost } from "@/utils/feed/householdPosts";
import { pickPostingPet } from "@/utils/feed/postingPet";

// A pet moment of ANOTHER owner (not a business post, not a household dog) that the server sent with its media, i.e. not
// `locked: true`. The server only does that once the viewer has posted today (applyDailyMomentsLock).
function isUnlockedOtherOwnerPost(post, householdPetIds) {
  if (!post || post.locked === true || post.item_type === "provider_post" || post.pet_id == null) return false;
  return !isHouseholdPost(post, householdPetIds);
}

export function useFeedData() {
  // Load current pet from database instead of AsyncStorage
  const { data: currentPet, isLoading: loadingPet, hasPet } = useCurrentPet();
  // ALL of the user's pets — so we can tell whether a post being viewed belongs
  // to the current user (any of their pets), not just the active one. Shares the
  // ["pets"] query with useCurrentPet, so no extra fetch.
  const { data: allPets } = usePetProfile();
  const [upload, { loading: uploading }] = useUpload();
  // Which kind of media is uploading, so the Feed's banner can say "video" vs "photo" (R2-B-23).
  const [uploadingMediaType, setUploadingMediaType] = useState("image");

  // The set of pet ids the current user owns, as STRINGS for a type-safe compare
  // against post.pet_id (DB ints can arrive as number or string across payloads).
  // The DELETE/PATCH post routes are owner-scoped by user_id, so the viewer may
  // edit/delete ANY post they own — this set is what the feed uses to show those
  // affordances for every owned pet, not only the active one.
  // Pets SHARED with the viewer (family / caregiver) are not in this set: the owner's posts about them are not the viewer's to edit or delete.
  const ownedPetIds = useMemo(
    () => new Set((allPets ?? []).filter((p) => !p.is_shared).map((p) => String(p.id))),
    [allPets],
  );

  // Every dog of the viewer's HOUSEHOLD (owned + shared with them). The post-to-unlock lock never covers a post of one of these
  // (the server never withholds them either): see utils/feed/householdPosts.
  const householdPetIds = useMemo(() => householdPetIdSet(allPets), [allPets]);

  // The dog the Feed posts FOR. Normally the active dog; a caregiver on the active (shared) dog who also owns a dog posts for that
  // one instead (utils/feed/postingPet). null = cannot post a moment at all (caregiver with no dog of their own). The daily prompt,
  // the "already posted today" check and the composer all follow this dog, so they never disagree with the post that is sent.
  const postingPet = useMemo(() => pickPostingPet(currentPet, allPets), [currentPet, allPets]);
  const promptPet = postingPet ?? currentPet;
  const canPostMoment = !currentPet || !!postingPet;

  const petId = promptPet?.id;
  const petName = promptPet?.name || "your pet";
  const petSpecies = promptPet?.species ?? null;

  // Fetch posts from database
  const {
    data: posts = [],
    isLoading: loadingPosts,
    isError: postsError,
    refetch: refetchPosts,
  } = useFeedPosts();

  // Use shared source of truth for today's daily update
  const {
    data: todayDailyUpdate,
    isLoading: loadingDailyUpdate,
    refetch: refetchTodayDailyUpdate,
  } = useTodayDailyUpdate(petId);

  // Daily carousel (0181): what the viewer may still add to this dog's day (1 photo + 1 video, up to 4 when
  // lucky). null while loading or when the server could not say: then the server decides on POST.
  const { data: dailyAllowanceData } = useDailyAllowance(petId);
  const dailyAllowance = dailyAllowanceData?.allowance ?? null;

  // Create / delete post mutations
  const createPostMutation = useCreatePost();
  const deletePostMutation = useDeletePost();

  // Get auth user for logging
  const { data: authUser } = useUser();

  // DERIVED STATE: Check both API and Feed posts for today's daily update
  // This provides a fallback in case of cache/timing issues
  const today = getLocalPostDateString();

  // Check if any post in the Feed is today's daily update for this pet
  const dailyPostInFeed = posts.find((post) => {
    const normalizedDate = normalizePostDate(post.post_date);
    const matches =
      post.pet_id === petId &&
      post.is_daily_update === true &&
      normalizedDate === today;
    return matches;
  });

  // Use the API result if available, otherwise fall back to Feed post.
  // hasPostedToday is PER ACTIVE PET — drives the DailyPromptCard prompt.
  const effectiveTodayDailyUpdate = todayDailyUpdate || dailyPostInFeed || null;
  const hasPostedToday = !!effectiveTodayDailyUpdate;
  const todayPostId = effectiveTodayDailyUpdate?.id;

  // Owner-level lock: the feed unlocks once ANY of the user's dogs has posted
  // today, and stays unlocked regardless of which dog is active. OR-ing in the
  // active pet's own status unlocks instantly (before the owner query resolves)
  // when it was the active dog that just posted.
  const {
    data: ownerPostedTodayData,
    isLoading: loadingOwnerPosted,
    isError: ownerPostedError,
  } = useOwnerPostedToday(hasPet);
  // A FAILED read (an offline launch, a flaky connection) is not "has not posted": it used to default to false, so a user who
  // had already posted today got the locked Feed. Then the Feed itself carries the server's answer (the same check,
  // api/utils/dailyMomentsGate.js): another owner's moment served WITHOUT `locked` means the viewer has posted today. With no
  // such evidence the lock stays. (While the read is still loading, lockResolving shows the neutral skeleton.)
  const feedServedUnlocked =
    ownerPostedTodayData === undefined &&
    ownerPostedError &&
    Array.isArray(allPets) && // the household must be known, or the viewer's own posts would read as another owner's
    posts.some((p) => isUnlockedOtherOwnerPost(p, householdPetIds));
  const ownerPostedToday = ownerPostedTodayData === true || feedServedUnlocked;
  const feedUnlocked = ownerPostedToday || hasPostedToday;

  // The server withholds other owners' media (posts come back `locked: true`) until the viewer
  // has posted today. If the lock lifts without our own post flow refetching (e.g. the owner
  // posted from another pet or device), pull the feed again so the redacted cards fill in.
  const hasRedactedPosts = posts.some((p) => p?.locked === true);
  useEffect(() => {
    if (feedUnlocked && hasRedactedPosts) refetchPosts();
  }, [feedUnlocked, hasRedactedPosts, refetchPosts]);

  // (AUDIT A-27) Removed the mount/update debug block that logged the auth
  // email, the full auth-user and pet objects and per-post state — PII that was
  // shipping to client logs in the release bundle.

  // Convert database posts to liked posts object.
  // (AUDIT A-15) Memoized so its identity is stable across renders — a fresh
  // object each render would change UnlockedFeed's `likedPosts` prop and defeat
  // the per-card memo.
  const likedPosts = useMemo(
    () =>
      posts.reduce((acc, post) => {
        if (post.user_has_pawed) {
          acc[post.id] = true;
        }
        return acc;
      }, {}),
    [posts],
  );

  // One post at a time: the composer closes as soon as Post is tapped and the upload runs here, so without this a
  // second moment (reopened composer, or a Retry tapped twice) could start a parallel upload for the same day.
  const postingRef = useRef(false);
  // The latest handlePost, so the failure alert's "Try again" re-runs the CURRENT one with the same photo + caption.
  const handlePostRef = useRef(null);

  const handlePost = useCallback(
    async ({ uri, caption, mediaType = "image" }) => {
      if (postingRef.current) return;
      const isVideo = mediaType === "video";
      setUploadingMediaType(isVideo ? "video" : "image");
      console.log("[useFeedData] ========================================");
      console.log("[useFeedData] Starting handlePost");
      console.log("[useFeedData] Media URI:", uri);
      console.log("[useFeedData] Media type:", mediaType);
      // A caption of only spaces (or a pasted one with a trailing newline) is posted trimmed; blank → none.
      const postCaption = (typeof caption === "string" ? caption.trim() : "") || null;
      console.log("[useFeedData] ========================================");

      // Step 1: Check if pet exists
      if (!promptPet?.id) {
        console.error("[useFeedData] ERROR: No pet profile found");
        alertText("common.error", "appAlerts.needPetProfile");
        return;
      }

      // Step 2: Check if daily update already exists (BEFORE upload)
      const todayDate = getLocalPostDateString();

      // Daily carousel: a second (third, fourth on a lucky day) item of the day is allowed while the
      // allowance says so. Without an allowance answer, fall back to the old one-a-day check only when
      // the server is known to be an old one; otherwise let the server decide (it re-checks every post).
      if (dailyAllowance) {
        const refusal = !dailyAllowance.remaining
          ? "appAlerts.dailyLimitBody"
          : isVideo && !dailyAllowance.can_post_video
            ? "appAlerts.dailyVideoUsedBody"
            : !isVideo && !dailyAllowance.can_post_photo
              ? "appAlerts.dailyPhotoUsedBody"
              : null;
        if (refusal) {
          alertText("appAlerts.alreadyPostedTitle", refusal);
          return;
        }
      } else if (dailyAllowanceData?.legacy && hasPostedToday && effectiveTodayDailyUpdate) {
        alertText("appAlerts.alreadyPostedTitle", "appAlerts.alreadyPostedBody");
        return;
      }

      postingRef.current = true;
      try {
        // Step 3: Upload the captured media. /api/upload is mime-agnostic and
        // useUpload streams the file straight from its uri (works for video).
        const ext = (uri.split(".").pop() || "").toLowerCase();
        const mediaUpload = await upload({
          reactNativeAsset: {
            uri,
            name: isVideo
              ? `daily-${Date.now()}.${ext || "mp4"}`
              : `daily-${Date.now()}.jpg`,
            mimeType: isVideo
              ? ext === "mov"
                ? "video/quicktime"
                : "video/mp4"
              : "image/jpeg",
          },
        });

        if (mediaUpload.error) {
          throw new Error(mediaUpload.error);
        }
        if (!mediaUpload.url) {
          throw new Error("Upload succeeded but no URL was returned");
        }

        const mediaUrl = mediaUpload.url;
        console.log("[useFeedData] ✅ Media uploaded:", mediaUrl);

        // Step 4: Build the post payload. Image posts are unchanged (image_url);
        // video posts send media_type + video_url (+ thumbnail when we can make one).
        let postData;
        if (isVideo) {
          // Generate a poster frame for the feed + locked-blur. If thumbnail
          // generation OR its upload fails, post with a null thumbnail rather
          // than blocking the daily moment.
          let videoThumbnailUrl = null;
          try {
            const { uri: thumbUri } = await VideoThumbnails.getThumbnailAsync(
              uri,
              { time: 0, quality: 0.7 },
            );
            const thumbUpload = await upload({
              reactNativeAsset: {
                uri: thumbUri,
                name: `daily-thumb-${Date.now()}.jpg`,
                mimeType: "image/jpeg",
              },
            });
            if (!thumbUpload.error && thumbUpload.url) {
              videoThumbnailUrl = thumbUpload.url;
            } else {
              console.warn(
                "[useFeedData] Thumbnail upload failed, posting without one:",
                thumbUpload.error,
              );
            }
          } catch (thumbErr) {
            console.warn(
              "[useFeedData] Thumbnail generation failed, posting without one:",
              thumbErr?.message,
            );
          }

          postData = {
            pet_id: promptPet.id,
            media_type: "video",
            video_url: mediaUrl,
            video_thumbnail_url: videoThumbnailUrl,
            caption: postCaption,
            is_daily_update: true,
            post_date: todayDate,
          };
        } else {
          postData = {
            pet_id: promptPet.id,
            image_url: mediaUrl,
            caption: postCaption,
            is_daily_update: true,
            post_date: todayDate, // Include explicit post_date
          };
        }

        // Step 5: Create post in database
        await createPostMutation.mutateAsync(postData);
        console.log("[useFeedData] ✅ Post created successfully");

        // Step 6 (perf audit 2026-10-23): no explicit refetch here. useCreatePost's onSuccess already inserts the
        // post into the feed cache and invalidates ["posts"] / ["today-daily-update"], which refetches the active
        // queries; awaiting refetchPosts()/refetchTodayDailyUpdate() as well cancelled and replayed the same two
        // requests and kept the composer waiting on them.
      } catch (error) {
        console.error("[useFeedData] ERROR in handlePost:", error.message);

        // Daily carousel refusals from the server (another device posted first, the lucky draw, a database
        // without migration 0181 yet): a friendly message, never a "Could not save" retry loop.
        const DAILY_CODES = {
          daily_photo_used: "appAlerts.dailyPhotoUsedBody",
          daily_video_used: "appAlerts.dailyVideoUsedBody",
          daily_limit_reached: "appAlerts.dailyLimitBody",
          daily_slot_taken: "appAlerts.alreadyPostedBody",
          daily_carousel_unavailable: "appAlerts.dailyCarouselUnavailableBody",
        };
        if (error?.code && DAILY_CODES[error.code]) {
          alertText("appAlerts.alreadyPostedTitle", DAILY_CODES[error.code]);
          return;
        }
        // The server read the video and refused it: sending the same file again would fail the same way.
        if (error?.code === "video_too_long" || error?.code === "video_unreadable") {
          alertText(
            "appAlerts.videoRefusedTitle",
            error.code === "video_too_long" ? "appAlerts.videoTooLongBody" : "appAlerts.videoUnreadableBody",
          );
          return;
        }

        // Surface the server's daily video gate (403) as a friendly message
        // instead of a raw "Could not save: ..." crash line.
        if (/available for you today/i.test(error.message || "")) {
          alertText("appAlerts.dailyVideoTitle", "appAlerts.dailyVideoBody");
          return;
        }

        // The composer is already closed, so a failed upload used to throw the photo and caption away (the camera
        // shot cannot be picked again). Offer to send the same moment again instead.
        Alert.alert(
          translate("common.error", "Error"),
          friendlyErrorMessage(error, "appAlerts.couldNotSavePost"),
          [
            { text: translate("common.cancel", "Cancel"), style: "cancel" },
            {
              text: translate("common.retry", "Try again"),
              onPress: () => handlePostRef.current?.({ uri, caption, mediaType }),
            },
          ],
        );
      } finally {
        postingRef.current = false;
      }
    },
    [
      promptPet,
      hasPostedToday,
      effectiveTodayDailyUpdate,
      dailyAllowance,
      dailyAllowanceData?.legacy,
      upload,
      createPostMutation,
    ],
  );

  handlePostRef.current = handlePost;

  const handleToggleLike = useCallback((postId) => {
    // Handled directly in PostCard using useTogglePaw
  }, []);

  // Delete one of the viewer's own posts, then refresh the feed + daily lock so a
  // deleted daily reopens the composer for a re-upload (ticket 2.36).
  const handleDeletePost = useCallback(
    async (postId) => {
      if (!postId) return;
      try {
        await deletePostMutation.mutateAsync(postId);
        await Promise.all([refetchPosts(), refetchTodayDailyUpdate()]);
      } catch (error) {
        alertError(error, "feed.deletePostFailed");
      }
    },
    [deletePostMutation, refetchPosts, refetchTodayDailyUpdate],
  );

  const handleBarkAdded = useCallback(
    (postId, newCount) => {
      // Refetch posts to update bark count
      refetchPosts();
    },
    [refetchPosts],
  );

  return {
    petProfile: currentPet, // Return database pet instead of AsyncStorage
    postingPet, // the dog "post today's moment" posts for (the active dog, or the person's own dog when they are a caregiver on the active one)
    canPostMoment, // false only for a caregiver with no dog of their own
    ownedPetIds, // Set<string> of every pet id the user owns (delete/edit gating)
    householdPetIds, // Set<string> of every dog the user owns OR is an active family/caregiver on (never locked)
    petName,
    petSpecies, // the prompt pet's species: its emoji and words in the prompt and composer
    hasPostedToday, // per active pet (DailyPromptCard prompt)
    dailyAllowance, // daily carousel: what the viewer may still add today (null = unknown)
    feedUnlocked, // per owner (feed lock)
    todayPostId,
    todayDailyUpdatePost: effectiveTodayDailyUpdate, // full post for "view today"
    posts,
    likedPosts,
    handlePost,
    handleToggleLike,
    handleBarkAdded,
    handleDeletePost,
    refetchPosts,
    refetchTodayDailyUpdate,
    // A real fetch failure (distinct from an empty feed) so the screen can show an
    // error + Retry instead of silently rendering as "nothing here".
    postsError,
    // The full-screen Feed spinner now waits for the posts (and the pet that scopes them) ONLY. It used to AND
    // in the daily-update and owner-posted-today queries too, so the Feed stayed blank for as long as the
    // slowest of three ~1-2 s requests (perf audit 2026-10-23, finding 3). Their answer only decides blurred
    // vs full, which `lockResolving` covers with a skeleton.
    loadingPosts: loadingPosts || loadingPet,
    // True while the lock state is still unknown and nothing already unlocks the feed. Never true once
    // `feedUnlocked`, and a resolved "locked" answer is false here, so the locked Feed shows as before.
    lockResolving: !feedUnlocked && (loadingDailyUpdate || loadingOwnerPosted),
    uploading,
    uploadingVideo: uploadingMediaType === "video",
    hasPet, // Add hasPet flag
  };
}
