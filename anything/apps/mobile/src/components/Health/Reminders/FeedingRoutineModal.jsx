import { COLORS } from "@/constants/theme";
import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Alert,
} from "react-native";
import { Switch } from "@/components/ui/Switch";
import { X, Plus, Trash2, ChevronDown, ChevronUp } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { ROUTINE_TYPES, ROUTINE_FREQUENCY } from "@/data/routinesData";
import TimeField from "@/components/TimeField";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import useFormBaseline from "@/hooks/useFormBaseline";
import { displayMealName } from "@/utils/mealNames";
import { useSafeInsetsOrZero } from "@/hooks/useSheetInsets";
import { SheetModal } from "@/components/SheetModal";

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

const DEFAULT_MEALS = {
  1: [
    {
      name: "Meal",
      time: "12:00",
      frequency: ROUTINE_FREQUENCY.DAILY,
      days: [],
      reminderEnabled: true,
      timeSensitive: false,
      notes: "",
    },
  ],
  2: [
    {
      name: "Breakfast",
      time: "08:00",
      frequency: ROUTINE_FREQUENCY.DAILY,
      days: [],
      reminderEnabled: true,
      timeSensitive: false,
      notes: "",
    },
    {
      name: "Dinner",
      time: "20:00",
      frequency: ROUTINE_FREQUENCY.DAILY,
      days: [],
      reminderEnabled: true,
      timeSensitive: false,
      notes: "",
    },
  ],
  3: [
    {
      name: "Breakfast",
      time: "08:00",
      frequency: ROUTINE_FREQUENCY.DAILY,
      days: [],
      reminderEnabled: true,
      timeSensitive: false,
      notes: "",
    },
    {
      name: "Lunch",
      time: "13:00",
      frequency: ROUTINE_FREQUENCY.DAILY,
      days: [],
      reminderEnabled: true,
      timeSensitive: false,
      notes: "",
    },
    {
      name: "Dinner",
      time: "19:00",
      frequency: ROUTINE_FREQUENCY.DAILY,
      days: [],
      reminderEnabled: true,
      timeSensitive: false,
      notes: "",
    },
  ],
};

export default function FeedingRoutineModal({
  visible,
  onClose,
  onSave,
  editingRoutine,
  // Persists removing one meal of a SAVED routine right away (RoutinesTab.handleDeleteItem).
  onDeleteItem,
  petName,
}) {
  const { t } = useTranslation();
  const { bottom: bottomInset } = useSafeInsetsOrZero();
  const petLabel = petName || t("healthDataUi.yourPetLower");
  // The preset meals are named in the app language (they were saved as "Breakfast" / "Dinner" in Spanish too, and
  // those names show in reminders and notifications; QA night 2026-12-05 N-10). Same as WalkRoutineModal.
  const localizeMealNames = (list) =>
    list.map((m) => {
      if (m.name === "Meal") return { ...m, name: t("walkRoutine.mealName") };
      if (m.name === "Breakfast") return { ...m, name: t("walkRoutine.breakfast") };
      if (m.name === "Lunch") return { ...m, name: t("walkRoutine.lunch") };
      if (m.name === "Dinner") return { ...m, name: t("walkRoutine.dinner") };
      return m;
    });

  const [step, setStep] = useState("count"); // 'count' or 'details'
  const [mealCount, setMealCount] = useState(2);
  const [meals, setMeals] = useState(() => localizeMealNames(DEFAULT_MEALS[2]));
  const [expandedMeal, setExpandedMeal] = useState(0); // Track which meal card is expanded
  // A SAVED routine (or one from smart entry) may still hold the English stock names: shown in the app
  // language when it is edited (R3-5-05).
  const mealName = (name) => displayMealName(name, (key, en) => t(key, { defaultValue: en }));

  useEffect(() => {
    if (editingRoutine) {
      setStep("details");
      // Migrate old routines to new structure
      const migratedMeals = (editingRoutine.meals || DEFAULT_MEALS[2]).map(
        (meal) => ({
          name: mealName(meal.name || "Meal"),
          time: meal.time || "12:00",
          frequency:
            meal.frequency ||
            editingRoutine.frequency ||
            ROUTINE_FREQUENCY.DAILY,
          days: meal.days || editingRoutine.days || [],
          reminderEnabled:
            meal.reminderEnabled ?? editingRoutine.notificationEnabled ?? true,
          timeSensitive:
            meal.timeSensitive ?? editingRoutine.timeSensitive ?? false,
          notes: meal.notes || "",
        }),
      );
      setMeals(migratedMeals);
      setMealCount(migratedMeals.length);
      setExpandedMeal(0);
    } else {
      setStep("count");
      setMealCount(2);
      setMeals(localizeMealNames(DEFAULT_MEALS[2]));
      setExpandedMeal(0);
    }
  }, [editingRoutine, visible]);
  // Android Back / X on edited meals asks before throwing them away (R2-F-11). Picking the meal
  // count alone (defaults) is not an edit.
  const isDirty = useFormBaseline(meals, { visible, resetKeys: [editingRoutine] });

  const handleCountSelect = (count) => {
    setMealCount(count);
    setMeals(localizeMealNames(DEFAULT_MEALS[count] || DEFAULT_MEALS[2]));
    setStep("details");
    setExpandedMeal(0);
  };

  const handleMealChange = (index, field, value) => {
    const updated = [...meals];
    updated[index] = { ...updated[index], [field]: value };
    setMeals(updated);
  };

  const handleAddMeal = () => {
    const newMeal = {
      id: `meal_${meals.length + 1}`,
      name: mealName("Snack"),
      time: "15:00",
      frequency: ROUTINE_FREQUENCY.DAILY,
      days: [],
      reminderEnabled: true,
      timeSensitive: false,
      notes: "",
    };
    setMeals([...meals, newMeal]);
    setMealCount(meals.length + 1);
    setExpandedMeal(meals.length); // Expand the newly added meal
  };

  const removeMealLocally = (index) => {
    const updated = meals.filter((_, i) => i !== index);
    setMeals(updated);
    setMealCount(updated.length);
    // Adjust expanded meal if needed
    if (expandedMeal >= updated.length) {
      setExpandedMeal(Math.max(0, updated.length - 1));
    }
  };

  // Trash on a meal. A SAVED routine persists it right away through the parent
  // (RoutinesTab.handleDeleteItem → routinesStore.removeRoutineItem) after a confirmation; before,
  // it only changed this form, so closing without Save brought the meal back (night run 2026-12-02,
  // PR 3). A routine keeps at least one meal (delete the whole routine from its card instead).
  const handleRemoveMeal = (index) => {
    if (meals.length <= 1) {
      Alert.alert(t("feeding.minMealsTitle"), t("feeding.minMealsBody"));
      return;
    }
    if (!editingRoutine?.id || !onDeleteItem) {
      removeMealLocally(index);
      return;
    }
    Alert.alert(t("feeding.removeMealTitle"), t("feeding.removeMealBody"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("common.delete"),
        style: "destructive",
        onPress: async () => {
          const result = await onDeleteItem({
            routineId: editingRoutine.id,
            type: ROUTINE_TYPES.FEEDING,
            index,
          });
          if (!result?.ok || result.status === "deletedRoutine") return;
          removeMealLocally(index);
        },
      },
    ]);
  };

  const toggleDay = (mealIndex, day) => {
    const meal = meals[mealIndex];
    const currentDays = meal.days || [];
    let newDays;
    if (currentDays.includes(day)) {
      newDays = currentDays.filter((d) => d !== day);
    } else {
      newDays = [...currentDays, day].sort();
    }
    handleMealChange(mealIndex, "days", newDays);
  };

  const handleSave = () => {
    // A name or note of only spaces became the reminder's title or text, so the notification read blank.
    // Trimmed, an empty name falls back to "Meal" and an empty note to "Time for <meal>" (reminderGenerator).
    const cleanMeals = meals.map((m) => ({
      ...m,
      name: typeof m.name === "string" ? m.name.trim() : m.name,
      notes: typeof m.notes === "string" ? m.notes.trim() : m.notes,
    }));
    const routine = {
      type: ROUTINE_TYPES.FEEDING,
      petId: editingRoutine?.petId ?? null,
      // Editing keeps the routine's current state: a PAUSED routine must not silently resume on save.
      isActive: editingRoutine?.isActive ?? true,
      meals: cleanMeals,
      times: cleanMeals.map((m) => m.time),
      // For backward compatibility with old structure
      frequency: ROUTINE_FREQUENCY.CUSTOM, // Mark as custom since each meal has its own schedule
      days: [],
      notificationEnabled: cleanMeals.some((m) => m.reminderEnabled),
      timeSensitive: cleanMeals.some((m) => m.timeSensitive),
      notes: cleanMeals
        .map((m) => m.notes)
        .filter(Boolean)
        .join("; "),
      title: "Feeding",
      description: `${meals.length} meal${meals.length > 1 ? "s" : ""} per day`,
    };

    if (editingRoutine) {
      routine.id = editingRoutine.id;
    }

    // The routines screen closes this sheet once the routine is stored. A failed save leaves it open with
    // everything as typed (closing first threw the person's input away behind the error message).
    onSave(routine);
  };

  // Step 1: Meal Count Selection
  if (step === "count" && !editingRoutine) {
    return (
      <SheetModal visible={visible} animationType="slide" transparent={true} onRequestClose={onClose}>
        <View
          style={{
            flex: 1,
            backgroundColor: "transparent" /* dim drawn by SheetModal */,
            justifyContent: "flex-end",
          }}
        >
          <View
            style={{
              backgroundColor: C.cream,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              paddingBottom: Math.max(40, bottomInset + 16),
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                padding: 20,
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
                  {t("routinesUi.feeding.feedingRoutine")}
                </Text>
                <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                  {t("routinesUi.feeding.howManyMeals", { name: petLabel })}
                </Text>
              </View>
              <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                onPress={onClose}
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

            <View style={{ padding: 20, gap: 12 }}>
              {[1, 2, 3].map((count) => (
                <TouchableOpacity
                  key={count}
                  accessibilityRole="button"
                  onPress={() => handleCountSelect(count)}
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 16,
                    padding: 20,
                    borderWidth: 1.5,
                    borderColor: C.peach,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 18,
                      fontWeight: "700",
                      color: C.warmBrown,
                      textAlign: "center",
                    }}
                  >
                    {t("routinesUi.shared.mealsPerDay", { count })}
                  </Text>
                </TouchableOpacity>
              ))}

              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => {
                  setMealCount(2);
                  setMeals(localizeMealNames(DEFAULT_MEALS[2]));
                  setStep("details");
                }}
                style={{
                  backgroundColor: C.sand,
                  borderRadius: 16,
                  padding: 20,
                  borderWidth: 1.5,
                  borderColor: C.peach,
                }}
              >
                <Text
                  style={{
                    fontSize: 18,
                    fontWeight: "700",
                    color: C.mutedBrown,
                    textAlign: "center",
                  }}
                >
                  {t("routinesUi.feeding.custom")}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </SheetModal>
    );
  }

  // Step 2: Details with meal-specific schedules
  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onClose}
      isDirty={isDirty}
      variant="screen"
      backgroundColor={C.cream}
      contentContainerStyle={{ padding: 20, paddingBottom: 24 }}
      header={({ requestClose }) => (
        <>
          {/* Header */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              padding: 20,
              paddingTop: 12,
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
                {editingRoutine
                  ? t("routinesUi.feeding.titleEdit")
                  : t("routinesUi.feeding.titleCreate")}
              </Text>
              <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                {t("routinesUi.feeding.setMealSpecificSchedules")}
              </Text>
            </View>
            <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              onPress={requestClose}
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
        </>
      )}
      footer={(
        <>
          {/* Save Button - Fixed at bottom */}
          <View
            style={{
              padding: 20,
              borderTopWidth: 1,
              borderTopColor: C.peach,
              backgroundColor: C.cream,
            }}
          >
            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleSave}
              style={{
                backgroundColor: C.coral,
                borderRadius: 14,
                paddingVertical: 16,
                alignItems: "center",
              }}
            >
              <Text style={{ fontSize: 16, fontWeight: "700", color: "#FFF" }}>
                {editingRoutine
                  ? t("routinesUi.shared.saveChanges")
                  : t("routinesUi.shared.createRoutine")}
              </Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    >
      {/* Meals Section */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 12,
        }}
      >
        <Text
          style={{
            fontSize: 15,
            fontWeight: "700",
            color: C.warmBrown,
          }}
        >
          {t("routinesUi.feeding.meals")}
        </Text>
        <Text style={{ fontSize: 13, color: C.mutedBrown }}>
          {t("routinesUi.feeding.tapToExpand")}
        </Text>
      </View>

      {/* Meal Cards */}
      {meals.map((meal, index) => {
        const isExpanded = expandedMeal === index;
        return (
          <View
            key={index}
            style={{
              backgroundColor: C.card,
              borderRadius: 16,
              padding: 16,
              borderWidth: 1.5,
              borderColor: isExpanded ? C.coral : C.peach,
              marginBottom: 12,
            }}
          >
            {/* Meal Header - Always Visible */}
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: isExpanded }}
              onPress={() => setExpandedMeal(isExpanded ? -1 : index)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: 16,
                    fontWeight: "700",
                    color: C.warmBrown,
                    marginBottom: 2,
                  }}
                >
                  {meal.name || t("healthDataUi.ui.mealN", { n: index + 1 })}
                </Text>
                <Text style={{ fontSize: 13, color: C.mutedBrown }}>
                  {meal.time} •{" "}
                  {meal.frequency === ROUTINE_FREQUENCY.DAILY
                    ? t("routinesUi.feeding.everyDay")
                    : meal.frequency === ROUTINE_FREQUENCY.WEEKDAYS
                      ? t("routinesUi.feeding.weekdays")
                      : meal.frequency === ROUTINE_FREQUENCY.WEEKENDS
                        ? t("routinesUi.feeding.weekends")
                        : t("routinesUi.feeding.customDays")}
                </Text>
              </View>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                {meals.length > 1 && (
                  <TouchableOpacity accessibilityLabel={t("common.delete")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    onPress={() => handleRemoveMeal(index)}
                    style={{ padding: 4 }}
                  >
                    <Trash2 size={18} color={C.coral} />
                  </TouchableOpacity>
                )}
                {isExpanded ? (
                  <ChevronUp size={20} color={C.mutedBrown} />
                ) : (
                  <ChevronDown size={20} color={C.mutedBrown} />
                )}
              </View>
            </TouchableOpacity>

            {/* Expanded Content */}
            {isExpanded && (
              <View style={{ marginTop: 16 }}>
                {/* Meal Name */}
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: C.mutedBrown,
                    marginBottom: 6,
                  }}
                >
                  {t("routinesUi.feeding.mealName")}
                </Text>
                <TextInput
                  accessibilityLabel={t("routinesUi.feeding.mealName")}
                  value={meal.name}
                  onChangeText={(text) =>
                    handleMealChange(index, "name", text)
                  }
                  placeholder={t("routinesUi.feeding.exampleBreakfast")}
                  placeholderTextColor={C.mutedBrown}
                  style={{
                    backgroundColor: C.sand,
                    borderRadius: 12,
                    padding: 12,
                    fontSize: 15,
                    color: C.warmBrown,
                    marginBottom: 12,
                  }}
                />

                {/* Meal Time */}
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: C.mutedBrown,
                    marginBottom: 6,
                  }}
                >
                  {t("routinesUi.feeding.time")}
                </Text>
                <View style={{ marginBottom: 16 }}>
                  <TimeField
                    value={meal.time}
                    onChange={(time) =>
                      handleMealChange(index, "time", time)
                    }
                    fieldStyle={{
                      backgroundColor: C.sand,
                      borderWidth: 0,
                    }}
                  />
                </View>

                {/* Repeat Frequency */}
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: C.mutedBrown,
                    marginBottom: 8,
                  }}
                >
                  {t("routinesUi.feeding.repeat")}
                </Text>
                <View style={{ gap: 8, marginBottom: 12 }}>
                  {[
                    { value: ROUTINE_FREQUENCY.DAILY, label: t("routinesUi.feeding.everyDay") },
                    {
                      value: ROUTINE_FREQUENCY.WEEKDAYS,
                      label: t("routinesUi.feeding.weekdays"),
                    },
                    {
                      value: ROUTINE_FREQUENCY.WEEKENDS,
                      label: t("routinesUi.feeding.weekends"),
                    },
                    {
                      value: ROUTINE_FREQUENCY.CUSTOM,
                      label: t("routinesUi.feeding.customDays"),
                    },
                  ].map((option) => (
                    <TouchableOpacity
                      key={option.value}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: meal.frequency === option.value }}
                      onPress={() =>
                        handleMealChange(index, "frequency", option.value)
                      }
                      style={{
                        backgroundColor:
                          meal.frequency === option.value
                            ? C.sage + "20"
                            : C.sand,
                        borderRadius: 12,
                        padding: 12,
                        borderWidth: 1.5,
                        borderColor:
                          meal.frequency === option.value
                            ? C.sage
                            : C.peach,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 14,
                          fontWeight:
                            meal.frequency === option.value ? "700" : "600",
                          color:
                            meal.frequency === option.value
                              ? C.sage
                              : C.warmBrown,
                        }}
                      >
                        {option.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* Custom Days Selection */}
                {meal.frequency === ROUTINE_FREQUENCY.CUSTOM && (
                  <View style={{ marginBottom: 16 }}>
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: "600",
                        color: C.mutedBrown,
                        marginBottom: 8,
                      }}
                    >
                      {t("routinesUi.feeding.selectDays")}
                    </Text>
                    <View
                      style={{
                        flexDirection: "row",
                        flexWrap: "wrap",
                        gap: 8,
                      }}
                    >
                      {[
                        "mon",
                        "tue",
                        "wed",
                        "thu",
                        "fri",
                        "sat",
                        "sun",
                      ].map((dayId, dayIndex) => {
                        const isSelected = (meal.days || []).includes(
                          dayIndex,
                        );
                        return (
                          <TouchableOpacity
                            key={dayIndex}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: isSelected }}
                            onPress={() => toggleDay(index, dayIndex)}
                            style={{
                              width: 45,
                              height: 45,
                              borderRadius: 23,
                              backgroundColor: isSelected ? C.sage : C.sand,
                              justifyContent: "center",
                              alignItems: "center",
                              borderWidth: 1,
                              borderColor: isSelected ? C.sage : C.peach,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 11,
                                fontWeight: "700",
                                color: isSelected ? "#FFF" : C.mutedBrown,
                              }}
                            >
                              {t(`walkItem.days.${dayId}`)}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                )}

                {/* Reminder Settings */}
                <View
                  style={{
                    backgroundColor: C.sand,
                    borderRadius: 12,
                    padding: 12,
                    marginBottom: 12,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: 10,
                    }}
                  >
                    <Text
                      style={{
                        flexShrink: 1,
                        fontSize: 14,
                        fontWeight: "600",
                        color: C.warmBrown,
                      }}
                    >
                      {t("routinesUi.feeding.reminderEnabled")}
                    </Text>
                    <Switch
                      accessibilityLabel={t("routinesUi.feeding.reminderEnabled")}
                      value={meal.reminderEnabled}
                      onValueChange={(value) =>
                        handleMealChange(index, "reminderEnabled", value)
                      }
                      trackColor={{ false: C.peach, true: C.sage + "60" }}
                      thumbColor={meal.reminderEnabled ? C.sage : C.peach}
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
                        fontSize: 14,
                        fontWeight: "600",
                        color: C.warmBrown,
                      }}
                    >
                      {t("routinesUi.feeding.timeSensitive")}
                    </Text>
                    <Switch
                      accessibilityLabel={t("routinesUi.feeding.timeSensitive")}
                      value={meal.timeSensitive}
                      onValueChange={(value) =>
                        handleMealChange(index, "timeSensitive", value)
                      }
                      trackColor={{ false: C.peach, true: C.coral + "60" }}
                      thumbColor={meal.timeSensitive ? C.coral : C.peach}
                    />
                  </View>
                </View>

                {/* Notes */}
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: C.mutedBrown,
                    marginBottom: 6,
                  }}
                >
                  {t("routinesUi.feeding.notesOptional")}
                </Text>
                <TextInput
                  accessibilityLabel={t("routinesUi.feeding.notesOptional")}
                  value={meal.notes}
                  onChangeText={(text) =>
                    handleMealChange(index, "notes", text)
                  }
                  placeholder={t("routinesUi.feeding.exampleMorningKibbleWithSupplement")}
                  placeholderTextColor={C.mutedBrown}
                  multiline
                  numberOfLines={2}
                  style={{
                    backgroundColor: C.sand,
                    borderRadius: 12,
                    padding: 12,
                    fontSize: 14,
                    color: C.warmBrown,
                    textAlignVertical: "top",
                    minHeight: 60,
                  }}
                />
              </View>
            )}
          </View>
        );
      })}

      {/* Add Meal Button */}
      <TouchableOpacity
        accessibilityRole="button"
        onPress={handleAddMeal}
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
          marginBottom: 24,
        }}
      >
        <Plus size={18} color={C.mutedBrown} />
        <Text
          style={{ flexShrink: 1, fontSize: 15, fontWeight: "600", color: C.mutedBrown }}
        >
          {t("routinesUi.feeding.addAnotherMeal")}
        </Text>
      </TouchableOpacity>
    </KeyboardSafeSheet>
  );
}
