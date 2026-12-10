import React, { useState, useEffect, useCallback } from "react";
import useSingleFlight from "@/hooks/useSingleFlight";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
} from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Plus, ChevronDown, ChevronRight } from "lucide-react-native";
import useBottomClearance from "@/hooks/useBottomClearance";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import useRoutinesStore from "@/store/routinesStore";
import { ROUTINE_TYPES, ROUTINE_TYPE_CONFIG } from "@/data/routinesData";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { usePetPermissions } from "@/hooks/usePetPermissions";
import InlineNotice, { useInlineNotice } from "@/components/ui/InlineNotice";
import RoutineCard from "./RoutineCard";
import RoutineTypeSelector from "./RoutineTypeSelector";
import FeedingRoutineModal from "./FeedingRoutineModal";
import WalkRoutineModal from "./WalkRoutineModal";
import MedicationRoutineModal from "./MedicationRoutineModal";
import PhotoCheckRoutineModal from "./PhotoCheckRoutineModal";
import PreventiveCareRoutineModal from "./PreventiveCareRoutineModal";
import VaccineRoutineModal from "./VaccineRoutineModal";
import VetAppointmentRoutineModal from "./VetAppointmentRoutineModal";
import MedicalCareRoutineModal from "./MedicalCareRoutineModal";
import WellnessCheckRoutineModal from "./WellnessCheckRoutineModal";
import { trackFunnel, trackFeature, trackTap } from "@/telemetry/track";
import { routinesQueryKey } from "@/utils/routinesQuery";
import { isRoutineEmpty } from "@/utils/routineShape";
import { groupRoutinesByCategory, splitPastRoutines } from "./routineGroups";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { useFormTelemetry } from "@/telemetry/useFormTelemetry";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  peach: COLORS.peach,
  terracotta: COLORS.terracotta,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
  sage: COLORS.sage,
  sand: COLORS.sand,
};

// The round "+" add button and its gap above the tab bar / home indicator.
const FAB_SIZE = 56;
const FAB_GAP = 16;

export default function RoutinesTab({ editRoutineId } = {}) {
  const bottomClearance = useBottomClearance();
  const { t } = useTranslation();
  const { data: currentPet, isLoading: petLoading } = useCurrentPet();
  // A caregiver on a shared dog SEES the routines (feeding, meds) but cannot create, edit, pause or delete them.
  const { can } = usePetPermissions();
  const canEditRoutines = can("editRoutines");
  const queryClient = useQueryClient();
  const {
    routines,
    addRoutine,
    updateRoutine,
    deleteRoutine,
    removeRoutineItem,
    toggleRoutineActive,
    loadRoutines,
    loading,
  } = useRoutinesStore();

  // After an edit / toggle clears this routine's `${id}::early` acks server-side,
  // refetch the dismissals query so Health → Today re-derives heads-up without
  // the stale keys (the cleared occurrences surface again in their early window).
  // A short confirmation after a save or delete. It used to be a pop-up the person had to dismiss with OK after every
  // single save (an extra tap on the core flow); the sheet closing and the card updating already show it worked.
  const [notice, showNotice] = useInlineNotice();

  const invalidateDismissals = useCallback(() => {
    if (currentPet?.id != null) {
      queryClient.invalidateQueries({
        queryKey: ["reminder-dismissals", currentPet.id],
      });
    }
  }, [currentPet?.id, queryClient]);

  // The Home "Getting started" card derives its "Set your first reminder" item
  // from the shared ["routines", petId] query (useHasReminder), which
  // has a 30s staleTime. Creating/deleting a routine here must refresh it so the
  // checklist item ticks (or un-ticks) without waiting out the stale window.
  const invalidateRoutinesExist = useCallback(() => {
    if (currentPet?.id != null) {
      queryClient.invalidateQueries({
        queryKey: routinesQueryKey(currentPet.id),
      });
    }
  }, [currentPet?.id, queryClient]);

  const [typeSelectorVisible, setTypeSelectorVisible] = useState(false);
  // Which category sections the person opened / closed (missing → the default in isGroupOpen).
  const [openGroups, setOpenGroups] = useState({});
  // "Past routines" (finished courses, past appointments) start closed at the bottom of the list.
  const [pastOpen, setPastOpen] = useState(false);
  const [selectedType, setSelectedType] = useState(null);
  const [editingRoutine, setEditingRoutine] = useState(null);
  const [loadedPetId, setLoadedPetId] = useState(null);
  // Tracks which deep-link editRoutineId we've already auto-opened, so the edit
  // modal opens once (not on every render) and re-opens if the param changes.
  const [handledEditRoutineId, setHandledEditRoutineId] = useState(null);

  // Anonymous telemetry (additive): routines funnel + the routine form (view / complete / abandon / error).
  const formTelemetry = useFormTelemetry("routine", { active: selectedType !== null });
  useEffect(() => {
    trackFunnel("routines", "routines_open");
  }, []);
  useEffect(() => {
    if (selectedType !== null && !editingRoutine) {
      trackFunnel("routines", "routine_form_open");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedType]);

  // Load routines when pet is available
  useEffect(() => {
    if (currentPet?.id && currentPet.id !== loadedPetId) {
      console.log("[RoutinesTab] Loading routines for pet:", currentPet.id);
      loadRoutines(currentPet.id);
      setLoadedPetId(currentPet.id);
    }
  }, [currentPet?.id, loadedPetId, loadRoutines]);

  // Filter out empty and deleted routines
  const validRoutines = routines.filter((routine) => {
    // Filter deleted routines (should already be filtered by backend, but double-check)
    if (routine.deletedAt || routine.deleted_at) {
      console.log("[RoutinesTab] Filtering deleted routine:", routine.id);
      return false;
    }

    // A routine with no active items renders no card (RoutineCard uses the same predicate). Counting it left a
    // "Wellness check · 1 routine" section that opened to nothing (TestFlight 1.0.7, Mango).
    if (isRoutineEmpty(routine)) {
      console.log("[RoutinesTab] Filtering empty routine:", routine.id);
      return false;
    }

    return true;
  });

  const handleEdit = (routine) => {
    setEditingRoutine(routine);

    // Map legacy types to new grouped types. A legacy MEDICATION routine (e.g. Mango's "Apoquel") keeps its details in
    // medication_details, not in a care-items list, so the Medical Care editor opened it as "No medical care added
    // yet" (TestFlight 1.0.7). It opens in its own Medication editor, which reads and saves exactly those fields.
    let displayType = routine.type;
    if (
      routine.type === ROUTINE_TYPES.VACCINE ||
      routine.type === ROUTINE_TYPES.PREVENTIVE
    ) {
      displayType = ROUTINE_TYPES.MEDICAL_CARE;
    } else if (
      routine.type === ROUTINE_TYPES.GENERAL_CHECK ||
      routine.type === ROUTINE_TYPES.WEIGHT_CHECK
    ) {
      displayType = ROUTINE_TYPES.WELLNESS_CHECK;
    }

    setSelectedType(displayType);
  };

  // Deep-link auto-open (Health → Today heads-up "Edit"): once the routines are
  // loaded, open the matching routine's edit flow exactly once per param value.
  useEffect(() => {
    if (!editRoutineId || handledEditRoutineId === editRoutineId) return;
    const match = routines.find((r) => String(r.id) === String(editRoutineId));
    if (match) {
      handleEdit(match);
      setHandledEditRoutineId(editRoutineId);
    }
  }, [editRoutineId, handledEditRoutineId, routines]);

  const handleToggle = async (id) => {
    try {
      await toggleRoutineActive(id);
      invalidateDismissals();
    } catch (error) {
      console.error("[RoutinesTab] Error toggling routine:", error);
      Alert.alert(t("routines.errors.updateFailed"));
    }
  };

  const handleCreateRoutine = () => {
    trackTap("routine_add");
    setEditingRoutine(null);
    setTypeSelectorVisible(true);
  };

  // Pull-to-refresh: reload the active pet's routines from the server.
  const handleRefresh = useCallback(async () => {
    if (currentPet?.id != null) {
      await loadRoutines(currentPet.id);
    }
  }, [currentPet?.id, loadRoutines]);

  const handleSelectType = (type) => {
    setSelectedType(type);
  };

  // A second tap on Save while the first is still awaiting the server used to create a DUPLICATE
  // routine (the modal only closes after the await). The lock is a ref so it survives re-renders.
  const runSingleFlight = useSingleFlight();
  const handleSaveRoutine = (routine) => runSingleFlight(() => saveRoutine(routine));
  const saveRoutine = async (routine) => {
    try {
      // Ensure petId is set to current pet
      const routineToSave = {
        ...routine,
        petId: currentPet?.id || routine.petId,
      };

      if (editingRoutine) {
        await updateRoutine(routineToSave.id, routineToSave);
        invalidateDismissals();
        showNotice(t("routines.toast.saved"));
      } else {
        await addRoutine(routineToSave);
        invalidateRoutinesExist(); // tick Home's "Set your first reminder" item
        showNotice(t("routines.toast.created"));
      }
      formTelemetry.complete();
      trackFunnel("routines", "routine_saved");
      trackFeature("routine");
      setSelectedType(null);
      setEditingRoutine(null);
    } catch (error) {
      console.error("[RoutinesTab] Error saving routine:", error);
      formTelemetry.error();
      Alert.alert(t("routines.errors.saveFailed"));
    }
  };

  const handleDelete = async (routineId) => {
    console.log("[RoutinesTab] handleDelete called", { routineId });
    try {
      // The store soft-deletes, clears future reminders + `::early` acks, and
      // refetches (awaited in that order) — so no extra refetch is needed here.
      await deleteRoutine(routineId);
      // The early-ack clear happened server-side; refresh the dismissals query so
      // Health → Today re-derives without the now-deleted routine's stale keys.
      invalidateDismissals();
      // If that was the last routine, Home's "Set your first reminder" item must
      // un-tick — refresh the existence query.
      invalidateRoutinesExist();
      showNotice(t("routines.toast.deleted"));
    } catch (error) {
      console.error("[RoutinesTab] Error deleting routine:", error);
      Alert.alert(t("routines.errors.deleteFailed"));
    }
  };

  // Trash on ONE item inside a saved routine (care item, check, walk, meal): persisted immediately,
  // not on the form's final Save (night run 2026-12-02, PR 3). Returns what happened so the form can
  // drop the row only once the server agreed; on failure the row stays and a friendly message shows.
  // The last item deletes the whole routine exactly like the card's "Delete Routine".
  const ITEM_REMOVED_TOAST = {
    medical_care: "routines.toast.careItemRemoved",
    wellness_check: "wellnessCheck.checkRemoved",
    walk: "walkRoutine.walkDeleted",
    feeding: "routines.toast.mealRemoved",
  };
  const handleDeleteItem = async ({ routineId, type, itemId, index, checkType }) => {
    if (routineId == null) return { ok: true, status: "notStored" };
    try {
      const status = await removeRoutineItem(routineId, { type, itemId, index, checkType });
      if (status === "notStored") return { ok: true, status };
      invalidateDismissals();
      if (status === "deletedRoutine") {
        invalidateRoutinesExist(); // Home's "Set your first reminder" may un-tick
        closeAllModals();
        showNotice(t("routines.toast.deleted"));
      } else {
        Alert.alert(t(ITEM_REMOVED_TOAST[type] || "routines.toast.saved"));
      }
      return { ok: true, status };
    } catch (error) {
      console.error("[RoutinesTab] Error removing routine item:", error);
      Alert.alert(t("common.couldNotSave"));
      return { ok: false };
    }
  };

  const closeAllModals = () => {
    setSelectedType(null);
    setEditingRoutine(null);
  };

  // Finished routines (an end date or appointment date before today) leave the active list and sit at the bottom
  // under "Past routines", so the list only shows what is still running (Tats, 2026-12-10).
  const { current: currentRoutines, past: pastRoutines } = splitPastRoutines(validRoutines, getLocalPostDateString());
  const hasAnyRoutines = currentRoutines.length > 0;
  // One collapsible section per category (TestFlight 1.0.7). Sections start closed so the screen reads as a short
  // list of categories; with a single category there is nothing to scan, so it starts open. Inside each one the
  // active routines come first, then the paused ones.
  const routineGroups = groupRoutinesByCategory(currentRoutines);
  const isGroupOpen = (category) => openGroups[category] ?? routineGroups.length === 1;
  const toggleGroup = (category) =>
    setOpenGroups((prev) => ({ ...prev, [category]: !isGroupOpen(category) }));
  // With 0 routines the empty state has its own "Create first routine" button.
  const showFab = hasAnyRoutines && canEditRoutines;
  const petName = currentPet?.name || t("healthDataUi.yourPetLower");

  // Show loading spinner while loading routines
  if (
    petLoading ||
    (loading && validRoutines.length === 0 && routines.length === 0)
  ) {
    return (
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
        <ActivityIndicator size="large" color={C.coral} />
        <Text style={{ marginTop: 12, fontSize: 14, color: C.mutedBrown }}>
          {t("routinesUi.routinesTab.loadingRoutines")}
        </Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <RefreshableScrollView
        refetch={handleRefresh}
        style={{ flex: 1 }}
        // When the "+" button shows, keep room for it so it never covers the last card.
        contentContainerStyle={{
          padding: 16,
          paddingBottom: bottomClearance + 16 + (showFab ? FAB_SIZE + FAB_GAP : 0),
        }}
      >
        {/* Header */}
        <View style={{ marginBottom: 20 }}>
          <Text
            style={{
              fontSize: 20,
              fontWeight: "800",
              color: C.warmBrown,
              marginBottom: 4,
            }}
          >
            {t("routinesUi.routinesTab.title", { name: petName })}
          </Text>
          <Text style={{ fontSize: 14, color: C.mutedBrown, lineHeight: 20 }}>
            {t("routinesUi.routinesTab.subtitle", { name: petName })}
          </Text>
        </View>

        {/* Routine Cards */}
        {hasAnyRoutines ? (
          <View style={{ gap: 12 }}>
            {routineGroups.map(({ category, routines: groupRoutines }) => {
              const config = ROUTINE_TYPE_CONFIG[category];
              const open = isGroupOpen(category);
              const label = config?.label || category;
              return (
                <View key={category} testID={`routine-group-${category}`}>
                  <TouchableOpacity
                    testID={`routine-group-toggle-${category}`}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    accessibilityLabel={`${label}, ${t("routinesUi.routinesTab.groupCount", { count: groupRoutines.length })}`}
                    onPress={() => toggleGroup(category)}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      backgroundColor: C.card,
                      borderRadius: 14,
                      paddingVertical: 12,
                      paddingHorizontal: 14,
                      borderWidth: 1,
                      borderColor: C.peach,
                      gap: 10,
                    }}
                  >
                    <Text style={{ fontSize: 20 }}>{config?.icon || "📋"}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 16, fontWeight: "800", color: C.warmBrown }}>{label}</Text>
                      <Text style={{ fontSize: 13, color: C.mutedBrown }}>
                        {t("routinesUi.routinesTab.groupCount", { count: groupRoutines.length })}
                      </Text>
                    </View>
                    {open ? (
                      <ChevronDown size={20} color={C.mutedBrown} />
                    ) : (
                      <ChevronRight size={20} color={C.mutedBrown} />
                    )}
                  </TouchableOpacity>
                  {open ? (
                    <View style={{ gap: 16, marginTop: 12 }}>
                      {groupRoutines.map((routine) => (
                        <RoutineCard
                          key={routine.id}
                          routine={routine}
                          onEdit={handleEdit}
                          onToggle={handleToggle}
                          onDelete={handleDelete}
                          readOnly={!canEditRoutines}
                        />
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : (
          /* Empty State */
          <View
            style={{
              backgroundColor: C.sand,
              borderRadius: 16,
              padding: 40,
              alignItems: "center",
              borderWidth: 1,
              borderColor: C.peach,
            }}
          >
            <Text style={{ fontSize: 48, marginBottom: 12 }}>📅</Text>
            <Text
              style={{
                fontSize: 16,
                fontWeight: "700",
                color: C.warmBrown,
                marginBottom: 8,
              }}
            >
              {pastRoutines.length > 0
                ? t("routinesUi.routinesTab.noActiveRoutines")
                : t("routinesUi.routinesTab.noRoutinesYet")}
            </Text>
            <Text
              style={{
                fontSize: 14,
                color: C.mutedBrown,
                textAlign: "center",
                lineHeight: 20,
                marginBottom: 20,
              }}
            >
              {t("routinesUi.routinesTab.subtitle", { name: petName })}
            </Text>
            {canEditRoutines ? (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleCreateRoutine}
              style={{
                backgroundColor: C.coral,
                borderRadius: 14,
                paddingVertical: 12,
                paddingHorizontal: 24,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Plus size={18} color="#FFF" strokeWidth={3} />
              <Text style={{ flexShrink: 1, fontSize: 15, fontWeight: "700", color: "#FFF" }}>
                {t("routinesUi.routinesTab.createFirstRoutine")}
              </Text>
            </TouchableOpacity>
            ) : (
              <Text testID="routines-read-only-hint" style={{ fontSize: 13, color: C.mutedBrown, textAlign: "center" }}>
                {t("sharedDog.familyOnlyHint")}
              </Text>
            )}
          </View>
        )}

        {/* Past routines: finished courses and past appointments, closed by default at the bottom. */}
        {pastRoutines.length > 0 ? (
          <View testID="routine-group-past" style={{ marginTop: 20 }}>
            <TouchableOpacity
              testID="routine-group-toggle-past"
              accessibilityRole="button"
              accessibilityState={{ expanded: pastOpen }}
              accessibilityLabel={`${t("routinesUi.routinesTab.pastTitle")}, ${t("routinesUi.routinesTab.groupCount", { count: pastRoutines.length })}`}
              onPress={() => setPastOpen((v) => !v)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: C.sand,
                borderRadius: 14,
                paddingVertical: 12,
                paddingHorizontal: 14,
                borderWidth: 1,
                borderColor: C.peach,
                gap: 10,
              }}
            >
              <Text style={{ fontSize: 20 }}>🗂️</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, fontWeight: "800", color: C.warmBrown }}>
                  {t("routinesUi.routinesTab.pastTitle")}
                </Text>
                <Text style={{ fontSize: 13, color: C.mutedBrown }}>
                  {t("routinesUi.routinesTab.groupCount", { count: pastRoutines.length })}
                </Text>
              </View>
              {pastOpen ? (
                <ChevronDown size={20} color={C.mutedBrown} />
              ) : (
                <ChevronRight size={20} color={C.mutedBrown} />
              )}
            </TouchableOpacity>
            {pastOpen ? (
              <View style={{ gap: 16, marginTop: 12 }}>
                <Text style={{ fontSize: 13, color: C.mutedBrown, lineHeight: 18 }}>
                  {t("routinesUi.routinesTab.pastHint")}
                </Text>
                {pastRoutines.map((routine) => (
                  <RoutineCard
                    key={routine.id}
                    routine={routine}
                    onEdit={handleEdit}
                    onToggle={handleToggle}
                    onDelete={handleDelete}
                    readOnly={!canEditRoutines}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Info Box */}
        {hasAnyRoutines && (
          <View
            style={{
              marginTop: 20,
              backgroundColor: "#E0F2FE",
              borderRadius: 16,
              padding: 16,
              borderWidth: 1,
              borderColor: "#BAE6FD",
            }}
          >
            <Text
              style={{
                fontSize: 13,
                color: "#0C4A6E",
                lineHeight: 19,
                textAlign: "center",
              }}
            >
              {t("routinesUi.routinesTab.routinesAutomaticallyGenerateRemindersTurn")}
            </Text>
          </View>
        )}
      </RefreshableScrollView>

      {/* Floating Add Button — sits above the tab bar. On iOS the native tab bar floats over
          this screen, so a plain `bottom: 20` hid the button behind it and, once one routine
          existed, there was no way to add another (TestFlight build 39). */}
      {showFab && (
        <TouchableOpacity
          testID="routines-add-fab"
          accessibilityRole="button"
          accessibilityLabel={t("routinesUi.routineTypeSelector.createRoutine")}
          onPress={handleCreateRoutine}
          style={{
            position: "absolute",
            bottom: bottomClearance + FAB_GAP,
            right: 20,
            backgroundColor: C.coral,
            borderRadius: FAB_SIZE / 2,
            width: FAB_SIZE,
            height: FAB_SIZE,
            justifyContent: "center",
            alignItems: "center",
            shadowColor: C.coral,
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.4,
            shadowRadius: 12,
            elevation: 8,
          }}
        >
          <Plus size={28} color="#FFF" strokeWidth={3} />
        </TouchableOpacity>
      )}

      <InlineNotice
        notice={notice}
        testID="routines-notice"
        right={showFab ? 20 + FAB_SIZE + 12 : 20}
        bottom={bottomClearance + FAB_GAP + 8}
      />

      {/* Routine Type Selector */}
      <RoutineTypeSelector
        visible={typeSelectorVisible}
        onClose={() => setTypeSelectorVisible(false)}
        onSelectType={handleSelectType}
        species={currentPet?.species}
      />

      {/* Routine Modals */}
      <FeedingRoutineModal
        visible={selectedType === ROUTINE_TYPES.FEEDING}
        onClose={closeAllModals}
        onSave={handleSaveRoutine}
        onDeleteItem={handleDeleteItem}
        editingRoutine={editingRoutine}
        petName={petName}
      />
      <WalkRoutineModal
        visible={selectedType === ROUTINE_TYPES.WALK}
        onClose={closeAllModals}
        onSave={handleSaveRoutine}
        onDeleteItem={handleDeleteItem}
        onDelete={handleDelete}
        editingRoutine={editingRoutine}
        petName={petName}
      />
      <PhotoCheckRoutineModal
        visible={selectedType === ROUTINE_TYPES.PHOTO_CHECK}
        onClose={closeAllModals}
        onSave={handleSaveRoutine}
        editingRoutine={editingRoutine}
        species={currentPet?.species}
      />
      <MedicalCareRoutineModal
        visible={selectedType === ROUTINE_TYPES.MEDICAL_CARE}
        onClose={closeAllModals}
        onSave={handleSaveRoutine}
        onDeleteItem={handleDeleteItem}
        editingRoutine={editingRoutine}
        species={currentPet?.species}
      />
      <WellnessCheckRoutineModal
        visible={selectedType === ROUTINE_TYPES.WELLNESS_CHECK}
        onClose={closeAllModals}
        onSave={handleSaveRoutine}
        onDeleteItem={handleDeleteItem}
        editingRoutine={editingRoutine}
      />
      <VetAppointmentRoutineModal
        visible={selectedType === ROUTINE_TYPES.VET_APPOINTMENT}
        onClose={closeAllModals}
        onSave={handleSaveRoutine}
        editingRoutine={editingRoutine}
      />

      {/* Legacy modals - kept for backward compatibility */}
      <MedicationRoutineModal
        visible={selectedType === ROUTINE_TYPES.MEDICATION}
        onClose={closeAllModals}
        onSave={handleSaveRoutine}
        editingRoutine={editingRoutine}
        petName={petName}
      />
      <PreventiveCareRoutineModal
        visible={selectedType === ROUTINE_TYPES.PREVENTIVE}
        onClose={closeAllModals}
        onSave={handleSaveRoutine}
        editingRoutine={editingRoutine}
      />
      <VaccineRoutineModal
        visible={selectedType === ROUTINE_TYPES.VACCINE}
        onClose={closeAllModals}
        onSave={handleSaveRoutine}
        editingRoutine={editingRoutine}
      />
    </View>
  );
}
