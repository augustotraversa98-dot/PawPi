import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { useFoodLogs } from "@/hooks/useFetchHealthData";
import { usePetSocialProfile } from "@/hooks/usePetSocialProfile";
import { computeActivation } from "@/utils/gettingStarted";
import {
  memoryKey,
  parseMemory,
  serializeMemory,
  mergeMemory,
  applyMemory,
} from "@/utils/gettingStartedMemory";
import { useAuthStore } from "@/utils/auth/store";
import { routinesQueryKey, fetchRoutinesRaw } from "@/utils/routinesQuery";
import {
  getNotificationPermissionGranted,
  requestNotificationPermissions,
  ensureDailyReturnReminder,
} from "@/utils/notifications";
import { maybeArmReminderSetupNudge } from "@/utils/engagementNotifications";

// One flat existence read for "≥1 reminder": the pet's routines (the persisted entity behind
// reminders). Empty / no pet → false.
function useHasReminder(petId) {
  return useQuery({
    // Shared with routinesStore.loadRoutines (utils/routinesQuery): one cache entry + one
    // in-flight request per pet, not an "existence" copy of the same GET.
    queryKey: routinesQueryKey(petId),
    enabled: !!petId,
    // (AUDIT A-30) 30 s staleTime so remounting the Feed doesn't re-hit this
    // existence check on every mount.
    staleTime: 30 * 1000,
    queryFn: () => fetchRoutinesRaw(petId),
    select: (data) => (data?.routines ?? []).length > 0,
  });
}

// Persist that the 100% celebration has played, so it fires once and then the card retires for good.
const CELEBRATED_KEY = "pawpi.gettingStartedCelebrated";

// Composite hook for the "Getting started" activation card (ticket 2.98). Bundles the derived
// signals (pet fields, reminders, food logs, posts, notification permission) into one activation
// object, exposes the notification-enable action, and manages the once-only celebration flag +
// the daily-return reminder scheduling.
export function useGettingStarted() {
  const { t } = useTranslation();
  const { data: pet } = useCurrentPet();
  const petId = pet?.id;
  const userId = useAuthStore((s) => s.auth?.user?.id);

  // Celebration flag — assume "already celebrated" until storage confirms
  // otherwise, so a returning fully-done user never flashes the celebration.
  const [celebrated, setCelebrated] = useState(true);
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(CELEBRATED_KEY).then((v) => {
      if (active) setCelebrated(v === "1");
    });
    return () => {
      active = false;
    };
  }, []);
  const markCelebrated = useCallback(() => {
    setCelebrated(true);
    AsyncStorage.setItem(CELEBRATED_KEY, "1").catch(() => {});
  }, []);

  // The activation reads run for the ACTIVE pet whenever there is one — NOT gated
  // on `celebrated`. `celebrated` is a global, one-shot flag (set the first time
  // the user completes the checklist), but activation is per-pet: gating the reads
  // on it left every celebrated account with the post/reminder/meal items frozen
  // permanently unticked (their queries were disabled), and made the card unable
  // to detect completeness for a newly-active, not-yet-activated pet. Correctness
  // wins over the old A-30 micro-optimization; useHasReminder still carries a 30s
  // staleTime and usePetSocialProfile keeps its cached data across mounts, so the
  // per-mount cost for an already-retired card is a single lightweight refetch.
  const activationPetId = petId;

  const foodLogsQuery = useFoodLogs();
  const foodLogs = foodLogsQuery.data;
  // Same arguments as the Profile tab's own-pet read (pet-profile.jsx: String id + the viewer pet), so
  // the two share ONE cache entry / request. Only stats.totalPosts is used here and it does not
  // depend on the viewer.
  const profileQuery = usePetSocialProfile(
    activationPetId != null ? String(activationPetId) : activationPetId,
    activationPetId,
  );
  const profile = profileQuery.data;
  const reminderQuery = useHasReminder(activationPetId);
  const hasReminder = reminderQuery.data;

  const hasMeal = (foodLogs?.logs?.length ?? 0) > 0;
  const hasPost = (profile?.stats?.totalPosts ?? 0) > 0;

  // OS notification permission — read on mount and whenever the app returns to the foreground (the
  // user may grant it in Settings). Real permission state only, never a stored guess.
  const [notificationsGranted, setNotificationsGranted] = useState(false);
  const [permissionChecked, setPermissionChecked] = useState(false);
  const refreshPermission = useCallback(async () => {
    setNotificationsGranted(await getNotificationPermissionGranted());
    setPermissionChecked(true);
  }, []);
  useEffect(() => {
    refreshPermission();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") refreshPermission();
    });
    return () => sub.remove();
  }, [refreshPermission]);

  const liveActivation = computeActivation({
    pet,
    hasReminder: !!hasReminder,
    hasMeal,
    hasPost,
    notificationsGranted,
  });

  // Remembered progress (utils/gettingStartedMemory), per user + pet. The live reads above land one by
  // one after a cold start, so without this the card opened at 0% and ticked itself off on every launch.
  // `memory` is null until storage has answered for the CURRENT key, and the card waits for it, so a
  // remembered item is ticked from the first frame. `retiredAtLoad` = every item was already done the
  // last time: the card never shows for that pet again (no celebration replay either).
  // No key until the signed-in user is known, so progress is never read or written under "anon".
  const key = userId != null ? memoryKey(userId, petId) : null;
  const [memoryState, setMemoryState] = useState({ key: null, memory: null, retiredAtLoad: false });
  useEffect(() => {
    if (!key) return undefined;
    let active = true;
    AsyncStorage.getItem(key)
      .catch(() => null)
      .then((raw) => {
        if (!active) return;
        const memory = parseMemory(raw);
        setMemoryState({ key, memory, retiredAtLoad: memory.retired });
      });
    return () => {
      active = false;
    };
  }, [key]);
  const memoryLoaded = !!key && memoryState.key === key;

  // Every live signal has answered at least once (data, cached data or an error). Until then the
  // checklist is not shown at all: showing it early is what made a fully-done pet's card appear,
  // tick itself off and vanish (first launch after an update, a reinstall, a new sign-in, or any
  // case where the remembered progress was missing). A failed read counts as answered (not done).
  const answered = (q) => !!q && (q.isFetched || q.isError || q.data !== undefined);
  const liveSettled =
    answered(foodLogsQuery) && answered(profileQuery) && answered(reminderQuery) && permissionChecked;
  const memory = memoryLoaded ? memoryState.memory : null;

  // Learn newly-done items from the live reads and persist them (only when something changed).
  const liveSignature = liveActivation.items.map((i) => (i.done ? 1 : 0)).join("");
  useEffect(() => {
    if (!memoryLoaded) return;
    const next = mergeMemory(memoryState.memory, liveActivation.items);
    if (next === memoryState.memory) return;
    setMemoryState((s) => (s.key === key ? { ...s, memory: next } : s));
    AsyncStorage.setItem(key, serializeMemory(next)).catch(() => {});
    // liveSignature captures liveActivation.items.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memoryLoaded, key, liveSignature, memoryState.memory]);

  const activation = applyMemory(liveActivation, memory);

  // Daily-return habit: once permission is granted, schedule the recurring daily reminder. The util
  // is idempotent (persisted id), so this effect firing on every render / name change never
  // double-schedules.
  useEffect(() => {
    if (!notificationsGranted) return;
    ensureDailyReturnReminder(
      t("gettingStarted.dailyReminderBody", {
        petName: pet?.name || t("gettingStarted.yourPet"),
      }),
    );
  }, [notificationsGranted, pet?.name, t]);

  // First-reminder nudge: an owner with a pet and NO reminder yet gets (at most) two gentle local
  // nudges, cancelled the moment a reminder exists. `hasReminder` is undefined until the read lands,
  // so a loading state can never arm (or cancel) anything. See utils/engagementNotifications.
  useEffect(() => {
    if (petId == null) return;
    maybeArmReminderSetupNudge({
      t,
      petId,
      petName: pet?.name,
      hasReminder,
      permissionGranted: notificationsGranted,
    });
  }, [petId, pet?.name, hasReminder, notificationsGranted, t]);

  const enableNotifications = useCallback(async () => {
    const granted = await requestNotificationPermissions({ fromUserAction: true });
    setNotificationsGranted(granted); // the effect above then schedules the daily reminder
    return granted;
  }, []);

  return {
    pet,
    activation,
    notificationsGranted,
    enableNotifications,
    celebrated,
    markCelebrated,
    // false until the remembered progress is read AND (the pet is already retired OR every live read
    // has answered): render nothing until then, so the card never shows a state that is about to change.
    progressReady: memoryLoaded && (memoryState.retiredAtLoad || liveSettled),
    // every item was already done on a previous visit: the card is retired for this pet.
    retired: memoryLoaded && memoryState.retiredAtLoad,
  };
}
