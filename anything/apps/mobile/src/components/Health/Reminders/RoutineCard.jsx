import React, { useRef, useState } from "react";
import { COLORS } from "@/constants/theme";
import { View, Text, TouchableOpacity, Alert } from "react-native";
import { Switch } from "@/components/ui/Switch";
import { useTranslation } from "react-i18next";
import {
  Edit3,
  Calendar as CalendarIcon,
  Trash2,
} from "lucide-react-native";
import {
  ROUTINE_TYPE_CONFIG,
  getScheduleSummary,
  getNextReminderPreview,
  ROUTINE_TYPES,
} from "@/data/routinesData";
import { addWalksToCalendar } from "@/utils/calendarIntegration";
import { normalizeRoutineShape } from "@/utils/routineShape";
import { useVetContact } from "@/components/Health/CarePlans/useVetContact";

const C = {
  card: "#FFFBF7",
  coral: COLORS.coral,
  peach: "#FFE5D9",
  terracotta: COLORS.terracotta,
  warmBrown: COLORS.warmBrown,
  mutedBrown: "#8B7355",
  sage: COLORS.sage,
  sand: "#F5EDE4",
};

// "Prescribed by Vet X" on a routine a vet's treatment created: tapping it offers Chat or View profile.
function PrescribedByLink({ routine }) {
  const { t } = useTranslation();
  const contactVet = useVetContact();
  return (
    <TouchableOpacity
      testID="routine-prescribed-by"
      accessibilityRole="button"
      accessibilityLabel={t("carePlans.contactVetA11y", { vet: routine.prescribedBy })}
      hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
      onPress={() =>
        contactVet({
          providerId: routine.prescribedByProviderId ?? undefined,
          providerName: routine.prescribedBy,
          medicine: routine.medicationName,
          petName: routine.petName,
          petId: routine.petId,
          carePlanId: routine.carePlanId,
        })
      }
      style={{ alignSelf: "flex-start", marginBottom: 4 }}
    >
      <Text style={{ fontSize: 13, fontWeight: "700", color: C.coral, textDecorationLine: "underline" }}>
        {t("carePlans.prescribedByVet", { vet: routine.prescribedBy })}
      </Text>
    </TouchableOpacity>
  );
}

// `readOnly`: the person may SEE this routine but not change it (a caregiver on a shared dog) — no pause switch, no edit, no delete.
export default function RoutineCard({ routine: rawRoutine, onEdit, onToggle, onDelete, readOnly = false }) {
  const { t } = useTranslation();
  // Stored list fields may be malformed (an object where a list belongs): read them as lists.
  const routine = normalizeRoutineShape(rawRoutine);
  const config = ROUTINE_TYPE_CONFIG[routine.type];
  // One "Add to calendar" run at a time: a second tap while the first is still asking / writing
  // used to add every walk to the calendar twice.
  const [addingToCalendar, setAddingToCalendar] = useState(false);
  const addingRef = useRef(false);
  const handleAddToCalendar = async () => {
    if (addingRef.current) return;
    addingRef.current = true;
    setAddingToCalendar(true);
    try {
      await addWalksToCalendar(routine.walks, routine.petName || t("routineCard.yourPet"));
    } catch (error) {
      // addWalksToCalendar alerts on its own failures; never leave an unhandled rejection here.
      console.error("[RoutineCard] Add to calendar failed:", error);
    } finally {
      addingRef.current = false;
      setAddingToCalendar(false);
    }
  };

  // Delete is a SOFT delete (handled by the store): the routine leaves every
  // listing and its future reminders/heads-up acks are cleared, but past health
  // logs stay. Distinct from the Active/Inactive switch above, which only
  // pauses. Confirm first; the success/error toast is owned by the parent.
  const handleDeletePress = () => {
    Alert.alert(
      t("routineCard.deleteTitle"),
      t("routineCard.deleteBody"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("routineCard.delete"),
          style: "destructive",
          onPress: () => onDelete?.(routine.id),
        },
      ],
    );
  };
  const scheduleSummary = getScheduleSummary(routine);
  const nextReminder = getNextReminderPreview(routine);

  // Get display label - for grouped types, show subtype info
  let displayLabel = config?.label || routine.title;
  let medicalCareItemsSummary = null;
  const careTypeLabels = {
    medication: t("routineCard.care.medication"),
    vaccine: t("routineCard.care.vaccine"),
    flea_tick: t("routineCard.care.flea_tick"),
    deworming: t("routineCard.care.deworming"),
    heartworm: t("routineCard.care.heartworm"),
    supplement: t("routineCard.care.supplement"),
    other: t("routineCard.care.other"),
  };
  if (
    routine.type === ROUTINE_TYPES.MEDICAL_CARE &&
    Array.isArray(routine.medicalCareItems) &&
    routine.medicalCareItems.length > 0
  ) {
    // New multi-item format
    displayLabel = t("routineCard.care.medicalCareLabel");
    medicalCareItemsSummary = routine.medicalCareItems
      .map((it) => it.name || careTypeLabels[it.type] || t("routineCard.care.item"))
      .join(" · ");
  } else if (
    routine.type === ROUTINE_TYPES.MEDICAL_CARE &&
    routine.medicalCareSubtype
  ) {
    const careLabel =
      careTypeLabels[routine.medicalCareSubtype] || t("routineCard.care.other");
    displayLabel = routine.name ? `${routine.name} · ${careLabel}` : careLabel;
  } else if (
    routine.type === ROUTINE_TYPES.WELLNESS_CHECK &&
    // A list of checks. Old rows can hold a schedule object ({ day, time, frequency }) here instead:
    // `.map` on it crashed the whole Reminders & routines screen (QA 2026-12-04). Such a routine
    // falls through to the generic label, like the summary below already does.
    Array.isArray(routine.wellnessCheckItems)
  ) {
    const itemLabels = {
      general: t("routineCard.wellness.general"),
      weight: t("routineCard.wellness.weight"),
      body_condition: t("routineCard.wellness.body_condition"),
      mobility: t("routineCard.wellness.mobility"),
      mood_energy: t("routineCard.wellness.mood_energy"),
      skin_coat: t("routineCard.wellness.skin_coat"),
      appetite_hydration: t("routineCard.wellness.appetite_hydration"),
      custom: t("routineCard.wellness.custom"),
    };
    const items = routine.wellnessCheckItems
      .map((item) => {
        if (typeof item === "string") {
          // Legacy format: array of check type strings
          return itemLabels[item];
        } else if (typeof item === "object" && item.checkType) {
          // New format: array of check item objects
          if (item.checkType === "custom" && item.customName) {
            return item.customName;
          }
          return itemLabels[item.checkType];
        }
        return null;
      })
      .filter(Boolean)
      .join(" · ");
    displayLabel = items || t("routineCard.wellness.fallback");
  } else if (
    routine.type === ROUTINE_TYPES.MEDICATION &&
    routine.medicationName
  ) {
    displayLabel = `${routine.medicationName} · ${t("routineCard.suffix.medication")}`;
  } else if (routine.type === ROUTINE_TYPES.VACCINE && routine.name) {
    displayLabel = `${routine.name} · ${t("routineCard.suffix.vaccine")}`;
  } else if (routine.type === ROUTINE_TYPES.PREVENTIVE && routine.productName) {
    displayLabel = `${routine.productName} · ${t("routineCard.suffix.prevention")}`;
  }

  // For Photo Check routines, show selected body areas
  let photoCheckAreas = null;
  if (routine.type === ROUTINE_TYPES.PHOTO_CHECK) {
    // Support both new multi-area format and legacy single-area format
    const photoCheckSchedules =
      routine.photoCheckSchedule && Array.isArray(routine.photoCheckSchedule)
        ? routine.photoCheckSchedule
        : routine.bodyArea
          ? [{ bodyArea: routine.bodyArea }]
          : [];

    const activeSchedules = photoCheckSchedules.filter(
      (s) => s.reminderEnabled !== false,
    );

    if (activeSchedules.length > 0) {
      const areaLabels = {
        paws: t("routineCard.areas.paws"),
        ears: t("routineCard.areas.ears"),
        eyes: t("routineCard.areas.eyes"),
        teeth: t("routineCard.areas.teeth"),
        skin_fur: t("routineCard.areas.skin_fur"),
        face: t("routineCard.areas.face"),
        full_body: t("routineCard.areas.full_body"),
        other: t("routineCard.areas.other"),
      };

      const areaNames = activeSchedules
        .map((s) => areaLabels[s.bodyArea] || s.bodyArea)
        .join(" · ");

      photoCheckAreas = areaNames;
    }
  }

  // Safety: Don't render empty walk routines
  if (routine.type === ROUTINE_TYPES.WALK) {
    const activeWalks = (routine.walks || []).filter(
      (w) => w.reminderEnabled !== false,
    );
    if (activeWalks.length === 0) {
      console.log("[RoutineCard] Skipping empty walk routine:", routine.id);
      return null;
    }
  }

  // Safety: Don't render empty feeding routines
  if (routine.type === ROUTINE_TYPES.FEEDING) {
    const activeMeals = (routine.meals || []).filter(
      (m) => m.reminderEnabled !== false,
    );
    if (activeMeals.length === 0) {
      console.log("[RoutineCard] Skipping empty feeding routine:", routine.id);
      return null;
    }
  }

  // Safety: Don't render empty photo check routines
  if (routine.type === ROUTINE_TYPES.PHOTO_CHECK) {
    const photoCheckSchedules =
      routine.photoCheckSchedule && Array.isArray(routine.photoCheckSchedule)
        ? routine.photoCheckSchedule
        : routine.bodyArea
          ? [
              {
                bodyArea: routine.bodyArea,
                reminderEnabled: routine.notificationEnabled,
              },
            ]
          : [];

    const activeSchedules = photoCheckSchedules.filter(
      (s) => s.reminderEnabled !== false,
    );

    if (activeSchedules.length === 0) {
      console.log(
        "[RoutineCard] Skipping empty photo check routine:",
        routine.id,
      );
      return null;
    }
  }

  // Safety: Don't render empty wellness check routines
  if (routine.type === ROUTINE_TYPES.WELLNESS_CHECK) {
    const wellnessCheckItems =
      routine.wellnessCheckItems && Array.isArray(routine.wellnessCheckItems)
        ? routine.wellnessCheckItems
        : [];

    const activeItems = wellnessCheckItems.filter(
      (item) => item.reminderEnabled !== false,
    );

    if (activeItems.length === 0) {
      console.log(
        "[RoutineCard] Skipping empty wellness check routine:",
        routine.id,
      );
      return null;
    }
  }

  return (
    <View
      style={{
        backgroundColor: C.card,
        borderRadius: 18,
        padding: 16,
        borderWidth: 1.5,
        borderColor: routine.isActive ? config?.color + "40" : C.peach,
        shadowColor: C.terracotta,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.05,
        shadowRadius: 8,
        elevation: 2,
        opacity: routine.isActive ? 1 : 0.6,
      }}
    >
      {/* Header */}
      <View
        style={{ flexDirection: "row", alignItems: "center", marginBottom: 12 }}
      >
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: (config?.color || C.sage) + "20",
            justifyContent: "center",
            alignItems: "center",
            marginRight: 12,
          }}
        >
          <Text style={{ fontSize: 22 }}>{config?.icon || "📌"}</Text>
        </View>

        <View style={{ flex: 1 }}>
          <Text
            style={{
              fontSize: 16,
              fontWeight: "700",
              color: C.warmBrown,
              marginBottom: 2,
            }}
          >
            {displayLabel}
          </Text>
          {/* A vet's treatment says who prescribed it; tapping the vet offers Chat or View profile. */}
          {routine.type === ROUTINE_TYPES.MEDICATION && routine.carePlanId != null && !!routine.prescribedBy && (
            <PrescribedByLink routine={routine} />
          )}
          {/* Show body areas for Photo Check */}
          {photoCheckAreas && (
            <Text
              style={{
                fontSize: 13,
                fontWeight: "600",
                color: config?.color || C.sage,
                marginBottom: 4,
              }}
            >
              {photoCheckAreas}
            </Text>
          )}
          {/* Show items list for Medical Care */}
          {medicalCareItemsSummary && (
            <Text
              style={{
                fontSize: 13,
                fontWeight: "600",
                color: config?.color || C.terracotta,
                marginBottom: 4,
              }}
            >
              {medicalCareItemsSummary}
            </Text>
          )}
          <View
            style={{
              backgroundColor: routine.isActive ? C.sage + "20" : C.sand,
              borderRadius: 8,
              paddingHorizontal: 8,
              paddingVertical: 3,
              alignSelf: "flex-start",
            }}
          >
            <Text
              style={{
                fontSize: 10,
                fontWeight: "700",
                color: routine.isActive ? C.sage : C.mutedBrown,
              }}
            >
              {routine.isActive ? t("routineCard.active") : t("routineCard.inactive")}
            </Text>
          </View>
        </View>

        {readOnly ? null : (
          <Switch
            accessibilityLabel={displayLabel}
            value={routine.isActive}
            onValueChange={() => onToggle(routine.id)}
            trackColor={{ false: C.sand, true: C.sage + "60" }}
            thumbColor={routine.isActive ? C.sage : C.peach}
            ios_backgroundColor={C.sand}
          />
        )}
      </View>

      {/* Schedule Summary */}
      {routine.isActive && (
        <>
          <View
            style={{
              backgroundColor: C.sand,
              borderRadius: 12,
              padding: 12,
              marginBottom: 10,
            }}
          >
            <Text
              style={{
                fontSize: 11,
                fontWeight: "600",
                color: C.mutedBrown,
                marginBottom: 4,
                textTransform: "uppercase",
                letterSpacing: 0.5,
              }}
            >
              {t("routineCard.schedule")}
            </Text>
            <Text
              style={{
                fontSize: 14,
                fontWeight: "600",
                color: C.warmBrown,
                lineHeight: 20,
              }}
            >
              {scheduleSummary}
            </Text>
          </View>

          {/* Next Reminder */}
          {nextReminder && (
            <View
              style={{
                backgroundColor: (config?.color || C.sage) + "15",
                borderRadius: 12,
                padding: 12,
                marginBottom: 12,
                borderWidth: 1,
                borderColor: (config?.color || C.sage) + "30",
              }}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "600",
                  color: C.mutedBrown,
                  marginBottom: 4,
                  textTransform: "uppercase",
                  letterSpacing: 0.5,
                }}
              >
                {t("routineCard.next")}
              </Text>
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "700",
                  color: config?.color || C.sage,
                }}
              >
                {nextReminder}
              </Text>
            </View>
          )}

          {/* Add to Calendar - Walk Routines Only */}
          {routine.type === ROUTINE_TYPES.WALK && routine.walks?.length > 0 && (
            <TouchableOpacity
              testID="routine-add-to-calendar"
              accessibilityRole="button"
              accessibilityState={{ disabled: addingToCalendar, busy: addingToCalendar }}
              disabled={addingToCalendar}
              onPress={handleAddToCalendar}
              style={{
                opacity: addingToCalendar ? 0.6 : 1,
                minHeight: 44,
                backgroundColor: C.card,
                borderRadius: 12,
                paddingVertical: 10,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                borderWidth: 1.5,
                borderColor: C.sage,
                marginBottom: 12,
              }}
            >
              <CalendarIcon size={14} color={C.sage} />
              <Text
                style={{
                  flexShrink: 1,
                  fontSize: 13,
                  fontWeight: "700",
                  color: C.sage,
                }}
              >
                {t("routineCard.addToCalendar")}
              </Text>
            </TouchableOpacity>
          )}
        </>
      )}

      {readOnly ? null : (
        <>
      {/* Edit + Delete side by side (were two stacked full-width buttons under the calendar
          button: three equal-weight bars per card), each at least 44pt tall. */}
      <View style={{ flexDirection: "row", gap: 8 }}>
      <TouchableOpacity
        accessibilityRole="button"
        onPress={() => onEdit(routine)}
        style={{
          flex: 1,
          minHeight: 44,
          backgroundColor: C.sand,
          borderRadius: 12,
          paddingVertical: 10,
          paddingHorizontal: 8,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          borderWidth: 1,
          borderColor: C.peach,
        }}
      >
        <Edit3 size={14} color={C.mutedBrown} />
        <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, fontWeight: "600", color: C.mutedBrown }}>
          {t("routineCard.editRoutine")}
        </Text>
      </TouchableOpacity>

      {/* Delete Button — consistent across every routine type */}
      <TouchableOpacity
        accessibilityRole="button"
        onPress={handleDeletePress}
        style={{
          flex: 1,
          minHeight: 44,
          backgroundColor: C.card,
          borderRadius: 12,
          paddingVertical: 10,
          paddingHorizontal: 8,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          borderWidth: 1,
          borderColor: C.coral + "40",
        }}
      >
        <Trash2 size={14} color={C.coral} />
        <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, fontWeight: "600", color: C.coral }}>
          {t("routineCard.deleteRoutine")}
        </Text>
      </TouchableOpacity>
      </View>
        </>
      )}
    </View>
  );
}
