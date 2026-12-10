import React, { useState, useEffect } from "react";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Alert,
} from "react-native";
import { Switch } from "@/components/ui/Switch";
import { Check, ChevronDown, ChevronUp } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { bodyAreaFits, bodyAreasFor } from "@/constants/species";
import { speciesT } from "@/utils/speciesCopy";
import KeyboardSafeFormModal from "@/components/KeyboardSafeFormModal";
import useFormBaseline from "@/hooks/useFormBaseline";
import { cadenceLabel } from "./CadenceFrequencySelector";
import { dayChipLabel } from "./DayChips";
import ScheduleBlock, {
  scheduleFromItem,
  defaultSchedule,
} from "./ScheduleBlock";
import { ROUTINE_TYPES, ROUTINE_FREQUENCY } from "@/data/routinesData";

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

const ACCENT = "#4DB8E8";

const BODY_AREAS = [
  {
    value: "paws",
    label: "Paws",
    icon: "🐾",
    defaultFreq: ROUTINE_FREQUENCY.WEEKLY,
  },
  {
    value: "ears",
    label: "Ears",
    icon: "👂",
    defaultFreq: ROUTINE_FREQUENCY.BIWEEKLY,
  },
  {
    value: "eyes",
    label: "Eyes",
    icon: "👁️",
    defaultFreq: ROUTINE_FREQUENCY.WEEKLY,
  },
  {
    value: "teeth",
    label: "Teeth",
    icon: "🦷",
    defaultFreq: ROUTINE_FREQUENCY.MONTHLY,
  },
  {
    value: "skin_fur",
    label: "Skin / Fur",
    icon: "🧴",
    defaultFreq: ROUTINE_FREQUENCY.MONTHLY,
  },
  {
    value: "face",
    label: "Face",
    icon: "😊",
    defaultFreq: ROUTINE_FREQUENCY.MONTHLY,
  },
  {
    value: "full_body",
    label: "Full Body",
    icon: "🔍",
    defaultFreq: ROUTINE_FREQUENCY.MONTHLY,
  },
  {
    value: "other",
    label: "Other",
    icon: "📋",
    defaultFreq: ROUTINE_FREQUENCY.MONTHLY,
  },
];

// =========================================================================
// Per-area schedule object = ScheduleBlock's canonical fields (frequency /
// preferredTime / startDate / preferredDay / days / intervalHours /
// reminderTiming) PLUS the toggles + notes ScheduleBlock does NOT own. Same
// shape for the shared "same schedule" object and each custom-area entry. The
// two pure helpers below are the single source of truth for the load + save
// transforms, so the JSONB round-trips through ScheduleBlock unchanged.
// =========================================================================

// Pure: a fresh per-area schedule, seeded from the area's recommended cadence
// (defaultFreq) via defaultSchedule(today, ...) — mirrors wellness's new-item
// seeding. Toggles/notes get their existing defaults.
export function newPhotoSchedule(defaultFreq) {
  return {
    ...defaultSchedule(new Date(), defaultFreq ? { frequency: defaultFreq } : {}),
    reminderEnabled: true,
    timeSensitive: false,
    notes: "",
  };
}

// Pure: build the in-state schedule object from a stored photoCheckSchedule
// entry (or a legacy single-area shape). Canonical ScheduleBlock fields via
// scheduleFromItem + the toggles/notes it doesn't own. Back-compat: a
// pre-redesign entry lacks startDate/days/intervalHours/reminderTiming, so
// scheduleFromItem supplies "" / [] / 4 / "on_time" and it loads unchanged.
export function photoScheduleFromEntry(entry = {}) {
  return {
    ...scheduleFromItem(entry),
    reminderEnabled: entry.reminderEnabled ?? true,
    timeSensitive: entry.timeSensitive ?? false,
    notes: entry.notes || "",
  };
}

// Pure: build one persisted photoCheckSchedule entry (JSONB) from a body area +
// its in-state schedule object. Single source of truth for the save shape,
// carrying the ScheduleBlock fields the generator reads (startDate / days /
// intervalHours) plus reminderTiming and the existing toggles/notes. Empty
// startDate persists as null so the generator anchors on routine.createdAt.
export function photoScheduleEntry(bodyArea, sched = {}) {
  return {
    bodyArea,
    frequency: sched.frequency,
    preferredDay: sched.preferredDay,
    preferredTime: sched.preferredTime,
    startDate: sched.startDate || null,
    days: Array.isArray(sched.days) ? sched.days : [],
    intervalHours: sched.intervalHours ?? null,
    reminderTiming: sched.reminderTiming || null,
    reminderEnabled: sched.reminderEnabled,
    timeSensitive: sched.timeSensitive,
    notes: sched.notes,
  };
}

// Deep-equal for the day arrays (Mon=0); element-wise so a per-area difference
// in days[] opens the routine in custom mode.
function sameDays(a, b) {
  const x = Array.isArray(a) ? a : [];
  const y = Array.isArray(b) ? b : [];
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

export default function PhotoCheckRoutineModal({
  visible,
  onClose,
  onSave,
  editingRoutine,
  // The active pet's species (0178): body areas that don't fit it are not offered (an area already chosen stays).
  species,
}) {
  const { t } = useTranslation();
  // Multi-select body areas
  const [selectedBodyAreas, setSelectedBodyAreas] = useState(() => [bodyAreasFor(species)[0]]);

  // Schedule mode: "same" or "custom"
  const [scheduleMode, setScheduleMode] = useState("same");

  // Shared schedule object for the "same schedule for all areas" path.
  const [sharedSchedule, setSharedSchedule] = useState(() => newPhotoSchedule());

  // Custom schedules per body area (same object shape as sharedSchedule).
  const [customSchedules, setCustomSchedules] = useState({});

  // Expand/collapse custom schedule cards
  const [expandedAreas, setExpandedAreas] = useState({});

  // UI-only: the Body-areas multi-select starts collapsed behind a boxed header
  // (matching ScheduleBlock's Frequency header). Never touches emitted data.
  const [bodyAreasExpanded, setBodyAreasExpanded] = useState(false);

  useEffect(() => {
    // Always reopen with the body-areas picker collapsed to its summary header.
    setBodyAreasExpanded(false);
    if (editingRoutine) {
      // Load existing routine
      if (
        editingRoutine.photoCheckSchedule &&
        Array.isArray(editingRoutine.photoCheckSchedule)
      ) {
        // New multi-area format
        const areas = editingRoutine.photoCheckSchedule.map((s) => s.bodyArea);
        setSelectedBodyAreas(areas);

        // Check if all schedules are the same — compares the ScheduleBlock
        // fields too (startDate / days / intervalHours / reminderTiming), so a
        // per-area difference in any of them correctly opens in custom mode.
        const first = editingRoutine.photoCheckSchedule[0];
        const allSame = editingRoutine.photoCheckSchedule.every(
          (s) =>
            s.frequency === first.frequency &&
            s.preferredDay === first.preferredDay &&
            s.preferredTime === first.preferredTime &&
            s.reminderEnabled === first.reminderEnabled &&
            s.timeSensitive === first.timeSensitive &&
            (s.startDate || null) === (first.startDate || null) &&
            (s.intervalHours ?? null) === (first.intervalHours ?? null) &&
            (s.reminderTiming || null) === (first.reminderTiming || null) &&
            sameDays(s.days, first.days),
        );

        if (allSame) {
          setScheduleMode("same");
          setSharedSchedule(photoScheduleFromEntry(first));
        } else {
          setScheduleMode("custom");
          const schedules = {};
          editingRoutine.photoCheckSchedule.forEach((s) => {
            schedules[s.bodyArea] = photoScheduleFromEntry(s);
          });
          setCustomSchedules(schedules);
        }
      } else if (editingRoutine.bodyArea) {
        // Old single-area format - migrate
        setSelectedBodyAreas([editingRoutine.bodyArea]);
        setScheduleMode("same");
        setSharedSchedule(
          photoScheduleFromEntry({
            frequency: editingRoutine.frequency,
            preferredDay: editingRoutine.preferredDay,
            preferredTime: editingRoutine.times?.[0],
            reminderEnabled: editingRoutine.notificationEnabled,
            timeSensitive: editingRoutine.timeSensitive,
            notes: editingRoutine.notes,
          }),
        );
      }
    } else {
      // New routine - reset to defaults
      setSelectedBodyAreas([bodyAreasFor(species)[0]]);
      setScheduleMode("same");
      setSharedSchedule(newPhotoSchedule());
      setCustomSchedules({});
      setExpandedAreas({});
    }
  }, [editingRoutine, visible, species]);
  // Android Back / X on an edited photo-check schedule asks before throwing it away (R2-F-11).
  const isDirty = useFormBaseline(
    { selectedBodyAreas, scheduleMode, sharedSchedule, customSchedules },
    { visible, resetKeys: [editingRoutine] },
  );

  const toggleBodyArea = (areaValue) => {
    if (selectedBodyAreas.includes(areaValue)) {
      // Unselect
      setSelectedBodyAreas(selectedBodyAreas.filter((a) => a !== areaValue));
      // Remove custom schedule if exists
      const newSchedules = { ...customSchedules };
      delete newSchedules[areaValue];
      setCustomSchedules(newSchedules);
    } else {
      // Select
      setSelectedBodyAreas([...selectedBodyAreas, areaValue]);
      // Seed the custom schedule from the area's recommended cadence
      const area = BODY_AREAS.find((a) => a.value === areaValue);
      if (scheduleMode === "custom") {
        setCustomSchedules({
          ...customSchedules,
          [areaValue]: newPhotoSchedule(area?.defaultFreq),
        });
      }
    }
  };

  // Merge a ScheduleBlock's emitted canonical object into a custom area's
  // schedule, preserving the toggles/notes it doesn't own.
  const handleCustomScheduleChange = (areaValue, schedule) => {
    setCustomSchedules((prev) => ({
      ...prev,
      [areaValue]: { ...prev[areaValue], ...schedule },
    }));
  };

  // Update a single non-ScheduleBlock field (reminderEnabled / timeSensitive /
  // notes) on a custom area's schedule.
  const updateCustomScheduleField = (areaValue, field, value) => {
    setCustomSchedules((prev) => ({
      ...prev,
      [areaValue]: { ...prev[areaValue], [field]: value },
    }));
  };

  const toggleExpandArea = (areaValue) => {
    setExpandedAreas({
      ...expandedAreas,
      [areaValue]: !expandedAreas[areaValue],
    });
  };

  const handleScheduleModeChange = (mode) => {
    if (mode === "custom" && scheduleMode === "same") {
      // Initialize custom schedules from the shared schedule
      const newSchedules = {};
      selectedBodyAreas.forEach((areaValue) => {
        newSchedules[areaValue] = { ...sharedSchedule };
      });
      setCustomSchedules(newSchedules);
    }
    setScheduleMode(mode);
  };

  const handleSave = () => {
    // Validate at least one body area selected
    if (selectedBodyAreas.length === 0) {
      Alert.alert(t("health.photoCheck.selectAtLeastOne"));
      return;
    }

    // Build photoCheckSchedule array (carries the ScheduleBlock fields the
    // reminder generator reads, per area).
    const photoCheckSchedule = selectedBodyAreas.map((bodyArea) => {
      const sched =
        scheduleMode === "same"
          ? sharedSchedule
          : customSchedules[bodyArea] ||
            newPhotoSchedule(
              BODY_AREAS.find((a) => a.value === bodyArea)?.defaultFreq,
            );
      return photoScheduleEntry(bodyArea, sched);
    });

    const primary = photoCheckSchedule[0];
    const routine = {
      type: ROUTINE_TYPES.PHOTO_CHECK,
      petId: editingRoutine?.petId ?? null,
      // Editing keeps the routine's current state: a PAUSED routine must not silently resume on save.
      isActive: editingRoutine?.isActive ?? true,
      photoCheckSchedule,
      // Legacy fields for backward compatibility
      bodyArea: selectedBodyAreas[0], // Use first selected area as primary
      frequency: primary.frequency,
      preferredDay: primary.preferredDay,
      times: [primary.preferredTime],
      days: primary.days?.length ? primary.days : [primary.preferredDay],
      // Routine-level flags are the OR of the per-area switches: the FIRST area being off must not
      // silence the others (the generator returns nothing when the routine flag is false).
      notificationEnabled: photoCheckSchedule.some((s) => s.reminderEnabled !== false),
      timeSensitive: photoCheckSchedule.some((s) => s.timeSensitive === true),
      notes: primary.notes,
      title: "Photo Check",
      description: `Photo check for ${selectedBodyAreas.length} area${selectedBodyAreas.length > 1 ? "s" : ""}`,
    };

    if (editingRoutine?.id) routine.id = editingRoutine.id;
    // The routines screen closes this sheet once the routine is stored. A failed save leaves it open with
    // everything as typed (closing first threw the person's input away behind the error message).
    onSave(routine);
  };

  // Live summary for the collapsed Body-areas header: list labels up to two,
  // then collapse to a count; a sensible placeholder when nothing is selected.
  const bodyAreasSummary = (() => {
    if (selectedBodyAreas.length === 0) return t("healthDataUi.ui.selectAreas");
    const labels = selectedBodyAreas
      .map((v) => BODY_AREAS.find((a) => a.value === v) && t(`routineCard.areas.${v}`))
      .filter(Boolean);
    if (labels.length <= 2) return labels.join(", ");
    return t("healthDataUi.ui.areasSelected", { count: labels.length });
  })();

  return (
    <KeyboardSafeFormModal
      visible={visible}
      onClose={onClose}
      isDirty={isDirty}
      title={
        editingRoutine
          ? t("routinesUi.photoCheck.titleEdit")
          : t("routinesUi.photoCheck.titleCreate")
      }
      subtitle={t("health.photoCheck.subtitle")}
      icon="📸"
      ctaLabel={
        editingRoutine
          ? t("routinesUi.shared.saveChanges")
          : t("routinesUi.shared.createRoutine")
      }
      ctaColor={ACCENT}
      onCtaPress={handleSave}
      backgroundColor={C.cream}
    >
      {/* Body Areas — collapsible multi-select behind a boxed summary header
          (matches ScheduleBlock's Frequency header). Multi-select, so picks do
          NOT auto-collapse; a second header tap closes it. */}
      <TouchableOpacity
        testID="photo-bodyareas-toggle"
        onPress={() => setBodyAreasExpanded((e) => !e)}
        accessibilityRole="button"
        accessibilityState={{ expanded: !!bodyAreasExpanded }}
        activeOpacity={0.7}
        style={{
          backgroundColor: C.card,
          borderRadius: 12,
          padding: 12,
          borderWidth: 1.5,
          borderColor: C.peach,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: bodyAreasExpanded ? 8 : 24,
        }}
      >
        <Text style={{ fontSize: 13, fontWeight: "700", color: C.warmBrown }}>
          {t("routinesUi.photoCheck.bodyAreas")}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text
            testID="photo-bodyareas-value"
            style={{ fontSize: 15, fontWeight: "600", color: C.mutedBrown }}
          >
            {bodyAreasSummary}
          </Text>
          <Text style={{ fontSize: 12, color: C.mutedBrown }}>
            {bodyAreasExpanded ? "▲" : "▼"}
          </Text>
        </View>
      </TouchableOpacity>
      {bodyAreasExpanded && (
      <View style={{ gap: 10, marginBottom: 24 }}>
        {BODY_AREAS.filter(
          (area) => bodyAreaFits(species, area.value) || selectedBodyAreas.includes(area.value),
        ).map((area) => {
          const isSelected = selectedBodyAreas.includes(area.value);
          return (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              key={area.value}
              onPress={() => toggleBodyArea(area.value)}
              style={{
                backgroundColor: isSelected ? ACCENT + "20" : C.card,
                borderRadius: 14,
                padding: 16,
                borderWidth: 1.5,
                borderColor: isSelected ? ACCENT : C.peach,
                flexDirection: "row",
                alignItems: "center",
              }}
            >
              {isSelected && (
                <View
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 12,
                    backgroundColor: ACCENT,
                    justifyContent: "center",
                    alignItems: "center",
                    marginRight: 10,
                  }}
                >
                  <Check size={14} color="#FFF" strokeWidth={3} />
                </View>
              )}
              <Text style={{ fontSize: 28, marginRight: 12 }}>{area.icon}</Text>
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: 15,
                    fontWeight: isSelected ? "700" : "600",
                    color: isSelected ? ACCENT : C.warmBrown,
                  }}
                >
                  {speciesT(t, species, `routineCard.areas.${area.value}`)}
                </Text>
                <Text style={{ fontSize: 12, color: C.mutedBrown }}>
                  {t("routinesUi.photoCheck.recommended", {
                    cadence: cadenceLabel(t, area.defaultFreq, ROUTINE_FREQUENCY.MONTHLY),
                  })}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>
      )}

      {/* Schedule Mode Selection */}
      {selectedBodyAreas.length > 0 && (
        <>
          <Text
            style={{
              fontSize: 15,
              fontWeight: "700",
              color: C.warmBrown,
              marginBottom: 12,
            }}
          >
            {t("routinesUi.photoCheck.schedule")}
          </Text>
          <View style={{ gap: 8, marginBottom: 20 }}>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => handleScheduleModeChange("same")}
              style={{
                backgroundColor: scheduleMode === "same" ? ACCENT + "20" : C.card,
                borderRadius: 12,
                padding: 14,
                borderWidth: 1.5,
                borderColor: scheduleMode === "same" ? ACCENT : C.peach,
              }}
            >
              <Text
                style={{
                  fontSize: 15,
                  fontWeight: scheduleMode === "same" ? "700" : "600",
                  color: scheduleMode === "same" ? ACCENT : C.warmBrown,
                }}
              >
                {t("routinesUi.photoCheck.useSameScheduleForAll")}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => handleScheduleModeChange("custom")}
              style={{
                backgroundColor:
                  scheduleMode === "custom" ? ACCENT + "20" : C.card,
                borderRadius: 12,
                padding: 14,
                borderWidth: 1.5,
                borderColor: scheduleMode === "custom" ? ACCENT : C.peach,
              }}
            >
              <Text
                style={{
                  fontSize: 15,
                  fontWeight: scheduleMode === "custom" ? "700" : "600",
                  color: scheduleMode === "custom" ? ACCENT : C.warmBrown,
                }}
              >
                {t("routinesUi.photoCheck.customizePerArea")}
              </Text>
            </TouchableOpacity>
          </View>
        </>
      )}

      {/* Same Schedule for All */}
      {selectedBodyAreas.length > 0 && scheduleMode === "same" && (
        <>
          {/* Schedule — date, time, frequency (full cadence list), conditional
              sub-controls, and early reminder */}
          <ScheduleBlock
            value={scheduleFromItem(sharedSchedule)}
            onChange={(schedule) =>
              setSharedSchedule((prev) => ({ ...prev, ...schedule }))
            }
            color={ACCENT}
            style={{ marginBottom: 20 }}
            testID="schedule-shared"
          />

          <View
            style={{
              backgroundColor: C.card,
              borderRadius: 16,
              padding: 16,
              borderWidth: 1,
              borderColor: C.peach,
              marginBottom: 16,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 14,
              }}
            >
              <Text
                style={{
                  flexShrink: 1,
                  fontSize: 15,
                  fontWeight: "600",
                  color: C.warmBrown,
                }}
              >
                {t("routinesUi.photoCheck.reminderEnabled")}
              </Text>
              <Switch
                accessibilityLabel={t("routinesUi.photoCheck.reminderEnabled")}
                value={sharedSchedule.reminderEnabled}
                onValueChange={(value) =>
                  setSharedSchedule((prev) => ({
                    ...prev,
                    reminderEnabled: value,
                  }))
                }
                trackColor={{ false: C.sand, true: C.sage + "60" }}
                thumbColor={sharedSchedule.reminderEnabled ? C.sage : C.peach}
              />
            </View>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <Text
                style={{
                  flexShrink: 1,
                  fontSize: 15,
                  fontWeight: "600",
                  color: C.warmBrown,
                }}
              >
                {t("routinesUi.photoCheck.timeSensitive")}
              </Text>
              <Switch
                accessibilityLabel={t("routinesUi.photoCheck.timeSensitive")}
                value={sharedSchedule.timeSensitive}
                onValueChange={(value) =>
                  setSharedSchedule((prev) => ({
                    ...prev,
                    timeSensitive: value,
                  }))
                }
                trackColor={{ false: C.sand, true: C.coral + "60" }}
                thumbColor={sharedSchedule.timeSensitive ? C.coral : C.peach}
              />
            </View>
          </View>

          <Text
            style={{
              fontSize: 15,
              fontWeight: "700",
              color: C.warmBrown,
              marginBottom: 12,
            }}
          >
            {t("routinesUi.photoCheck.notesOptional")}
          </Text>
          <TextInput
            accessibilityLabel={t("routinesUi.photoCheck.notesOptional")}
            value={sharedSchedule.notes}
            onChangeText={(value) =>
              setSharedSchedule((prev) => ({ ...prev, notes: value }))
            }
            placeholder={t("health.photoCheck.whatToLookForPlaceholder")}
            placeholderTextColor={C.mutedBrown}
            multiline
            numberOfLines={3}
            style={{
              backgroundColor: C.card,
              borderRadius: 12,
              padding: 12,
              fontSize: 14,
              color: C.warmBrown,
              borderWidth: 1,
              borderColor: C.peach,
              textAlignVertical: "top",
              marginBottom: 24,
            }}
          />
        </>
      )}

      {/* Custom Schedule Per Area */}
      {selectedBodyAreas.length > 0 && scheduleMode === "custom" && (
        <>
          <Text
            style={{
              fontSize: 15,
              fontWeight: "700",
              color: C.warmBrown,
              marginBottom: 12,
            }}
          >
            {t("routinesUi.photoCheck.customSchedules")}
          </Text>
          {selectedBodyAreas.map((areaValue) => {
            const area = BODY_AREAS.find((a) => a.value === areaValue);
            const schedule =
              customSchedules[areaValue] || newPhotoSchedule(area?.defaultFreq);
            const isExpanded = expandedAreas[areaValue];
            const isDayCadence =
              schedule.frequency === ROUTINE_FREQUENCY.WEEKLY ||
              schedule.frequency === ROUTINE_FREQUENCY.BIWEEKLY;
            const dayLabel =
              isDayCadence && schedule.days?.length
                ? ` · ${schedule.days.map((d) => dayChipLabel(t, d)).join(", ")}`
                : "";

            return (
              <View
                key={areaValue}
                style={{
                  backgroundColor: C.card,
                  borderRadius: 14,
                  padding: 16,
                  borderWidth: 1.5,
                  borderColor: C.peach,
                  marginBottom: 12,
                }}
              >
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => toggleExpandArea(areaValue)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      flex: 1,
                    }}
                  >
                    <Text style={{ fontSize: 24, marginRight: 10 }}>
                      {area?.icon}
                    </Text>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{
                          fontSize: 15,
                          fontWeight: "700",
                          color: C.warmBrown,
                        }}
                      >
                        {area ? t(`routineCard.areas.${area.value}`) : null}
                      </Text>
                      <Text style={{ fontSize: 12, color: C.mutedBrown }}>
                        {cadenceLabel(t, schedule.frequency, ROUTINE_FREQUENCY.MONTHLY)}
                        {dayLabel} {t("routinesUi.photoCheck.atTime", { time: schedule.preferredTime })}
                      </Text>
                    </View>
                  </View>
                  {isExpanded ? (
                    <ChevronUp size={20} color={C.mutedBrown} />
                  ) : (
                    <ChevronDown size={20} color={C.mutedBrown} />
                  )}
                </TouchableOpacity>

                {isExpanded && (
                  <View
                    style={{
                      marginTop: 16,
                      paddingTop: 16,
                      borderTopWidth: 1,
                      borderTopColor: C.peach,
                    }}
                  >
                    {/* Schedule — date, time, frequency (full cadence list),
                        conditional sub-controls, and early reminder */}
                    <ScheduleBlock
                      value={scheduleFromItem(schedule)}
                      onChange={(next) =>
                        handleCustomScheduleChange(areaValue, next)
                      }
                      color={ACCENT}
                      style={{ marginBottom: 12 }}
                      testID={`schedule-${areaValue}`}
                    />

                    {/* Toggles */}
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginBottom: 8,
                      }}
                    >
                      <Text
                        style={{
                          flexShrink: 1,
                          fontSize: 13,
                          fontWeight: "600",
                          color: C.warmBrown,
                        }}
                      >
                        {t("routinesUi.photoCheck.reminderEnabled")}
                      </Text>
                      <Switch
                        accessibilityLabel={t("routinesUi.photoCheck.reminderEnabled")}
                        value={schedule.reminderEnabled}
                        onValueChange={(val) =>
                          updateCustomScheduleField(
                            areaValue,
                            "reminderEnabled",
                            val,
                          )
                        }
                        trackColor={{ false: C.sand, true: C.sage + "60" }}
                        thumbColor={schedule.reminderEnabled ? C.sage : C.peach}
                      />
                    </View>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginBottom: 8,
                      }}
                    >
                      <Text
                        style={{
                          flexShrink: 1,
                          fontSize: 13,
                          fontWeight: "600",
                          color: C.warmBrown,
                        }}
                      >
                        {t("routinesUi.photoCheck.timeSensitive")}
                      </Text>
                      <Switch
                        accessibilityLabel={t("routinesUi.photoCheck.timeSensitive")}
                        value={schedule.timeSensitive}
                        onValueChange={(val) =>
                          updateCustomScheduleField(
                            areaValue,
                            "timeSensitive",
                            val,
                          )
                        }
                        trackColor={{ false: C.sand, true: C.coral + "60" }}
                        thumbColor={schedule.timeSensitive ? C.coral : C.peach}
                      />
                    </View>

                    {/* Notes */}
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: "700",
                        color: C.warmBrown,
                        marginBottom: 8,
                      }}
                    >
                      {t("routinesUi.photoCheck.notesOptional")}
                    </Text>
                    <TextInput
                      accessibilityLabel={t("routinesUi.photoCheck.notesOptional")}
                      value={schedule.notes}
                      onChangeText={(val) =>
                        updateCustomScheduleField(areaValue, "notes", val)
                      }
                      placeholder={t("health.photoCheck.whatToLookForPlaceholder")}
                      placeholderTextColor={C.mutedBrown}
                      multiline
                      numberOfLines={2}
                      style={{
                        backgroundColor: C.sand,
                        borderRadius: 10,
                        padding: 10,
                        fontSize: 13,
                        color: C.warmBrown,
                        borderWidth: 1,
                        borderColor: C.peach,
                        textAlignVertical: "top",
                      }}
                    />
                  </View>
                )}
              </View>
            );
          })}
        </>
      )}
    </KeyboardSafeFormModal>
  );
}
