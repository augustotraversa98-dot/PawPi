import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
} from "react-native";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import KeyboardAvoidingAnimatedView from "@/components/KeyboardAvoidingAnimatedView";
import useKeyboardMetrics from "@/hooks/useKeyboardMetrics";
import { X, Plus, Trash2 } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { WALK_ROUTINE_COLORS as C } from "@/constants/walkRoutineColors";
import { ROUTINE_TYPES } from "@/data/routinesData";
import { DEFAULT_WALK, DEFAULT_WALKS } from "@/constants/walkRoutineDefaults";
import { useWalkRoutineState } from "@/hooks/useWalkRoutineState";
import WalkCountSelector from "./WalkCountSelector";
import WalkItem from "./WalkItem";
import { parseWholeNumber, WALK_MINUTES_MAX } from "@/utils/decimal";
import { SheetModal } from "@/components/SheetModal";

export default function WalkRoutineModal({
  visible,
  onClose,
  onSave,
  onDelete,
  // Persists removing one walk of a SAVED routine right away (RoutinesTab.handleDeleteItem).
  onDeleteItem,
  editingRoutine,
  petName,
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { keyboardVisible } = useKeyboardMetrics();
  const petLabel = petName || t("healthDataUi.yourPetLower");
  const {
    step,
    setStep,
    walkCount,
    setWalkCount,
    walks,
    setWalks,
    expandedWalkIndex,
    setExpandedWalkIndex,
  } = useWalkRoutineState(editingRoutine, visible);

  const [isDeleting, setIsDeleting] = useState(false);
  const [debugStatus, setDebugStatus] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  // Any edit since the sheet opened: Back / close then asks before throwing it away.
  const [isDirty, setIsDirty] = useState(false);
  useEffect(() => {
    setIsDirty(false);
    setIsSaving(false);
  }, [visible, editingRoutine]);

  // The preset walks are named in the app language (they were saved as "Morning walk" / "Evening walk" / "Walk"
  // in Spanish too, and those names show in reminders and notifications).
  const localizeDefaultNames = (list) =>
    list.map((w) => {
      if (w.name === "Morning walk") return { ...w, name: t("walkRoutine.morningWalk") };
      if (w.name === "Evening walk") return { ...w, name: t("walkRoutine.eveningWalk") };
      if (w.name === "Walk") return { ...w, name: t("walkRoutine.walkName") };
      return w;
    });

  const handleCountSelect = (count) => {
    if (count === "custom") {
      setWalkCount(2);
      setWalks(localizeDefaultNames(DEFAULT_WALKS[2]));
    } else {
      setWalkCount(count);
      setWalks(localizeDefaultNames(DEFAULT_WALKS[count] || DEFAULT_WALKS[2]));
    }
    setStep("details");
  };

  const handleWalkChange = (index, field, value) => {
    const updated = [...walks];
    updated[index] = { ...updated[index], [field]: value };
    setWalks(updated);
    setIsDirty(true);
  };

  const handleAddWalk = () => {
    setWalks([...walks, { ...DEFAULT_WALK, name: t("walkRoutine.walkName"), time: "15:00" }]);
    setWalkCount(walks.length + 1);
    setIsDirty(true);
  };

  const handleRemoveWalk = (index) => {
    setDebugStatus(`Delete walk pressed (${walks.length} walks total)`);

    if (walks.length === 1) {
      // Last walk - show delete entire routine confirmation
      setDebugStatus("Last walk - will delete full routine");

      Alert.alert(
        t("walkRoutine.deleteLastTitle"),
        t("walkRoutine.deleteLastBody"),
        [
          {
            text: t("common.cancel"),
            style: "cancel",
            onPress: () => {
              setDebugStatus("");
            },
          },
          {
            text: t("walkRoutine.deleteRoutine"),
            style: "destructive",
            onPress: () => confirmDeleteFullRoutine(),
          },
        ],
      );
    } else {
      // Multiple walks - show delete walk confirmation
      setDebugStatus("Opening delete walk confirmation");

      Alert.alert(
        t("walkRoutine.deleteWalkTitle"),
        t("walkRoutine.deleteWalkBody"),
        [
          {
            text: t("common.cancel"),
            style: "cancel",
            onPress: () => {
              setDebugStatus("");
            },
          },
          {
            text: t("walkRoutine.deleteWalk"),
            style: "destructive",
            onPress: () => confirmDeleteWalk(index),
          },
        ],
      );
    }
  };

  const confirmDeleteWalk = async (deleteWalkIndex) => {
    if (deleteWalkIndex === null || deleteWalkIndex === undefined) {
      Alert.alert(t("common.error"), t("walkRoutine.couldNotIdentify"));
      return;
    }

    setDebugStatus("Deleting walk...");
    setIsDeleting(true);

    try {
      // Remove walk from local array
      const updatedWalks = walks.filter((_, i) => i !== deleteWalkIndex);

      // Saved routine → persisted through the parent (RoutinesTab.handleDeleteItem →
      // routinesStore.removeRoutineItem): the stored walks lose exactly this one, the store and the
      // scheduled reminders are rebuilt and Health → Today refreshes. The old inline partial PUT left
      // all of those stale (the walk came back on reopen) and reset the server's preferred_day
      // (night run 2026-12-02, PR 3). The parent shows the toast / the friendly failure message.
      if (editingRoutine?.id && onDeleteItem) {
        const result = await onDeleteItem({
          routineId: editingRoutine.id,
          type: ROUTINE_TYPES.WALK,
          index: deleteWalkIndex,
        });
        if (!result?.ok) {
          setIsDeleting(false);
          setDebugStatus("");
          return;
        }
        if (result.status === "deletedRoutine") {
          setIsDeleting(false);
          return;
        }
      }

      // Update local state
      setWalks(updatedWalks);
      setWalkCount(updatedWalks.length);
      if (expandedWalkIndex === deleteWalkIndex) {
        setExpandedWalkIndex(null);
      } else if (expandedWalkIndex > deleteWalkIndex) {
        setExpandedWalkIndex(expandedWalkIndex - 1);
      }
      setIsDeleting(false);
      // A saved routine's toast comes from the parent; a new routine has nothing to announce.

      // Clear debug status after 2 seconds
      setTimeout(() => setDebugStatus(""), 2000);
    } catch (error) {
      setDebugStatus(`Delete failed: ${error.message}`);
      setIsDeleting(false);
      Alert.alert(t("common.error"), t("walkRoutine.couldNotDelete"));

      // Clear error debug status after 3 seconds
      setTimeout(() => setDebugStatus(""), 3000);
    }
  };

  const confirmDeleteFullRoutine = async () => {
    if (!editingRoutine?.id) {
      setDebugStatus("Error: No routine ID");
      Alert.alert(t("common.error"), t("walkRoutine.couldNotDeleteRoutine"));
      return;
    }

    setDebugStatus(`Deleting routine ${editingRoutine.id}...`);
    setIsDeleting(true);

    try {
      // Single delete path: route through the parent's onDelete (the store's
      // soft-delete + future-reminder/early-ack clear + refetch). The parent
      // owns the "Routine deleted" toast, so we don't duplicate it here.
      if (onDelete) {
        await onDelete(editingRoutine.id);
      }
      setIsDeleting(false);
      setDebugStatus("");
      onClose();
    } catch (error) {
      setDebugStatus(`Delete failed: ${error.message}`);
      setIsDeleting(false);
      Alert.alert(t("common.error"), t("walkRoutine.couldNotDelete"));

      // Clear error debug status after 3 seconds
      setTimeout(() => setDebugStatus(""), 3000);
    }
  };

  const handleDeleteRoutinePress = () => {
    setDebugStatus("Delete button pressed - opening confirmation");

    Alert.alert(
      t("walkRoutine.deleteRoutineTitle"),
      t("walkRoutine.deleteRoutineBody"),
      [
        {
          text: t("common.cancel"),
          style: "cancel",
          onPress: () => {
            setDebugStatus("");
          },
        },
        {
          text: t("walkRoutine.deleteRoutine"),
          style: "destructive",
          onPress: () => confirmDeleteFullRoutine(),
        },
      ],
    );
  };

  const toggleWalkExpanded = (index) => {
    setExpandedWalkIndex(expandedWalkIndex === index ? null : index);
  };

  const handleSave = async () => {
    if (isSaving) return;
    const badMinutes = walks.some(
      (w) => parseWholeNumber(w.durationMinutes, { max: WALK_MINUTES_MAX }).invalid,
    );
    if (badMinutes) {
      Alert.alert(t("common.error"), t("common.invalidMinutes"));
      return;
    }

    // A walk whose name was cleared (or is only spaces) made a reminder titled "" saying "Time for ".
    const cleanWalks = walks.map((w) => ({
      ...w,
      name: String(w.name ?? "").trim() || t("walkRoutine.walkName"),
      notes: typeof w.notes === "string" ? w.notes.trim() : w.notes,
    }));
    const routine = {
      type: ROUTINE_TYPES.WALK,
      petId: editingRoutine?.petId ?? null,
      // Editing keeps the routine's current state: a PAUSED routine must not silently resume on save.
      isActive: editingRoutine?.isActive ?? true,
      walks: cleanWalks,
      times: cleanWalks.map((w) => w.time),
      title: "Walks",
      description: `${walks.length} walk${walks.length > 1 ? "s" : ""} per day`,
    };

    if (editingRoutine) {
      routine.id = editingRoutine.id;
    }

    // The parent closes the sheet once the routine is stored; on a failed save it stays open with the
    // walks as typed (closing first lost them).
    setIsSaving(true);
    try {
      await onSave(routine);
    } finally {
      setIsSaving(false);
    }
  };

  const handleRequestClose = () => {
    if (isSaving || isDeleting) return;
    if (!isDirty) {
      onClose();
      return;
    }
    Alert.alert(t("health.vetRecord.discardTitle"), t("health.vetRecord.discardBody"), [
      { text: t("health.vetRecord.keepEditing"), style: "cancel" },
      { text: t("health.vetRecord.discardConfirm"), style: "destructive", onPress: onClose },
    ]);
  };

  if (step === "count" && !editingRoutine) {
    return (
      <WalkCountSelector
        visible={visible}
        onClose={onClose}
        onSelectCount={handleCountSelect}
        petName={petLabel}
      />
    );
  }

  return (
    <SheetModal visible={visible} animationType="slide" transparent={true} onRequestClose={handleRequestClose}>
      {/* Lifts the pinned Save bar above the keyboard on BOTH platforms. RN's KeyboardAvoidingView with
          behavior undefined did nothing on Android (edge-to-edge: the window is not resized), so the
          Save bar stayed under the keyboard. See docs/keyboard-convention.md. */}
      <KeyboardAvoidingAnimatedView style={{ flex: 1 }} behavior="padding">
        <View style={{ flex: 1, backgroundColor: C.cream }}>
          <View
            testID="walk-routine-header"
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              padding: 20,
              paddingTop: insets.top + 16,
              borderBottomWidth: 1,
              borderBottomColor: C.peach,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 20,
                  fontWeight: "800",
                  color: C.warmBrown,
                  marginBottom: 4,
                }}
              >
                🚶 {editingRoutine ? t("walkRoutine.edit") : t("walkRoutine.create")}
              </Text>
              <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                {t("walkRoutine.subtitle", { pet: petLabel })}
              </Text>
            </View>
            <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              onPress={handleRequestClose}
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: C.sand,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <X size={20} color={C.warmBrown} />
            </TouchableOpacity>
          </View>

          <KeyboardAwareScrollView
            contentContainerStyle={{ padding: 20, paddingBottom: 120 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Text
              style={{
                fontSize: 15,
                fontWeight: "700",
                color: C.warmBrown,
                marginBottom: 12,
              }}
            >
              {t("walkRoutine.walks")}
            </Text>

            {walks.map((walk, index) => (
              <WalkItem
                key={index}
                walk={walk}
                index={index}
                isExpanded={expandedWalkIndex === index}
                totalWalks={walks.length}
                onToggleExpanded={() => toggleWalkExpanded(index)}
                onRemove={() => handleRemoveWalk(index)}
                onChange={(field, value) =>
                  handleWalkChange(index, field, value)
                }
              />
            ))}

            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleAddWalk}
              style={{
                backgroundColor: C.sand,
                borderRadius: 14,
                paddingVertical: 14,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                borderWidth: 1,
                borderColor: C.peach,
                marginBottom: 32,
              }}
            >
              <Plus size={18} color={C.mutedBrown} />
              <Text
                style={{
                  flexShrink: 1,
                  fontSize: 15,
                  fontWeight: "600",
                  color: C.mutedBrown,
                }}
              >
                {t("walkRoutine.addAnother")}
              </Text>
            </TouchableOpacity>

            {/* Debug Status (Development Only) */}
            {__DEV__ && debugStatus !== "" && (
              <View
                style={{
                  backgroundColor: "#FFF3CD",
                  borderRadius: 12,
                  padding: 12,
                  marginBottom: 16,
                  borderWidth: 1,
                  borderColor: "#FFC107",
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    color: "#856404",
                    fontWeight: "600",
                  }}
                >
                  🔧 Debug: {debugStatus}
                </Text>
              </View>
            )}

            {/* Delete Routine Section - Only show when editing */}
            {editingRoutine && (
              <View style={{ marginTop: 8, marginBottom: 24 }}>
                <View
                  style={{
                    borderTopWidth: 1,
                    borderTopColor: C.peach,
                    paddingTop: 24,
                    marginBottom: 16,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: "700",
                      color: C.mutedBrown,
                      marginBottom: 8,
                      textTransform: "uppercase",
                      letterSpacing: 0.5,
                    }}
                  >
                    {t("walkRoutine.removeRoutine")}
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      color: C.mutedBrown,
                      marginBottom: 12,
                      lineHeight: 17,
                    }}
                  >
                    {t("walkRoutine.removeHint")}
                  </Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={handleDeleteRoutinePress}
                    disabled={isDeleting}
                    style={{
                      backgroundColor: "#FFE4E1",
                      borderRadius: 14,
                      paddingVertical: 14,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      borderWidth: 1.5,
                      borderColor: C.coral,
                    }}
                  >
                    {isDeleting ? (
                      <ActivityIndicator size="small" color={C.coral} />
                    ) : (
                      <>
                        <Trash2 size={18} color={C.coral} />
                        <Text
                          style={{
                            flexShrink: 1,
                            fontSize: 15,
                            fontWeight: "700",
                            color: C.coral,
                          }}
                        >
                          {t("walkRoutine.deleteBtn")}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </KeyboardAwareScrollView>

          <View
            testID="walk-routine-save-bar"
            style={{
              padding: 20,
              // The keyboard covers the home indicator: drop that padding while typing (more form visible).
              paddingBottom: keyboardVisible ? 12 : Math.max(insets.bottom, 10) + 20,
              borderTopWidth: 1,
              borderTopColor: C.peach,
              backgroundColor: C.cream,
            }}
          >
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ disabled: isDeleting || isSaving, busy: isSaving }}
              testID="walk-routine-save"
              onPress={handleSave}
              disabled={isDeleting || isSaving}
              style={{
                backgroundColor: isDeleting || isSaving ? C.mutedBrown : C.sage,
                borderRadius: 14,
                paddingVertical: 16,
                alignItems: "center",
                shadowColor: C.sage,
                shadowOffset: { width: 0, height: 4 },
                shadowOpacity: 0.2,
                shadowRadius: 8,
                elevation: 4,
              }}
            >
              {isSaving ? (
                <ActivityIndicator size="small" color="#FFF" />
              ) : (
                <Text style={{ fontSize: 16, fontWeight: "700", color: "#FFF" }}>
                  {editingRoutine ? t("walkRoutine.saveChanges") : t("walkRoutine.createRoutine")}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingAnimatedView>
    </SheetModal>
  );
}
