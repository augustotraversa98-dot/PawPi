import React, { useState, useEffect, useCallback, useRef } from "react";
import InlineNotice, { useInlineNotice } from "@/components/ui/InlineNotice";
import { View, Text, TouchableOpacity, Alert } from "react-native";
import useBottomClearance from "@/hooks/useBottomClearance";
import { formatLocalDate } from "@/utils/localeDateTime";
import { useTranslation } from "react-i18next";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  ELEVATION,
} from "@/constants/theme";
import { Card, PressableScale } from "@/components/ui";
import { CareRingCard } from "@/components/Health/CareRingCard";
import { PackStreaksCard } from "@/components/Health/PackStreaksCard";
import { LeaderboardCard } from "@/components/Health/LeaderboardCard";
import { ActivityInsightCard } from "@/components/Health/ActivityInsightCard";
import { ReproductiveCycleCard } from "@/components/Health/ReproductiveCycle/ReproductiveCycleCard";
import { VetSummaryReadinessCard } from "@/components/Health/VetSummaryReadinessCard";
import { CarePlansSection } from "@/components/Health/CarePlans/CarePlansSection";
import {
  Calendar,
  AlertCircle,
  Bell,
  Clock,
  ChevronRight,
  ChevronDown,
  CheckCircle,
  Camera,
  Scale,
  Eye,
  X,
} from "lucide-react-native";
import { useGuardedRouter } from "@/hooks/useGuardedRouter";
import { useLocalSearchParams } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import useRemindersStore from "@/store/remindersStore";
import useRoutinesStore from "@/store/routinesStore";
import { useCurrentPet, usePetProfile } from "@/hooks/usePetProfile";
import {
  getTimeDisplay,
  REMINDER_TYPE_CONFIG,
  REMINDER_TYPES,
} from "@/data/remindersData";
import CountdownCard from "./Reminders/CountdownCard";
import HeadsUpReminderCard from "./Reminders/HeadsUpReminderCard";
import FeedingCountdownCard from "./FeedingCountdownCard";
import WalkCountdownCard from "./WalkActivity/WalkCountdownCard";
import VetAppointmentCountdownCard from "./VetAppointmentCountdownCard";
import VetAppointmentDetailModal from "./VetAppointmentDetailModal";
import SnoozeModal from "./Reminders/SnoozeModal";
import PhotoCheckCaptureModal from "./PhotoCheck/PhotoCheckCaptureModal";
import MedicalCareIssueModal from "./Reminders/MedicalCareIssueModal";
import WellnessLogModal from "./WellnessCheck/WellnessLogModal";
import FeedingIssueModal from "./FeedingIssueModal";
import CareNoteSheet from "./CareNoteSheet";
import { useVetAppointmentReminders } from "@/hooks/useVetAppointmentReminders";
import { useTodayReminders } from "@/hooks/useTodayReminders";
import { sectionTodayReminders } from "@/utils/reminderSections";
import { formatScheduledTime } from "@/utils/scheduledTimeFormat";
import {
  LOG_FLOWS,
  routeReminderLog,
  buildMedicalCareLogPayload,
  buildQuickFoodLogPayload,
} from "@/utils/reminderLogFlow";
import {
  findFocusReminder,
  opensOnFocus,
  vetAppointmentOpenTarget,
} from "@/utils/reminderFocus";
import {
  buildDoneToday,
  doseAsReminder,
  buildFollowUpPayload,
  withLiveNotes,
} from "@/utils/doneToday";
import {
  CARE_KINDS,
  MEAL_TYPE_KEYS,
  buildDoneTodayCare,
  careNoteHistory,
  withLiveCareNote,
  buildQuickWalkLogPayload,
} from "@/utils/doneTodayCare";
import { markReminderOutcome, REMINDER_OUTCOMES } from "@/utils/reminderBell";
import useSocialPetStore from "@/store/socialPetStore";
import { formatLocalTime } from "@/utils/localeDateTime";

// When Overdue holds more than this many items it defaults to collapsed so it
// doesn't push "Due Soon"/"Next Up" off-screen; the user can still expand it.
const OVERDUE_COLLAPSE_THRESHOLD = 5;

export default function HealthToday() {
  const { t } = useTranslation();
  // iOS: the native glass tab bar floats over the content (inset + 56pt); a fixed 80 left the last
  // card under the bar on phones with a home indicator. Same as HealthVetRecord.
  const bottomClearance = useBottomClearance();
  const router = useGuardedRouter();
  const queryClient = useQueryClient();
  const { data: currentPet, setCurrentPet } = useCurrentPet();
  const { data: pets } = usePetProfile();
  // A reminder push / bell row opens Today on ONE reminder: `?reminderId=…&petId=…` (utils/notificationDeepLink).
  const params = useLocalSearchParams();
  const focusReminderId = typeof params?.reminderId === "string" ? params.reminderId : null;
  const focusPetId = typeof params?.petId === "string" ? params.petId : null;
  // The alert's own button ("Mark given" / "Ate as usual"): log that dose as soon as it is found.
  const focusLogAction = typeof params?.logAction === "string" ? params.logAction : null;
  // A med row in the bell, already given: open "Add a note" for that dose.
  const focusNote = params?.note === "1";
  const handledFocusRef = useRef(null);
  // (AUDIT A-17) Subscribe with per-field selectors instead of the whole store,
  // so this screen only re-renders when the data it actually reads (reminders /
  // snoozes) changes — not on every unrelated store commit (e.g. the N commits
  // routinesStore→remindersStore make on a pet switch). Zustand actions are
  // stable references, so selecting them never adds a subscription.
  const reminders = useRemindersStore((s) => s.reminders);
  const snoozes = useRemindersStore((s) => s.snoozes);
  const completeReminder = useRemindersStore((s) => s.completeReminder);
  const snoozeReminder = useRemindersStore((s) => s.snoozeReminder);
  const clearSnooze = useRemindersStore((s) => s.clearSnooze);
  const loadRoutines = useRoutinesStore((s) => s.loadRoutines);
  const [loadedPetId, setLoadedPetId] = useState(null);
  // Fetch vet appointment reminders
  const { data: vetAppointmentReminders = [] } = useVetAppointmentReminders();
  // Reconciled Overdue list (persistent types, DB-resolved + dismissals applied),
  // plus the reactive clock every section classifies against.
  const {
    overdue: overdueReminders,
    headsUp: headsUpReminders = [],
    headsUpIds = new Set(),
    dismiss,
    dismissEarly,
    dismissedKeys,
    earlyDismissedKeys,
    now: reminderNowMs,
    refreshNow,
    medicalLogs = [],
    foodLogs = [],
    walkLogs = [],
    isLoading: remindersLoading,
  } = useTodayReminders();

  // After a log/photo/wellness save, refetch the resolver sources so the acted-on
  // overdue instance drops out of the list immediately.
  const invalidateResolution = (keys) => {
    if (currentPet?.id == null) return;
    keys.forEach((key) =>
      queryClient.invalidateQueries({ queryKey: [key, currentPet.id] }),
    );
    // Any care action also fills a Care Ring segment — refresh it live (E1).
    queryClient.invalidateQueries({ queryKey: ["care-ring", currentPet.id] });
  };

  // Pull-to-refresh: advance the section clock (so a passed item reclassifies to
  // Overdue right now, not on the next minute tick), reload the active pet's
  // routines (rebuilds the reminders store + the deterministic Overdue list) and
  // refetch the resolver sources and vet-appointment reminders that
  // Overdue/countdowns are derived from.
  const handleRefresh = useCallback(async () => {
    if (currentPet?.id == null) return;
    refreshNow();
    await loadRoutines(currentPet.id);
    await Promise.all(
      [
        "reminder-dismissals",
        "wellness-logs",
        "weight-logs",
        "medical-care-logs",
        "photo-checks",
        "vet-appointment-reminders",
      ].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key, currentPet.id] }),
      ),
    );
    queryClient.invalidateQueries({ queryKey: ["health", "food-logs"] });
    queryClient.invalidateQueries({ queryKey: ["health", "walk-logs"] });
    queryClient.invalidateQueries({ queryKey: ["care-ring", currentPet.id] });
  }, [currentPet?.id, loadRoutines, queryClient, refreshNow]);

  // Load the active pet's routines so the reminders store is populated/refreshed
  // for whichever dog is currently selected. Mirrors RoutinesTab's guard so a
  // pet switch rebuilds Today's reminders without needing the More tab.
  useEffect(() => {
    if (currentPet?.id && currentPet.id !== loadedPetId) {
      loadRoutines(currentPet.id, { coalesce: true });
      setLoadedPetId(currentPet.id);
    }
  }, [currentPet?.id, loadedPetId, loadRoutines]);
  const [overdueExpanded, setOverdueExpanded] = useState(null);
  const [snoozedExpanded, setSnoozedExpanded] = useState(null);
  const [snoozeModalVisible, setSnoozeModalVisible] = useState(false);
  const [selectedReminder, setSelectedReminder] = useState(null);
  const [photoCheckModalVisible, setPhotoCheckModalVisible] = useState(false);
  const [photoCheckReminder, setPhotoCheckReminder] = useState(null);
  const [issueModalVisible, setIssueModalVisible] = useState(false);
  const [issueReminder, setIssueReminder] = useState(null);
  // One config-driven modal handles every wellness check type.
  const [wellnessReminder, setWellnessReminder] = useState(null);
  const [feedingIssueReminder, setFeedingIssueReminder] = useState(null);
  // The appointment whose summary sheet is open ("Ver turno" on an Overdue vet appointment).
  const [detailAppointment, setDetailAppointment] = useState(null);

  // (AUDIT A-17) The per-minute setRefreshKey that used to remount EVERY countdown
  // card each minute (via key={id-refreshKey}) is gone: each countdown card already
  // runs its own 60 s timer, so remounting them was pure churn (unmount + remount +
  // re-measure every card, every minute). The keys are now stable (key={reminder.id}).

  // Combine routine reminders with vet appointment reminders, scoped to the
  // active pet. The reminders store is a flat, multi-pet array (routines carry
  // one petId today), so we filter by the active pet's id to prevent any other
  // dog's reminders from showing here. Vet reminders are already pet-scoped by
  // their query, but we filter uniformly as a safety net.
  const activePetId = currentPet?.id != null ? String(currentPet.id) : null;
  const allReminders = activePetId
    ? [...reminders, ...vetAppointmentReminders].filter(
        (r) => String(r.petId) === activePetId,
      )
    : [];

  // Items shown in the dedicated Overdue section don't also belong in the
  // time-sensitive countdown — Overdue is their single home.
  const overdueIds = new Set(overdueReminders.map((r) => r.id));

  // Collapsible Overdue. `null` = auto (collapsed when long); once the user taps,
  // their choice sticks.
  const isOverdueExpanded =
    overdueExpanded ?? overdueReminders.length <= OVERDUE_COLLAPSE_THRESHOLD;

  // Snoozed / Due Soon (countdown cards) / Next Up — sectioned by the shared
  // boundary (isPastDue) against the same reactive clock that drives Overdue, so
  // the sections can never disagree about which side of "now" an instance is on.
  // An actively snoozed instance belongs to Snoozed alone (it outranks Overdue);
  // a past-due persistent instance to Overdue alone; a future one to exactly one
  // of Due Soon / Next Up. Dismissed instances appear nowhere.
  const {
    dueSoon: timeSensitiveReminders,
    nextUp,
    snoozed: snoozedReminders,
  } = sectionTodayReminders({
    reminders: allReminders,
    overdueIds,
    headsUpIds,
    now: reminderNowMs,
    snoozes,
    dismissedKeys,
    earlyDismissedKeys,
  });
  const nextUpReminders = nextUp.slice(0, 3);

  const isSnoozedExpanded =
    snoozedExpanded ?? snoozedReminders.length <= OVERDUE_COLLAPSE_THRESHOLD;

  // Logged / done / snoozed: a short on-screen confirmation instead of a pop-up to tap OK on after every reminder.
  const [notice, showNotice] = useInlineNotice();

  // A food log has no link to the meal's reminder instance: also store the instance as done, so the meal's alarm does
  // not ring after a restart (or on the next load). Best effort: the log itself is already saved.
  const rememberDone = (reminder) => {
    Promise.resolve()
      .then(() => dismiss(reminder))
      .catch((err) => console.warn("[HealthToday] could not store the done mark", err?.message));
  };

  // Single entry point for "log/done" on ANY reminder card — today's and Overdue
  // alike. routeReminderLog owns the per-type decision; this switch only executes
  // the flow it picks, so an overdue item can never take a per-type shortcut past
  // its detail flow.
  const handleComplete = async (reminder, extra) => {
    const route = routeReminderLog(reminder, extra);

    switch (route.flow) {
      // "Ver turno": OPEN the appointment. A video consult that is upcoming or running opens Telehealth (its Join
      // button); anything else opens the appointment's summary, where it can be completed, edited or removed. It used
      // to show a "marked as completed" alert and change nothing (TestFlight 1.0.7: a July consult in Vencidos).
      case LOG_FLOWS.VET_APPOINTMENT:
        if (vetAppointmentOpenTarget(reminder, Date.now()) === "telehealth") {
          router.push("/service/telehealth");
        } else if (reminder.appointmentData) {
          setDetailAppointment(reminder.appointmentData);
        }
        return;

      case LOG_FLOWS.PHOTO_CAPTURE:
        // Open photo check capture modal instead of just completing
        setPhotoCheckReminder(reminder);
        setPhotoCheckModalVisible(true);
        return;

      // Wellness check: open the config-driven log modal. Persistence and
      // completion happen on save, so this stays a no-op until then.
      case LOG_FLOWS.WELLNESS_MODAL:
        setWellnessReminder(reminder);
        return;

      // The detail ask is on the card itself: every card (Overdue, Snoozed, Next Up) shows the options as buttons and
      // calls back with the explicit action. No OK pop-up (TestFlight 1.0.7, item 2.8: an overdue dose still asked
      // in a pop-up while the same dose before its time was confirmed on screen).
      case LOG_FLOWS.MEDICAL_CHOICE:
      case LOG_FLOWS.FEEDING_CHOICE:
        return;

      case LOG_FLOWS.MEDICAL_ISSUE:
        handleSomethingOff(reminder);
        return;

      // Medical Care: save a log entry, then complete only this reminder
      case LOG_FLOWS.MEDICAL_SAVE: {
        let saved;
        try {
          saved = await saveMedicalCareLog(reminder, {
            status: route.status,
            notes: route.notes,
          });
        } catch (err) {
          console.error("[HealthToday] medical care log save failed", err);
          Alert.alert(
            t("health.todayView.alertCouldNotSaveTitle"),
            t("health.todayView.alertCouldNotSaveBody"),
          );
          return;
        }

        completeReminder(reminder.id);
        markReminderOutcome(
          reminder.id,
          route.status === "given" ? REMINDER_OUTCOMES.GIVEN : REMINDER_OUTCOMES.DONE,
        );
        invalidateResolution(["medical-care-logs"]);
        // No connection: the save waits on the phone and the card leaves Today at once (it counts as done), so one tap
        // is enough. Say so, instead of "logged", so nobody taps again (TestFlight build 43: one dose stored 3 times).
        showNotice(
          saved?.queued
            ? t("health.todayView.savedOffline", { title: reminder.title })
            : route.savedToVetRecord
            ? t("health.todayView.alertSavedVetRecord", { title: reminder.title })
            : t("health.todayView.alertLoggedBody", { title: reminder.title }),
        );
        return;
      }

      case LOG_FLOWS.FEEDING_ISSUE:
        setFeedingIssueReminder(reminder);
        return;

      // Feeding "as usual": same quick log FeedingCountdownCard performs.
      case LOG_FLOWS.FEEDING_SAVE: {
        try {
          const res = await fetch("/api/health/food-logs", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
              buildQuickFoodLogPayload(reminder, reminder.petId),
            ),
          });
          if (!res.ok) throw new Error(`Save failed: ${res.statusText}`);
        } catch (err) {
          console.error("[HealthToday] food log save failed", err);
          Alert.alert(
            t("health.todayView.alertCouldNotSaveTitle"),
            t("health.todayView.alertCouldNotSaveBody"),
          );
          return;
        }

        queryClient.invalidateQueries({ queryKey: ["health", "food-logs"] });
        queryClient.invalidateQueries({ queryKey: ["health", "timeline"] });
        // A food log fills the Care Ring's Care segment.
        invalidateResolution([]);
        rememberDone(reminder);
        completeReminder(reminder.id);
        markReminderOutcome(reminder.id, REMINDER_OUTCOMES.DONE);
        showNotice(t("health.todayView.alertLoggedBody", { title: reminder.title }));
        return;
      }

      // Walk marked done here (no timer): save a quick walk log, so it shows in "Done today" and can take a note. It used
      // to store only a dismissal, so a walk done from Today left no walk anywhere.
      case LOG_FLOWS.WALK_SAVE: {
        try {
          const res = await fetch("/api/health/walk-logs", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(buildQuickWalkLogPayload(reminder, { now: Date.now() })),
          });
          if (!res.ok) throw new Error(`Save failed: ${res.statusText}`);
        } catch (err) {
          console.error("[HealthToday] walk log save failed", err);
          Alert.alert(
            t("health.todayView.alertCouldNotSaveTitle"),
            t("health.todayView.alertCouldNotSaveBody"),
          );
          return;
        }
        handleWalkLogged(reminder);
        showNotice(t("health.todayView.alertLoggedBody", { title: reminder.title }));
        return;
      }

      // Other types (a legacy medication, preventive, vaccine…) have no health log that matches an instance, so
      // the Done mark is stored as this instance's dismissal. It used to live only in memory: after a restart the dose
      // marked done showed again and its alarm still rang.
      default:
        try {
          await dismiss(reminder);
        } catch (err) {
          console.error("[HealthToday] done mark save failed", err);
          Alert.alert(
            t("health.todayView.alertCouldNotSaveTitle"),
            t("health.todayView.alertCouldNotSaveBody"),
          );
          return;
        }
        completeReminder(reminder.id);
        markReminderOutcome(reminder.id, REMINDER_OUTCOMES.DONE);
        showNotice(t("health.todayView.alertMarkedComplete", { title: reminder.title }));
    }
  };

  // Wellness save succeeded: complete ONLY this reminder instance. Weight routes to
  // health_weight_logs, every other check to health_wellness_logs — refetch both so
  // an acted-on overdue wellness/weight instance reconciles out immediately.
  const handleWellnessSaved = (reminderId) => {
    completeReminder(reminderId);
    markReminderOutcome(reminderId, REMINDER_OUTCOMES.DONE);
    invalidateResolution(["wellness-logs", "weight-logs"]);
    showNotice(t("health.todayView.alertLoggedBody", { title: wellnessReminder?.title || t("health.todayView.actionComplete") }));
  };

  // FeedingCountdownCard (and its issue sheet) already saved the food log and showed
  // its own confirmation: only complete this instance. Routing it through
  // handleComplete would pop the "how did it go?" choice and could log the meal twice.
  const handleFeedingLogged = (reminder) => {
    rememberDone(reminder);
    completeReminder(reminder.id);
    markReminderOutcome(reminder.id, REMINDER_OUTCOMES.DONE);
    invalidateResolution([]);
  };

  // A walk was saved (the timer's feedback sheet, or the quick log above): the walk log has no link to the reminder
  // instance, so the instance is also stored as done, like a meal.
  const handleWalkLogged = (reminder) => {
    rememberDone(reminder);
    completeReminder(reminder.id);
    markReminderOutcome(reminder.id, REMINDER_OUTCOMES.DONE);
    queryClient.invalidateQueries({ queryKey: ["health", "walk-logs"] });
    queryClient.invalidateQueries({ queryKey: ["health", "timeline"] });
    invalidateResolution([]);
  };

  // The appointment sheet completed or deleted it: read the list again (the sheet already confirmed it).
  const handleVetAppointmentChanged = () => {
    invalidateResolution(["vet-appointment-reminders"]);
  };

  const handleSomethingOff = (reminder) => {
    setIssueReminder(reminder);
    setIssueModalVisible(true);
  };

  const handleIssueSubmit = async ({ reactionOrIssue, notes }) => {
    if (!issueReminder) return;
    try {
      const saved = await saveMedicalCareLog(issueReminder, {
        status: "issue_reported",
        notes,
        reactionOrIssue,
      });
      completeReminder(issueReminder.id);
      markReminderOutcome(issueReminder.id, REMINDER_OUTCOMES.ISSUE);
      invalidateResolution(["medical-care-logs"]);
      setIssueModalVisible(false);
      setIssueReminder(null);
      showNotice(
        saved?.queued
          ? t("health.todayView.savedOffline", { title: issueReminder.title })
          : t("health.todayView.alertIssueSaved"),
      );
    } catch (err) {
      console.error("[HealthToday] medical care issue save failed", err);
      Alert.alert(t("common.error"), t("common.couldNotSave"));
    }
  };

  const saveMedicalCareLog = async (
    reminder,
    { status, notes, reactionOrIssue },
  ) => {
    // Logs against the instance's scheduled day (givenAt = scheduledAt) so
    // resolution clears exactly that instance — see buildMedicalCareLogPayload.
    const payload = buildMedicalCareLogPayload(reminder, {
      status,
      notes,
      reactionOrIssue,
    });
    const res = await fetch("/api/health/medical-care-logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`Save failed: ${res.statusText}`);
    }
    return res.json();
  };

  const handlePhotoCheckComplete = (reminderId) => {
    // Mark reminder as complete after photo check is saved
    completeReminder(reminderId);
    markReminderOutcome(reminderId, REMINDER_OUTCOMES.DONE);
    invalidateResolution(["photo-checks"]);
  };

  // Skip/dismiss an instance — durably recorded so it doesn't reappear after
  // a restart. Used from the Overdue and Snoozed sections; an active snooze is
  // dropped alongside (the instance is resolved, the snooze means nothing now).
  const handleSkipOverdue = async (reminder) => {
    try {
      await dismiss(reminder);
      clearSnooze(reminder.id);
      markReminderOutcome(reminder.id, REMINDER_OUTCOMES.SKIPPED);
    } catch (err) {
      console.error("[HealthToday] dismiss failed", err);
      Alert.alert(
        t("health.todayView.alertCouldNotSkipTitle"),
        t("health.todayView.alertCouldNotSkipBody"),
      );
    }
  };

  // Close a heads-up: acknowledge ONLY the early heads-up via the `${id}::early`
  // dismissal key. It must NOT complete/log/resolve the reminder — the real
  // instance still surfaces normally at its true event time.
  const handleCloseHeadsUp = async (reminder) => {
    try {
      await dismissEarly(reminder);
    } catch (err) {
      console.error("[HealthToday] heads-up close failed", err);
      Alert.alert(
        t("health.todayView.alertCouldNotDismissTitle"),
        t("health.todayView.alertCouldNotDismissBody"),
      );
    }
  };

  // Edit a heads-up: open the source routine's edit flow. No routine-edit deep-link
  // route exists (creation/edit is in-component modal state owned by RoutinesTab), so
  // route to the Routines screen and pass the routineId for it to auto-open.
  const handleEditHeadsUp = (reminder) => {
    if (!reminder?.routineId) {
      router.push("/(tabs)/more/reminders");
      return;
    }
    router.push({
      pathname: "/(tabs)/more/reminders",
      params: { editRoutineId: String(reminder.routineId) },
    });
  };

  // "Add a note" on a dose already logged (item 2.2): Done today below, or a med row in the bell.
  const [followUpDose, setFollowUpDose] = useState(null);
  const doneToday = buildDoneToday(medicalLogs, { petId: activePetId, now: reminderNowMs });

  // The dose a bell row describes (the alert carried it), for a note when Today no longer lists the instance.
  const bellDose = (reminderId) => {
    const row = (useSocialPetStore.getState?.()?.notifications || []).find(
      (n) => n.reminderId === String(reminderId),
    );
    if (!row || row.routineId == null || !row.scheduledAt) return null;
    const at = new Date(row.scheduledAt).getTime();
    const logged = doneToday.find(
      (d) =>
        String(d.log?.routine_id) === String(row.routineId) &&
        String(d.log?.medical_care_item_id ?? "") === String(row.medicalCareItemId ?? "") &&
        new Date(d.givenAt).getTime() === at,
    );
    if (logged) return doseAsReminder(logged);
    return {
      id: row.reminderId,
      petId: row.petId,
      routineId: row.routineId,
      medicalCareItemId: row.medicalCareItemId,
      careType: row.careType,
      title: row.title,
      scheduledAt: row.scheduledAt,
      type: row.type,
    };
  };

  const handleFollowUpSubmit = async ({ reactionOrIssue, notes }) => {
    const dose = followUpDose;
    if (!dose) return;
    let queuedNote = false;
    try {
      const res = await fetch("/api/health/medical-care-logs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          buildFollowUpPayload(dose, { notes, reaction: reactionOrIssue?.reaction }),
        ),
      });
      if (!res.ok) throw new Error(`Save failed: ${res.statusText}`);
      queuedNote = res.status === 202;
    } catch (err) {
      console.error("[HealthToday] follow-up note save failed", err);
      Alert.alert(t("common.error"), t("common.couldNotSave"));
      throw err; // the sheet stays open to retry
    }
    markReminderOutcome(dose.id, REMINDER_OUTCOMES.NOTE);
    invalidateResolution(["medical-care-logs"]);
    queryClient.invalidateQueries({ queryKey: ["health", "timeline"] });
    setFollowUpDose(null);
    showNotice(
      queuedNote
        ? t("health.todayView.savedOffline", { title: dose.title })
        : t("health.todayView.noteSaved", { title: dose.title }),
    );
  };

  // Edit / delete a note already saved on a dose (TestFlight build 43: "I cannot edit that note or delete it").
  const refreshDoseNotes = () => {
    invalidateResolution(["medical-care-logs"]);
    queryClient.invalidateQueries({ queryKey: ["health", "timeline"] });
  };
  const handleEditNote = async (note, { notes, reaction }) => {
    try {
      const res = await fetch(`/api/health/medical-care-logs?id=${encodeURIComponent(note.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes, reaction }),
      });
      if (!res.ok) throw new Error(`Edit failed: ${res.status}`);
    } catch (err) {
      console.error("[HealthToday] note edit failed", err);
      Alert.alert(t("common.error"), t("common.couldNotSave"));
      throw err; // the sheet stays in edit mode to retry
    }
    refreshDoseNotes();
    showNotice(t("routinesUi.medicalCareIssue.noteUpdated"));
  };
  const handleDeleteNote = async (note) => {
    try {
      const res = await fetch(`/api/health/medical-care-logs?id=${encodeURIComponent(note.id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`Delete failed: ${res.status}`);
    } catch (err) {
      console.error("[HealthToday] note delete failed", err);
      Alert.alert(t("common.error"), t("common.couldNotSave"));
      throw err;
    }
    refreshDoseNotes();
    showNotice(t("routinesUi.medicalCareIssue.noteDeleted"));
  };

  // Meals and walks in "Done today", each with "Agregar nota" (one note per meal / walk: add, edit, delete).
  const doneTodayCare = buildDoneTodayCare(foodLogs, walkLogs, { petId: activePetId, now: reminderNowMs });
  const [careNoteEntry, setCareNoteEntry] = useState(null);
  const liveCareEntry = withLiveCareNote(doneTodayCare, careNoteEntry);
  const careTitle = (entry) => {
    if (!entry) return "";
    if (entry.kind === CARE_KINDS.WALK) {
      return entry.durationMinutes
        ? t("health.todayView.walkTitleMinutes", { minutes: entry.durationMinutes })
        : t("health.todayView.walkTitle");
    }
    const type = String(entry.mealType ?? "").trim();
    if (MEAL_TYPE_KEYS.has(type.toLowerCase())) return t(`trackers.foodWater.mealTypes.${type.toLowerCase()}`);
    return type || t("health.todayView.mealTitle");
  };
  const saveCareNote = async (entry, notes) => {
    const path = entry.kind === CARE_KINDS.WALK ? "walk-logs" : "food-logs";
    try {
      const res = await fetch(`/api/health/${path}?id=${encodeURIComponent(entry.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes }),
      });
      if (!res.ok) throw new Error(`Note save failed: ${res.status}`);
    } catch (err) {
      console.error("[HealthToday] meal/walk note save failed", err);
      Alert.alert(t("common.error"), t("common.couldNotSave"));
      throw err; // the sheet stays open to retry
    }
    queryClient.invalidateQueries({ queryKey: ["health", path] });
    queryClient.invalidateQueries({ queryKey: ["health", "timeline"] });
  };
  const handleCareNoteSave = async (entry, notes) => {
    await saveCareNote(entry, notes);
    showNotice(t("health.todayView.noteSaved", { title: careTitle(entry) }));
  };
  const handleCareNoteDelete = async (entry) => {
    await saveCareNote(entry, null);
    showNotice(t("routinesUi.medicalCareIssue.noteDeleted"));
  };

  const handleSnooze = (reminder) => {
    setSelectedReminder(reminder);
    setSnoozeModalVisible(true);
  };

  const handleSnoozeSelect = (option) => {
    if (selectedReminder) {
      snoozeReminder(selectedReminder.id, option);
      markReminderOutcome(selectedReminder.id, REMINDER_OUTCOMES.SNOOZED, {
        snoozedUntil: useRemindersStore.getState?.()?.snoozes?.[selectedReminder.id] ?? null,
      });
      // "Snoozed · Apoquel": the card moves to Snoozed with its new time, no pop-up to dismiss.
      showNotice(`${t("health.todayView.alertSnoozedTitle")} · ${selectedReminder.title}`);
    }
    setSnoozeModalVisible(false);
    setSelectedReminder(null);
  };

  // A push / bell row about one dog with no reminder (a vet's treatment for Luna): switch Today to that dog, once.
  const handledPetFocusRef = useRef(null);
  useEffect(() => {
    if (focusReminderId || !focusPetId || handledPetFocusRef.current === focusPetId || !pets) return;
    handledPetFocusRef.current = focusPetId;
    const pet = pets.find((p) => String(p.id) === focusPetId);
    if (pet && activePetId !== focusPetId) setCurrentPet(pet.id);
  }, [focusReminderId, focusPetId, pets, activePetId, setCurrentPet]);

  // Open the reminder a push / bell row pointed at (once per id): switch to its dog first, expand Overdue when it lives
  // there, then open its log flow when that flow only asks (a choice, a sheet, a camera); a flow that would save at
  // once is left to the card's own button. Until the dog and its lists have loaded this simply waits for the next
  // render; an id that never shows up (already logged, or the routine is gone) leaves Today as it is.
  useEffect(() => {
    const focusKey = `${focusReminderId}|${focusLogAction ?? ""}|${focusNote ? "note" : ""}`;
    if (!focusReminderId || handledFocusRef.current === focusKey) return;
    if (focusPetId && activePetId !== focusPetId) {
      const pet = (pets || []).find((p) => String(p.id) === focusPetId);
      if (pet) {
        setCurrentPet(pet.id);
        return;
      }
      if (!pets) return; // the dog list is still loading
    }
    if (focusNote) {
      // "Add a note" from a bell row: the dose as Today knows it, or as the alert described it.
      const dose = findFocusReminder(focusReminderId, allReminders) ?? bellDose(focusReminderId);
      if (!dose) return;
      handledFocusRef.current = focusKey;
      setFollowUpDose(dose);
      return;
    }
    const target = findFocusReminder(
      focusReminderId,
      overdueReminders,
      allReminders,
      headsUpReminders,
    );
    if (!target) return;
    handledFocusRef.current = focusKey;
    if (overdueIds.has(target.id)) setOverdueExpanded(true);
    if (focusLogAction) {
      // "Mark given" on the alert: log it now, unless it was already logged (here or by someone else).
      const alreadyDone =
        target.status === "completed" || dismissedKeys?.has?.(target.id);
      const route = routeReminderLog(target, { action: focusLogAction });
      if (!alreadyDone && route.flow !== LOG_FLOWS.MEDICAL_CHOICE && route.flow !== LOG_FLOWS.FEEDING_CHOICE) {
        handleComplete(target, { action: focusLogAction });
      }
      return;
    }
    if (opensOnFocus(routeReminderLog(target).flow)) handleComplete(target);
    // handleComplete is recreated every render, so it is left out of the deps; the key ref guards re-runs.
  }, [focusReminderId, focusPetId, focusLogAction, focusNote, activePetId, pets, overdueReminders, allReminders, headsUpReminders]);

  // Get action icon and label for reminder type
  const getReminderAction = (reminder) => {
    const type = reminder.type;
    switch (type) {
      case REMINDER_TYPES.FEEDING:
        return { icon: CheckCircle, label: t("health.todayView.actionLogFood") };
      case REMINDER_TYPES.WALK:
        return { icon: CheckCircle, label: t("health.todayView.actionWalkDone") };
      case REMINDER_TYPES.MEDICATION:
        return { icon: CheckCircle, label: t("health.todayView.actionMarkGiven") };
      case REMINDER_TYPES.PHOTO_CHECK:
        return { icon: Camera, label: t("health.todayView.actionTakePhoto") };
      case REMINDER_TYPES.GENERAL_CHECK:
        return { icon: CheckCircle, label: t("health.todayView.actionStartCheck") };
      case REMINDER_TYPES.WEIGHT_CHECK:
        return { icon: Scale, label: t("health.todayView.actionLogWeight") };
      case REMINDER_TYPES.WELLNESS_CHECK:
        // Use primary action from reminder metadata
        return {
          icon: CheckCircle,
          label: reminder.primaryAction || t("health.todayView.actionStartCheck"),
        };
      case "vet_appointment":
        return { icon: Eye, label: t("health.todayView.actionViewAppointment") };
      default:
        return { icon: CheckCircle, label: t("health.todayView.actionComplete") };
    }
  };

  // The buttons of a reminder card (Overdue, Snoozed, Next Up). A dose or a meal asks HOW it went right on the card
  // ("Mark given" / "Something was off"), exactly like the Due Soon card: never an OK pop-up (item 2.8).
  const renderCardActions = (reminder, { onSkip, skipLabel } = {}) => {
    // The main action is always brand coral (it took the reminder type's colour, so "Mark given" was sage,
    // QA 2026-12-12 R2-07).
    const color = COLORS.coral;
    const route = routeReminderLog(reminder);
    const choice =
      route.flow === LOG_FLOWS.MEDICAL_CHOICE || route.flow === LOG_FLOWS.FEEDING_CHOICE
        ? route.options
        : null;
    const action = getReminderAction(reminder);
    const ActionIcon = action.icon;
    const primary = choice ? choice[0] : null;
    const secondary = choice ? choice.slice(1) : [];
    const outlined = {
      flex: 1,
      paddingHorizontal: SPACING.md,
      paddingVertical: SPACING.sm + 2,
      borderRadius: RADIUS.control,
      borderWidth: 1.5,
      borderColor: MATERIALS.hairline,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: SPACING.xs,
    };
    const skipButton = onSkip ? (
      <PressableScale
        onPress={() => onSkip(reminder)}
        accessibilityRole="button"
        style={choice ? outlined : { ...outlined, flex: undefined, paddingHorizontal: SPACING.lg - 2 }}
      >
        <X size={15} color={COLORS.mutedBrown} strokeWidth={2.5} />
        <Text style={[TYPE.callout, { flexShrink: 1, fontWeight: "700", color: COLORS.mutedBrown }]}>
          {skipLabel}
        </Text>
      </PressableScale>
    ) : null;
    const primaryButton = (
      <PressableScale
        onPress={() =>
          primary ? handleComplete(reminder, { action: primary.action }) : handleComplete(reminder)
        }
        accessibilityRole="button"
        style={{
          flex: 1,
          backgroundColor: color,
          borderRadius: RADIUS.control,
          paddingVertical: SPACING.sm + 2,
          paddingHorizontal: SPACING.md,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
        }}
      >
        <ActionIcon size={16} color="#FFF" strokeWidth={2.5} />
        <Text style={[TYPE.callout, { flexShrink: 1, fontWeight: "700", color: "#FFF" }]}>
          {primary ? primary.label : action.label}
        </Text>
      </PressableScale>
    );
    if (!choice) {
      return (
        <View style={{ flexDirection: "row", gap: SPACING.sm }}>
          {primaryButton}
          {skipButton}
        </View>
      );
    }
    return (
      <View style={{ gap: SPACING.sm }}>
        <View style={{ flexDirection: "row" }}>{primaryButton}</View>
        <View style={{ flexDirection: "row", gap: SPACING.sm }}>
          {secondary.map((option) => (
            <PressableScale
              key={option.action}
              onPress={() => handleComplete(reminder, { action: option.action })}
              accessibilityRole="button"
              style={outlined}
            >
              {/* One line next to Skip: "Something was off" wrapped onto two on a 360 dp phone (R2-20). */}
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[TYPE.callout, { flexShrink: 1, fontWeight: "700", color: COLORS.warmBrown }]}
              >
                {option.label}
              </Text>
            </PressableScale>
          ))}
          {skipButton}
        </View>
      </View>
    );
  };

  // Helper to render the correct countdown card based on reminder type
  const renderCountdownCard = (reminder) => {
    if (reminder.type === REMINDER_TYPES.FEEDING) {
      return (
        <FeedingCountdownCard
          key={reminder.id}
          reminder={reminder}
          onComplete={handleFeedingLogged}
          onSnooze={handleSnooze}
        />
      );
    } else if (reminder.type === REMINDER_TYPES.WALK) {
      return (
        <WalkCountdownCard
          key={reminder.id}
          reminder={reminder}
          onComplete={handleComplete}
          onLogged={handleWalkLogged}
          onSnooze={handleSnooze}
        />
      );
    } else if (reminder.type === "vet_appointment") {
      return (
        <VetAppointmentCountdownCard
          key={reminder.id}
          reminder={reminder}
          onComplete={handleVetAppointmentChanged}
          onSnooze={handleSnooze}
        />
      );
    } else {
      return (
        <CountdownCard
          key={reminder.id}
          reminder={reminder}
          onComplete={handleComplete}
          onSnooze={handleSnooze}
          onSomethingOff={handleSomethingOff}
        />
      );
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <RefreshableScrollView
        refetch={handleRefresh}
        contentContainerStyle={{ padding: SPACING.lg, paddingBottom: Math.max(80, bottomClearance + SPACING.xl) }}
        showsVerticalScrollIndicator={false}
      >
        {/* Section Title */}
        <View style={{ marginBottom: SPACING.xl }}>
          <Text style={[TYPE.title2, { color: COLORS.warmBrown, marginBottom: SPACING.xs }]}>
            {t("health.todayView.title")}
          </Text>
          <Text style={[TYPE.callout, { color: COLORS.mutedBrown }]}>
            {/* The app-wide date locale (es-AR / en-GB), like every other date: i18n.language ("en") gave US order. */}
            {formatLocalDate(new Date(), {
              weekday: "long",
              month: "long",
              day: "numeric",
              year: undefined,
            })}
          </Text>
        </View>

        {/* Reminders first (TestFlight 1.0.7, item 2.3): what is due now is the reason to open Health. */}
        {/* Overdue — past-due persistent items, distinct + above everything else */}
        {overdueReminders.length > 0 && (
          <View style={{ marginBottom: SPACING.xxl }}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: isOverdueExpanded }}
              onPress={() => setOverdueExpanded(!isOverdueExpanded)}
              activeOpacity={0.7}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: SPACING.md,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <AlertCircle
                  size={18}
                  color={COLORS.coral}
                  style={{ marginRight: SPACING.sm }}
                />
                <Text style={[TYPE.headline, { flexShrink: 1, color: COLORS.coral }]}>
                  {t("health.todayView.overdue", { count: overdueReminders.length })}
                </Text>
              </View>
              {isOverdueExpanded ? (
                <ChevronDown size={20} color={COLORS.coral} />
              ) : (
                <ChevronRight size={20} color={COLORS.coral} />
              )}
            </TouchableOpacity>

            {isOverdueExpanded && (
              <View style={{ gap: SPACING.sm + 2 }}>
                {overdueReminders.map((reminder) => {
                const config = REMINDER_TYPE_CONFIG[reminder.type];

                return (
                  <Card
                    key={reminder.id}
                    level="none"
                    radius={RADIUS.card}
                    borderColor={COLORS.coral + "55"}
                    style={{ padding: SPACING.lg - 2, borderWidth: 1.5 }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        marginBottom: SPACING.sm + 2,
                      }}
                    >
                      <Text style={{ fontSize: 22, marginRight: SPACING.md }}>
                        {config?.icon || "📌"}
                      </Text>
                      <View style={{ flex: 1 }}>
                        <Text style={[TYPE.headline, { color: COLORS.warmBrown, marginBottom: 2 }]}>
                          {reminder.title}
                        </Text>
                        <Text style={[TYPE.footnote, { color: COLORS.coral, fontWeight: "700" }]}>
                          {formatScheduledTime(
                            reminder.scheduledAt ?? reminder.nextTriggerAt,
                            reminderNowMs,
                          )}
                        </Text>
                      </View>
                    </View>

                    {renderCardActions(reminder, {
                      onSkip: handleSkipOverdue,
                      skipLabel: t("health.todayView.skip"),
                    })}
                  </Card>
                );
              })}
            </View>
            )}
          </View>
        )}

        {/* Snoozed — actively snoozed items keep a visible home so they can be
            logged/skipped during the snooze window instead of disappearing */}
        {snoozedReminders.length > 0 && (
          <View style={{ marginBottom: SPACING.xxl }}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: isSnoozedExpanded }}
              onPress={() => setSnoozedExpanded(!isSnoozedExpanded)}
              activeOpacity={0.7}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: SPACING.md,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Clock
                  size={18}
                  color={COLORS.terracotta}
                  style={{ marginRight: SPACING.sm }}
                />
                <Text style={[TYPE.headline, { flexShrink: 1, color: COLORS.terracotta }]}>
                  {t("health.todayView.snoozed", { count: snoozedReminders.length })}
                </Text>
              </View>
              {isSnoozedExpanded ? (
                <ChevronDown size={20} color={COLORS.terracotta} />
              ) : (
                <ChevronRight size={20} color={COLORS.terracotta} />
              )}
            </TouchableOpacity>

            {isSnoozedExpanded && (
              <View style={{ gap: SPACING.sm + 2 }}>
                {snoozedReminders.map((reminder) => {
                  const config = REMINDER_TYPE_CONFIG[reminder.type];

                  return (
                    <Card
                      key={reminder.id}
                      level="none"
                      radius={RADIUS.card}
                      borderColor={COLORS.terracotta + "55"}
                      style={{ padding: SPACING.lg - 2, borderWidth: 1.5 }}
                    >
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          marginBottom: SPACING.sm + 2,
                        }}
                      >
                        <Text style={{ fontSize: 22, marginRight: SPACING.md }}>
                          {config?.icon || "📌"}
                        </Text>
                        <View style={{ flex: 1 }}>
                          <Text style={[TYPE.headline, { color: COLORS.warmBrown, marginBottom: 2 }]}>
                            {reminder.title}
                          </Text>
                          <Text style={[TYPE.footnote, { color: COLORS.terracotta, fontWeight: "700" }]}>
                            {t("health.todayView.snoozedUntil", {
                              scheduled: formatScheduledTime(
                                reminder.scheduledAt ?? reminder.nextTriggerAt,
                                reminderNowMs,
                              ),
                              until: formatScheduledTime(
                                reminder.snoozedUntil,
                                reminderNowMs,
                              ),
                            })}
                          </Text>
                        </View>
                      </View>

                      {renderCardActions(reminder, {
                        onSkip: handleSkipOverdue,
                        skipLabel: t("healthUi.healthToday.skip"),
                      })}
                    </Card>
                  );
                })}
              </View>
            )}
          </View>
        )}

        {/* Time-Sensitive Countdown Cards */}
        {timeSensitiveReminders.length > 0 && (
          <View style={{ marginBottom: SPACING.xxl }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginBottom: SPACING.md,
              }}
            >
              <AlertCircle size={18} color={COLORS.coral} style={{ marginRight: SPACING.sm }} />
              <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
                {t("health.todayView.dueSoon")}
              </Text>
              <View
                style={{
                  backgroundColor: COLORS.coral,
                  borderRadius: RADIUS.chip,
                  paddingHorizontal: SPACING.sm,
                  paddingVertical: 2,
                  marginLeft: SPACING.sm,
                }}
              >
                <Text style={[TYPE.caption, { color: "#FFF", letterSpacing: 0 }]}>
                  {timeSensitiveReminders.length}
                </Text>
              </View>
            </View>
            {timeSensitiveReminders.slice(0, 2).map(renderCountdownCard)}
          </View>
        )}

        {/* Upcoming — heads-up for early (lead-time) reminders. Distinct, NON-actionable
            cards covering the whole early window, regardless of the 6h Next Up horizon. */}
        {headsUpReminders.length > 0 && (
          <View style={{ marginBottom: SPACING.xxl }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginBottom: SPACING.md,
              }}
            >
              <Bell size={18} color={COLORS.terracotta} style={{ marginRight: SPACING.sm }} />
              <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
                {t("health.todayView.upcoming")}
              </Text>
              <View
                style={{
                  backgroundColor: COLORS.terracotta,
                  borderRadius: RADIUS.chip,
                  paddingHorizontal: SPACING.sm,
                  paddingVertical: 2,
                  marginLeft: SPACING.sm,
                }}
              >
                <Text style={[TYPE.caption, { color: "#FFF", letterSpacing: 0 }]}>
                  {headsUpReminders.length}
                </Text>
              </View>
            </View>

            <View style={{ gap: SPACING.sm + 2 }}>
              {headsUpReminders.map((reminder) => (
                <HeadsUpReminderCard
                  key={reminder.id}
                  reminder={reminder}
                  now={reminderNowMs}
                  onClose={handleCloseHeadsUp}
                  onEdit={handleEditHeadsUp}
                />
              ))}
            </View>
          </View>
        )}

        {/* Next Up - Actionable Reminders */}
        {nextUpReminders.length > 0 && (
          <View style={{ marginBottom: SPACING.xxl }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: SPACING.md,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Calendar
                  size={18}
                  color={COLORS.terracotta}
                  style={{ marginRight: SPACING.sm }}
                />
                <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
                  {t("health.todayView.nextUp")}
                </Text>
              </View>
              <PressableScale
                onPress={() => router.push("/(tabs)/more/reminders")}
                accessibilityRole="button"
                // The text link alone was ~18pt tall; 44pt target.
                hitSlop={{ top: 13, bottom: 13, left: 8, right: 8 }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACING.xs,
                }}
              >
                <Text style={[TYPE.subhead, { flexShrink: 1, color: COLORS.terracotta }]}>
                  {t("health.todayView.manageRoutines")}
                </Text>
                <ChevronRight size={14} color={COLORS.terracotta} />
              </PressableScale>
            </View>

            <View style={{ gap: SPACING.sm + 2 }}>
              {nextUpReminders.map((reminder) => {
                const config = REMINDER_TYPE_CONFIG[reminder.type];
                // Scheduled clock time first (the card's anchor), relative
                // countdown as secondary context.
                const scheduledDisplay = formatScheduledTime(
                  reminder.scheduledAt ?? reminder.nextTriggerAt,
                  reminderNowMs,
                );
                const relativeDisplay = getTimeDisplay(reminder);
                const timeDisplay = scheduledDisplay
                  ? `${scheduledDisplay} · ${relativeDisplay}`
                  : relativeDisplay;

                return (
                  <Card
                    key={reminder.id}
                    level="sm"
                    radius={RADIUS.card}
                    borderColor={(config?.color || COLORS.sage) + "40"}
                    style={{ padding: SPACING.lg - 2, borderWidth: 1.5 }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        marginBottom: SPACING.sm + 2,
                      }}
                    >
                      <Text style={{ fontSize: 22, marginRight: SPACING.md }}>
                        {config?.icon || "📌"}
                      </Text>
                      <View style={{ flex: 1 }}>
                        <Text style={[TYPE.headline, { color: COLORS.warmBrown, marginBottom: 2 }]}>
                          {reminder.title}
                        </Text>
                        <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, fontWeight: "600" }]}>
                          {timeDisplay}
                        </Text>
                      </View>
                    </View>

                    {renderCardActions(reminder)}
                  </Card>
                );
              })}
            </View>
          </View>
        )}

        {/* Empty State for Next Up — don't show "All clear" while the reminder
            sources are still loading, since that would misreport overdue items
            that just haven't arrived yet. */}
        {!remindersLoading &&
          nextUpReminders.length === 0 &&
          timeSensitiveReminders.length === 0 &&
          overdueReminders.length === 0 &&
          snoozedReminders.length === 0 &&
          headsUpReminders.length === 0 && (
          <View style={{ marginBottom: SPACING.xxl }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: SPACING.md,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Calendar
                  size={18}
                  color={COLORS.terracotta}
                  style={{ marginRight: SPACING.sm }}
                />
                <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
                  {t("health.todayView.nextUp")}
                </Text>
              </View>
              <PressableScale
                onPress={() => router.push("/(tabs)/more/reminders")}
                accessibilityRole="button"
                // The text link alone was ~18pt tall; 44pt target.
                hitSlop={{ top: 13, bottom: 13, left: 8, right: 8 }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACING.xs,
                }}
              >
                <Text style={[TYPE.subhead, { flexShrink: 1, color: COLORS.terracotta }]}>
                  {t("health.todayView.manageRoutines")}
                </Text>
                <ChevronRight size={14} color={COLORS.terracotta} />
              </PressableScale>
            </View>

            <Card
              level="none"
              radius={RADIUS.card}
              color={MATERIALS.surfaceSunken}
              borderColor={MATERIALS.hairline}
              style={{ padding: SPACING.xl, alignItems: "center" }}
            >
              <Text style={{ fontSize: 40, marginBottom: SPACING.sm }}>📅</Text>
              <Text style={[TYPE.callout, { fontWeight: "600", color: COLORS.warmBrown, marginBottom: SPACING.xs }]}>
                {t("health.todayView.allClear")}
              </Text>
              <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, textAlign: "center", fontWeight: "500" }]}>
                {t("health.todayView.allClearHint")}
              </Text>
            </Card>
          </View>
        )}

        {/* Done today — the doses already logged today, each with "Add a note" for what happened after (item 2.2:
            "all good", then he threw up 10 minutes later). */}
        {(doneToday.length > 0 || doneTodayCare.length > 0) && (
          <View style={{ marginBottom: SPACING.xxl }} testID="today-done-section">
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginBottom: SPACING.xs,
              }}
            >
              <CheckCircle size={18} color={COLORS.sage} style={{ marginRight: SPACING.sm }} />
              <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
                {t("health.todayView.doneToday")}
              </Text>
            </View>
            <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginBottom: SPACING.md }]}>
              {t("health.todayView.doneTodayHint")}
            </Text>
            <View style={{ gap: SPACING.sm }}>
              {doneToday.map((entry) => {
                const lastNote = entry.notes[entry.notes.length - 1];
                return (
                  <Card
                    key={entry.key}
                    level="none"
                    radius={RADIUS.card}
                    borderColor={MATERIALS.hairline}
                    style={{ padding: SPACING.md + 2, borderWidth: 1 }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md }}>
                      <Text style={{ fontSize: 20 }}>
                        {REMINDER_TYPE_CONFIG[REMINDER_TYPES.MEDICAL_CARE]?.icon || "💊"}
                      </Text>
                      <View style={{ flex: 1 }}>
                        <Text style={[TYPE.callout, { fontWeight: "700", color: COLORS.warmBrown }]}>
                          {entry.title}
                        </Text>
                        <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>
                          {t(
                            entry.status === "issue_reported"
                              ? "health.todayView.doneIssueAt"
                              : "health.todayView.doneGivenAt",
                            { time: formatLocalTime(entry.givenAt, { hour: "2-digit", minute: "2-digit" }) },
                          )}
                        </Text>
                        {lastNote?.text ? (
                          <Text
                            style={[TYPE.footnote, { color: COLORS.warmBrown, marginTop: 2 }]}
                            numberOfLines={2}
                          >
                            {t("health.todayView.doneNote", { note: lastNote.text })}
                          </Text>
                        ) : null}
                      </View>
                      <PressableScale
                        onPress={() => setFollowUpDose(doseAsReminder(entry))}
                        accessibilityRole="button"
                        accessibilityLabel={t("health.todayView.addNoteA11y", { title: entry.title })}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={{
                          paddingHorizontal: SPACING.md,
                          paddingVertical: SPACING.sm,
                          borderRadius: RADIUS.control,
                          borderWidth: 1.5,
                          borderColor: COLORS.coral,
                        }}
                      >
                        <Text style={[TYPE.footnote, { fontWeight: "700", color: COLORS.coral }]}>
                          {t("health.todayView.addNote")}
                        </Text>
                      </PressableScale>
                    </View>
                  </Card>
                );
              })}
              {doneTodayCare.map((entry) => {
                const title = careTitle(entry);
                const time = formatLocalTime(entry.at, { hour: "2-digit", minute: "2-digit" });
                return (
                  <Card
                    key={entry.key}
                    testID={`today-done-care-${entry.key}`}
                    level="none"
                    radius={RADIUS.card}
                    borderColor={MATERIALS.hairline}
                    style={{ padding: SPACING.md + 2, borderWidth: 1 }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md }}>
                      <Text style={{ fontSize: 20 }}>
                        {REMINDER_TYPE_CONFIG[entry.kind === CARE_KINDS.WALK ? REMINDER_TYPES.WALK : REMINDER_TYPES.FEEDING]
                          ?.icon || (entry.kind === CARE_KINDS.WALK ? "🦮" : "🍽️")}
                      </Text>
                      <View style={{ flex: 1 }}>
                        <Text style={[TYPE.callout, { fontWeight: "700", color: COLORS.warmBrown }]}>{title}</Text>
                        <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>
                          {t(entry.kind === CARE_KINDS.WALK ? "health.todayView.doneWalkedAt" : "health.todayView.doneAteAt", { time })}
                        </Text>
                        {entry.note ? (
                          <Text style={[TYPE.footnote, { color: COLORS.warmBrown, marginTop: 2 }]} numberOfLines={2}>
                            {t("health.todayView.doneNote", { note: entry.note })}
                          </Text>
                        ) : null}
                      </View>
                      <PressableScale
                        testID={`today-done-care-note-${entry.key}`}
                        onPress={() => setCareNoteEntry(entry)}
                        accessibilityRole="button"
                        accessibilityLabel={t(entry.note ? "health.todayView.viewNoteA11y" : "health.todayView.addNoteA11y", { title })}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={{
                          paddingHorizontal: SPACING.md,
                          paddingVertical: SPACING.sm,
                          borderRadius: RADIUS.control,
                          borderWidth: 1.5,
                          borderColor: COLORS.coral,
                        }}
                      >
                        <Text style={[TYPE.footnote, { fontWeight: "700", color: COLORS.coral }]}>
                          {t(entry.note ? "health.todayView.viewNote" : "health.todayView.addNote")}
                        </Text>
                      </PressableScale>
                    </View>
                  </Card>
                );
              })}
            </View>
          </View>
        )}

        {/* Treatments a vet sent, waiting for an answer (and a warning while the phone can't ring for one) */}
        <CarePlansSection currentPetId={currentPet?.id} />

        {/* Care Ring — the daily "Rex's Day" habit (E1), derived over existing logs */}
        {currentPet?.id != null && (
          <View style={{ marginBottom: SPACING.xxl }}>
            <CareRingCard
              petId={currentPet.id}
              petName={currentPet.name}
              species={currentPet.species}
              onPressSegment={(seg) =>
                router.push(seg === "moment" ? "/(tabs)" : "/(tabs)/health")
              }
            />
            {/* Estrus/heat-cycle tracking — shown only for an eligible pet with a logged cycle */}
            <View style={{ marginTop: SPACING.lg }}>
              <ReproductiveCycleCard />
            </View>
            {/* Activity insight — a positive, behavioral reward (E9) */}
            <View style={{ marginTop: SPACING.lg }}>
              <ActivityInsightCard petId={currentPet.id} petName={currentPet.name} />
            </View>
            {/* Pack streaks — shared flame with a dog friend (E7) */}
            <View style={{ marginTop: SPACING.lg }}>
              <PackStreaksCard petId={currentPet.id} />
            </View>
            {/* Care-effort leagues — density-gated, empty-safe (E8) */}
            <View style={{ marginTop: SPACING.lg }}>
              <LeaderboardCard petId={currentPet.id} />
            </View>
            {/* Vet-Summary readiness + monthly care recap — positive payoff loop (E10) */}
            <View style={{ marginTop: SPACING.lg }}>
              <VetSummaryReadinessCard petId={currentPet.id} petName={currentPet.name} />
            </View>
          </View>
        )}

        {/* Snooze Modal */}
        <SnoozeModal
          visible={snoozeModalVisible}
          reminder={selectedReminder}
          onClose={() => {
            setSnoozeModalVisible(false);
            setSelectedReminder(null);
          }}
          onSelect={handleSnoozeSelect}
        />

        {/* Photo Check Capture Modal */}
        <PhotoCheckCaptureModal
          visible={photoCheckModalVisible}
          onClose={() => {
            setPhotoCheckModalVisible(false);
            setPhotoCheckReminder(null);
          }}
          bodyArea={photoCheckReminder?.relatedBodyArea || "other"}
          reminderId={photoCheckReminder?.id}
          onComplete={handlePhotoCheckComplete}
        />

        {/* Medical Care Issue Modal */}
        <MedicalCareIssueModal
          visible={issueModalVisible}
          reminder={issueReminder}
          onClose={() => {
            setIssueModalVisible(false);
            setIssueReminder(null);
          }}
          onSubmit={handleIssueSubmit}
        />

        {/* "Add a note" on a dose already logged (Done today, or a med row in the bell) */}
        <MedicalCareIssueModal
          visible={!!followUpDose}
          reminder={withLiveNotes(doneToday, followUpDose)}
          followUp
          onEditNote={handleEditNote}
          onDeleteNote={handleDeleteNote}
          onClose={() => setFollowUpDose(null)}
          onSubmit={handleFollowUpSubmit}
        />

        {/* "Agregar nota" on a meal or walk in Done today, with the earlier notes on the same meal / walks */}
        <CareNoteSheet
          visible={!!careNoteEntry}
          entry={liveCareEntry}
          title={careTitle(liveCareEntry)}
          history={careNoteHistory(liveCareEntry, foodLogs, walkLogs, { petId: activePetId })}
          onSave={handleCareNoteSave}
          onDelete={handleCareNoteDelete}
          onClose={() => setCareNoteEntry(null)}
        />

        {/* Wellness Check Log Modal (config-driven, all check types) */}
        <WellnessLogModal
          visible={!!wellnessReminder}
          reminder={wellnessReminder}
          onClose={() => setWellnessReminder(null)}
          onSaved={handleWellnessSaved}
        />

        {/* Feeding Issue Modal (saves its own food log; completes only on save) */}
        <FeedingIssueModal
          visible={!!feedingIssueReminder}
          reminder={feedingIssueReminder}
          petName={currentPet?.name}
          onClose={() => setFeedingIssueReminder(null)}
          onSaved={() => {
            if (feedingIssueReminder) handleFeedingLogged(feedingIssueReminder);
            setFeedingIssueReminder(null);
          }}
        />

        {/* Appointment summary ("Ver turno" on an Overdue vet appointment) */}
        <VetAppointmentDetailModal
          visible={!!detailAppointment}
          appointment={detailAppointment}
          onClose={() => setDetailAppointment(null)}
          onComplete={handleVetAppointmentChanged}
        />
      </RefreshableScrollView>
      <InlineNotice notice={notice} testID="today-notice" bottom={bottomClearance + SPACING.lg} />
    </View>
  );
}
