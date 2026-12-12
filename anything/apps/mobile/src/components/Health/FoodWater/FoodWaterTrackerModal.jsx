import React, { useState } from "react";
import useSingleFlight from "@/hooks/useSingleFlight";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  TextInput,
  ActivityIndicator,
} from "react-native";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import {
  X,
  Check,
  Coffee,
  UtensilsCrossed,
  Droplet,
} from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePageSheetTopInset } from "@/hooks/useSheetInsets";
import { useTranslation } from "react-i18next";
import useCloseTimer from "@/hooks/useCloseTimer";
import useFormBaseline from "@/hooks/useFormBaseline";
import useDiscardGuard from "@/hooks/useDiscardGuard";
import { useLogFood } from "@/hooks/useHealthTracking";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { petT } from "@/utils/speciesCopy";
import { keyboardFirstBack } from "@/utils/keyboardFirstBack";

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

// Default meal configuration
const defaultMeal = {
  breakfast: {
    foodName: "Regular food",
    amount: "1 cup",
    appetite: "normal",
    finishedMeal: "yes",
    vomiting: false,
  },
  lunch: {
    foodName: "Regular food",
    amount: "0.5 cup",
    appetite: "normal",
    finishedMeal: "yes",
    vomiting: false,
  },
  dinner: {
    foodName: "Regular food",
    amount: "1 cup",
    appetite: "normal",
    finishedMeal: "yes",
    vomiting: false,
  },
};

// Appetite and water-intake chips store "low" / "normal" / "high"; the label is the app language (it printed the raw
// English key; QA night 2026-12-05 N-05).
const LEVEL_LABEL_KEYS = {
  low: "health.feeding.appetiteLow",
  normal: "health.feeding.appetiteNormal",
  high: "health.feeding.appetiteHigh",
};

export default function FoodWaterTrackerModal({
  visible,
  onClose,
  initialType = "food",
}) {
  const { t } = useTranslation();
  const { data: currentPet } = useCurrentPet();
  const closeTimer = useCloseTimer(visible);
  const insets = useSafeAreaInsets();
  // iOS pageSheets already start below the status bar; only Android (full-screen, edge-to-edge) needs it.
  const sheetTop = usePageSheetTopInset();
  const logFoodMutation = useLogFood();
  const [step, setStep] = useState("type"); // type, quickChoice, foodForm, waterForm, confirmation
  const [trackingType, setTrackingType] = useState(initialType);
  const [showConfirmation, setShowConfirmation] = useState(false);

  // Food form state
  const [mealType, setMealType] = useState("breakfast");
  const [foodName, setFoodName] = useState("");
  const [amount, setAmount] = useState("");
  const [appetite, setAppetite] = useState("normal");
  const [finishedMeal, setFinishedMeal] = useState("yes");
  const [vomiting, setVomiting] = useState(false);
  const [foodNotes, setFoodNotes] = useState("");

  // Water form state
  const [waterIntake, setWaterIntake] = useState("normal");
  const [moreThirsty, setMoreThirsty] = useState(false);
  const [lessThirsty, setLessThirsty] = useState(false);
  const [waterNotes, setWaterNotes] = useState("");

  const resetForm = () => {
    setStep("type");
    setTrackingType(initialType);
    setShowConfirmation(false);
    setMealType("breakfast");
    setFoodName("");
    setAmount("");
    setAppetite("normal");
    setFinishedMeal("yes");
    setVomiting(false);
    setFoodNotes("");
    setWaterIntake("normal");
    setMoreThirsty(false);
    setLessThirsty(false);
    setWaterNotes("");
  };

  // One tap, one log: the save buttons were disabled only through isPending, which turns true after a re-render,
  // so a quick double tap on a busy phone logged the same entry twice (Pee / Vomit got the same fix, night run 2).
  const singleFlight = useSingleFlight();
  const handleQuickLog = () => singleFlight(async () => {
    // Determine current meal type based on time
    const hour = new Date().getHours();
    let currentMealType = "breakfast";
    if (hour >= 11 && hour < 16) currentMealType = "lunch";
    else if (hour >= 16) currentMealType = "dinner";

    const defaultData = defaultMeal[currentMealType];

    try {
      await logFoodMutation.mutateAsync({
        mealType: currentMealType,
        ...defaultData,
        notes: "",
      });

      setShowConfirmation(true);
      closeTimer.schedule(() => {
        resetForm();
        onClose();
      }, 1500);
    } catch (error) {
      // Error already handled by mutation
      console.error("Quick log failed:", error);
    }
  });

  const handleDetailedFoodSubmit = () => singleFlight(async () => {
    try {
      await logFoodMutation.mutateAsync({
        mealType,
        foodName,
        amount,
        appetite,
        finishedMeal,
        vomiting,
        notes: foodNotes,
      });

      setShowConfirmation(true);
      closeTimer.schedule(() => {
        resetForm();
        onClose();
      }, 1500);
    } catch (error) {
      // Error already handled by mutation
      console.error("Detailed food submit failed:", error);
    }
  });

  const handleWaterSubmit = () => singleFlight(async () => {
    try {
      await logFoodMutation.mutateAsync({
        mealType: "water",
        waterIntake,
        notes: waterNotes,
      });

      setShowConfirmation(true);
      closeTimer.schedule(() => {
        resetForm();
        onClose();
      }, 1500);
    } catch (error) {
      // Error already handled by mutation
      console.error("Water submit failed:", error);
    }
  });

  const handleClose = () => {
    closeTimer.clear();
    resetForm();
    onClose();
  };
  // Android Back / X with typed details asks before throwing them away (R2-C-16); after the save
  // ("Saved!" / the warning) there is nothing to lose.
  const fieldsDirty = useFormBaseline(
    { mealType, foodName, amount, appetite, finishedMeal, vomiting, foodNotes, waterIntake, moreThirsty, lessThirsty, waterNotes },
    { visible },
  );
  const requestClose = useDiscardGuard({
    isDirty: () => !showConfirmation && fieldsDirty(),
    onClose: handleClose,
    busy: logFoodMutation.isPending,
  });

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={keyboardFirstBack(requestClose)}
    >
      <View
        style={{ flex: 1, backgroundColor: C.cream, paddingTop: sheetTop }}
      >
        {/* Header */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 20,
            paddingVertical: 16,
            borderBottomWidth: 1,
            borderBottomColor: C.peach,
          }}
        >
          <Text style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown }}>
            {trackingType === "food" ? t("trackers.foodWater.titleFood") : t("trackers.foodWater.titleWater")}
          </Text>
          <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            onPress={requestClose}
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              backgroundColor: C.sand,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <X size={18} color={C.warmBrown} />
          </TouchableOpacity>
        </View>

        <KeyboardAwareScrollView
          inPageSheet
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 20, paddingBottom: 20 + insets.bottom }}
        >
          {/* Confirmation Screen */}
          {showConfirmation && (
            <View style={{ alignItems: "center", paddingVertical: 60 }}>
              <View
                style={{
                  width: 80,
                  height: 80,
                  borderRadius: 40,
                  backgroundColor: C.sage + "20",
                  justifyContent: "center",
                  alignItems: "center",
                  marginBottom: 20,
                }}
              >
                <Check size={40} color={C.sage} />
              </View>
              <Text
                style={{
                  fontSize: 22,
                  fontWeight: "800",
                  color: C.warmBrown,
                  marginBottom: 8,
                }}
              >
                {t("trackers.shared.logged")}
              </Text>
              <Text
                style={{
                  fontSize: 14,
                  color: C.mutedBrown,
                  textAlign: "center",
                }}
              >
                {trackingType === "food"
                  ? t("trackers.foodWater.confirmedFood")
                  : t("trackers.foodWater.confirmedWater")}
              </Text>
            </View>
          )}

          {/* Step 1: Choose Type */}
          {!showConfirmation && step === "type" && (
            <View style={{ gap: 16 }}>
              <Text
                style={{
                  fontSize: 16,
                  fontWeight: "700",
                  color: C.warmBrown,
                  marginBottom: 8,
                }}
              >
                {t("trackers.foodWater.choosePrompt")}
              </Text>

              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => {
                  setTrackingType("food");
                  setStep("quickChoice");
                }}
                style={{
                  backgroundColor: C.card,
                  borderRadius: 18,
                  padding: 20,
                  borderWidth: 1.5,
                  borderColor: trackingType === "food" ? C.sage : C.peach,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 16,
                }}
              >
                <View
                  style={{
                    width: 56,
                    height: 56,
                    borderRadius: 28,
                    backgroundColor: C.sage + "20",
                    justifyContent: "center",
                    alignItems: "center",
                  }}
                >
                  <UtensilsCrossed size={26} color={C.sage} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontSize: 16,
                      fontWeight: "700",
                      color: C.warmBrown,
                      marginBottom: 4,
                    }}
                  >
                    {t("trackers.foodWater.optionFood")}
                  </Text>
                  <Text style={{ fontSize: 13, color: C.mutedBrown }}>
                    {t("trackers.foodWater.optionFoodDesc")}
                  </Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => {
                  setTrackingType("water");
                  setStep("waterForm");
                }}
                style={{
                  backgroundColor: C.card,
                  borderRadius: 18,
                  padding: 20,
                  borderWidth: 1.5,
                  borderColor: trackingType === "water" ? "#64B5F6" : C.peach,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 16,
                }}
              >
                <View
                  style={{
                    width: 56,
                    height: 56,
                    borderRadius: 28,
                    backgroundColor: "#64B5F620",
                    justifyContent: "center",
                    alignItems: "center",
                  }}
                >
                  <Droplet size={26} color="#64B5F6" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontSize: 16,
                      fontWeight: "700",
                      color: C.warmBrown,
                      marginBottom: 4,
                    }}
                  >
                    {t("trackers.foodWater.optionWater")}
                  </Text>
                  <Text style={{ fontSize: 13, color: C.mutedBrown }}>
                    {t("trackers.foodWater.optionWaterDesc")}
                  </Text>
                </View>
              </TouchableOpacity>
            </View>
          )}

          {/* Step 2: Quick Choice (Food Only) */}
          {!showConfirmation && step === "quickChoice" && (
            <View style={{ gap: 16 }}>
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: "700",
                  color: C.warmBrown,
                  marginBottom: 4,
                }}
              >
                {petT(t, currentPet?.species, "trackers.foodWater.quickPrompt")}
              </Text>
              <Text
                style={{ fontSize: 14, color: C.mutedBrown, marginBottom: 12 }}
              >
                {t("trackers.foodWater.quickHint")}
              </Text>

              <TouchableOpacity
                accessibilityRole="button"
                onPress={handleQuickLog}
                disabled={logFoodMutation.isPending}
                style={{
                  backgroundColor: logFoodMutation.isPending
                    ? C.mutedBrown
                    : C.sage,
                  borderRadius: 18,
                  padding: 20,
                  alignItems: "center",
                  shadowColor: C.sage,
                  shadowOffset: { width: 0, height: 4 },
                  shadowOpacity: 0.25,
                  shadowRadius: 8,
                  elevation: 4,
                }}
              >
                {logFoodMutation.isPending ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <>
                    <Text
                      style={{
                        fontSize: 16,
                        fontWeight: "800",
                        color: "#FFF",
                        marginBottom: 6,
                      }}
                    >
                      {t("trackers.foodWater.sameAsUsual")}
                    </Text>
                    <Text
                      style={{
                        fontSize: 13,
                        color: "#FFF",
                        opacity: 0.9,
                        textAlign: "center",
                      }}
                    >
                      {t("trackers.foodWater.sameAsUsualDesc")}
                    </Text>
                  </>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => setStep("foodForm")}
                style={{
                  backgroundColor: C.card,
                  borderRadius: 18,
                  padding: 20,
                  alignItems: "center",
                  borderWidth: 1.5,
                  borderColor: C.peach,
                }}
              >
                <Text
                  style={{
                    fontSize: 16,
                    fontWeight: "800",
                    color: C.warmBrown,
                    marginBottom: 6,
                  }}
                >
                  {t("trackers.foodWater.somethingChanged")}
                </Text>
                <Text
                  style={{
                    fontSize: 13,
                    color: C.mutedBrown,
                    textAlign: "center",
                  }}
                >
                  {t("trackers.foodWater.somethingChangedDesc")}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => setStep("type")}
                style={{ alignItems: "center", paddingVertical: 12 }}
              >
                <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                  {t("trackers.shared.back")}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Step 3: Detailed Food Form */}
          {!showConfirmation && step === "foodForm" && (
            <View style={{ gap: 20 }}>
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: "700",
                  color: C.warmBrown,
                  marginBottom: -8,
                }}
              >
                {t("trackers.foodWater.foodDetails")}
              </Text>

              {/* Meal Type */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 10,
                  }}
                >
                  {t("trackers.foodWater.mealType")}
                </Text>
                <View
                  style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
                >
                  {["breakfast", "lunch", "dinner", "snack", "treat"].map(
                    (type) => (
                      <TouchableOpacity
                        accessibilityRole="button"
                        key={type}
                        onPress={() => setMealType(type)}
                        style={{
                          paddingVertical: 10,
                          paddingHorizontal: 16,
                          borderRadius: 12,
                          backgroundColor: mealType === type ? C.sage : C.sand,
                          borderWidth: 1.5,
                          borderColor: mealType === type ? C.sage : C.peach,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: mealType === type ? "700" : "600",
                            color: mealType === type ? "#FFF" : C.warmBrown,
                            textTransform: "capitalize",
                          }}
                        >
                          {t(`trackers.foodWater.mealTypes.${type}`)}
                        </Text>
                      </TouchableOpacity>
                    ),
                  )}
                </View>
              </View>

              {/* Food Name */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 8,
                  }}
                >
                  {t("trackers.foodWater.foodNameLabel")}
                </Text>
                <TextInput
                  accessibilityLabel={t("trackers.foodWater.foodNameLabel")}
                  value={foodName}
                  onChangeText={setFoodName}
                  placeholder={t("trackers.foodWater.foodNamePlaceholder")}
                  placeholderTextColor={C.mutedBrown + "80"}
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 12,
                    padding: 14,
                    fontSize: 14,
                    color: C.warmBrown,
                    borderWidth: 1.5,
                    borderColor: C.peach,
                  }}
                />
              </View>

              {/* Amount */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 8,
                  }}
                >
                  {t("trackers.foodWater.amount")}
                </Text>
                <TextInput
                  accessibilityLabel={t("trackers.foodWater.amount")}
                  value={amount}
                  onChangeText={setAmount}
                  placeholder={t("trackers.foodWater.amountPlaceholder")}
                  placeholderTextColor={C.mutedBrown + "80"}
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 12,
                    padding: 14,
                    fontSize: 14,
                    color: C.warmBrown,
                    borderWidth: 1.5,
                    borderColor: C.peach,
                  }}
                />
              </View>

              {/* Appetite */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 10,
                  }}
                >
                  {t("trackers.foodWater.appetite")}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {["low", "normal", "high"].map((level) => (
                    <TouchableOpacity
                      accessibilityRole="button"
                      key={level}
                      onPress={() => setAppetite(level)}
                      style={{
                        flex: 1,
                        paddingVertical: 12,
                        borderRadius: 12,
                        backgroundColor: appetite === level ? C.sage : C.sand,
                        borderWidth: 1.5,
                        borderColor: appetite === level ? C.sage : C.peach,
                        alignItems: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: appetite === level ? "700" : "600",
                          color: appetite === level ? "#FFF" : C.warmBrown,
                          textTransform: "capitalize",
                        }}
                      >
                        {t(LEVEL_LABEL_KEYS[level])}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* Finished Meal */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 10,
                  }}
                >
                  {petT(t, currentPet?.species, "trackers.foodWater.finishedLabel")}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {[
                    { value: "yes", label: t("trackers.shared.yes") },
                    { value: "partially", label: t("trackers.shared.partially") },
                    { value: "no", label: t("trackers.shared.no") },
                  ].map((option) => (
                    <TouchableOpacity
                      accessibilityRole="button"
                      key={option.value}
                      onPress={() => setFinishedMeal(option.value)}
                      style={{
                        flex: 1,
                        paddingVertical: 12,
                        borderRadius: 12,
                        backgroundColor:
                          finishedMeal === option.value ? C.sage : C.sand,
                        borderWidth: 1.5,
                        borderColor:
                          finishedMeal === option.value ? C.sage : C.peach,
                        alignItems: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight:
                            finishedMeal === option.value ? "700" : "600",
                          color:
                            finishedMeal === option.value
                              ? "#FFF"
                              : C.warmBrown,
                        }}
                      >
                        {option.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* Vomiting */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 10,
                  }}
                >
                  {t("trackers.foodWater.vomitingLabel")}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => setVomiting(false)}
                    style={{
                      flex: 1,
                      paddingVertical: 12,
                      borderRadius: 12,
                      backgroundColor: !vomiting ? C.sage : C.sand,
                      borderWidth: 1.5,
                      borderColor: !vomiting ? C.sage : C.peach,
                      alignItems: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: !vomiting ? "700" : "600",
                        color: !vomiting ? "#FFF" : C.warmBrown,
                      }}
                    >
                      {t("trackers.shared.no")}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => setVomiting(true)}
                    style={{
                      flex: 1,
                      paddingVertical: 12,
                      borderRadius: 12,
                      backgroundColor: vomiting ? C.coral : C.sand,
                      borderWidth: 1.5,
                      borderColor: vomiting ? C.coral : C.peach,
                      alignItems: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: vomiting ? "700" : "600",
                        color: vomiting ? "#FFF" : C.warmBrown,
                      }}
                    >
                      {t("trackers.shared.yes")}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Notes */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 8,
                  }}
                >
                  {t("trackers.foodWater.notesLabel")}
                </Text>
                <TextInput
                  accessibilityLabel={t("trackers.foodWater.notesLabel")}
                  value={foodNotes}
                  onChangeText={setFoodNotes}
                  placeholder={t("trackers.foodWater.notesPlaceholder")}
                  placeholderTextColor={C.mutedBrown + "80"}
                  multiline
                  numberOfLines={3}
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 12,
                    padding: 14,
                    fontSize: 14,
                    color: C.warmBrown,
                    borderWidth: 1.5,
                    borderColor: C.peach,
                    minHeight: 80,
                    textAlignVertical: "top",
                  }}
                />
              </View>

              {/* Submit */}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={handleDetailedFoodSubmit}
                disabled={logFoodMutation.isPending}
                style={{
                  backgroundColor: logFoodMutation.isPending
                    ? C.mutedBrown
                    : C.coral,
                  borderRadius: 16,
                  paddingVertical: 16,
                  alignItems: "center",
                  marginTop: 8,
                  shadowColor: C.coral,
                  shadowOffset: { width: 0, height: 4 },
                  shadowOpacity: 0.25,
                  shadowRadius: 8,
                  elevation: 4,
                }}
              >
                {logFoodMutation.isPending ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text
                    style={{ fontSize: 16, fontWeight: "800", color: "#FFF" }}
                  >
                    {t("trackers.foodWater.submitFood")}
                  </Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => setStep("quickChoice")}
                style={{ alignItems: "center", paddingVertical: 8 }}
              >
                <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                  {t("trackers.shared.back")}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Step 4: Water Form */}
          {!showConfirmation && step === "waterForm" && (
            <View style={{ gap: 20 }}>
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: "700",
                  color: C.warmBrown,
                  marginBottom: -8,
                }}
              >
                {t("trackers.foodWater.waterDetails")}
              </Text>

              {/* Water Intake Level */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 10,
                  }}
                >
                  {t("trackers.foodWater.waterLevel")}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {["low", "normal", "high"].map((level) => (
                    <TouchableOpacity
                      accessibilityRole="button"
                      key={level}
                      onPress={() => setWaterIntake(level)}
                      style={{
                        flex: 1,
                        paddingVertical: 12,
                        borderRadius: 12,
                        backgroundColor:
                          waterIntake === level ? "#64B5F6" : C.sand,
                        borderWidth: 1.5,
                        borderColor:
                          waterIntake === level ? "#64B5F6" : C.peach,
                        alignItems: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: waterIntake === level ? "700" : "600",
                          color: waterIntake === level ? "#FFF" : C.warmBrown,
                          textTransform: "capitalize",
                        }}
                      >
                        {t(LEVEL_LABEL_KEYS[level])}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* More Thirsty */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 10,
                  }}
                >
                  {t("trackers.foodWater.moreThirsty")}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => setMoreThirsty(false)}
                    style={{
                      flex: 1,
                      paddingVertical: 12,
                      borderRadius: 12,
                      backgroundColor: !moreThirsty ? "#64B5F6" : C.sand,
                      borderWidth: 1.5,
                      borderColor: !moreThirsty ? "#64B5F6" : C.peach,
                      alignItems: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: !moreThirsty ? "700" : "600",
                        color: !moreThirsty ? "#FFF" : C.warmBrown,
                      }}
                    >
                      {t("trackers.shared.no")}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => {
                      setMoreThirsty(true);
                      setLessThirsty(false);
                    }}
                    style={{
                      flex: 1,
                      paddingVertical: 12,
                      borderRadius: 12,
                      backgroundColor: moreThirsty ? "#64B5F6" : C.sand,
                      borderWidth: 1.5,
                      borderColor: moreThirsty ? "#64B5F6" : C.peach,
                      alignItems: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: moreThirsty ? "700" : "600",
                        color: moreThirsty ? "#FFF" : C.warmBrown,
                      }}
                    >
                      {t("trackers.shared.yes")}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Less Thirsty */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 10,
                  }}
                >
                  {t("trackers.foodWater.lessThirsty")}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => setLessThirsty(false)}
                    style={{
                      flex: 1,
                      paddingVertical: 12,
                      borderRadius: 12,
                      backgroundColor: !lessThirsty ? "#64B5F6" : C.sand,
                      borderWidth: 1.5,
                      borderColor: !lessThirsty ? "#64B5F6" : C.peach,
                      alignItems: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: !lessThirsty ? "700" : "600",
                        color: !lessThirsty ? "#FFF" : C.warmBrown,
                      }}
                    >
                      {t("trackers.shared.no")}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => {
                      setLessThirsty(true);
                      setMoreThirsty(false);
                    }}
                    style={{
                      flex: 1,
                      paddingVertical: 12,
                      borderRadius: 12,
                      backgroundColor: lessThirsty ? "#64B5F6" : C.sand,
                      borderWidth: 1.5,
                      borderColor: lessThirsty ? "#64B5F6" : C.peach,
                      alignItems: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: lessThirsty ? "700" : "600",
                        color: lessThirsty ? "#FFF" : C.warmBrown,
                      }}
                    >
                      {t("trackers.shared.yes")}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Notes */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 8,
                  }}
                >
                  {t("trackers.foodWater.notesLabel")}
                </Text>
                <TextInput
                  accessibilityLabel={t("trackers.foodWater.notesLabel")}
                  value={waterNotes}
                  onChangeText={setWaterNotes}
                  placeholder={t("trackers.foodWater.notesPlaceholder")}
                  placeholderTextColor={C.mutedBrown + "80"}
                  multiline
                  numberOfLines={3}
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 12,
                    padding: 14,
                    fontSize: 14,
                    color: C.warmBrown,
                    borderWidth: 1.5,
                    borderColor: C.peach,
                    minHeight: 80,
                    textAlignVertical: "top",
                  }}
                />
              </View>

              {/* Submit */}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={handleWaterSubmit}
                disabled={logFoodMutation.isPending}
                style={{
                  backgroundColor: logFoodMutation.isPending
                    ? C.mutedBrown
                    : "#64B5F6",
                  borderRadius: 16,
                  paddingVertical: 16,
                  alignItems: "center",
                  marginTop: 8,
                  shadowColor: "#64B5F6",
                  shadowOffset: { width: 0, height: 4 },
                  shadowOpacity: 0.25,
                  shadowRadius: 8,
                  elevation: 4,
                }}
              >
                {logFoodMutation.isPending ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text
                    style={{ fontSize: 16, fontWeight: "800", color: "#FFF" }}
                  >
                    {t("trackers.foodWater.submitWater")}
                  </Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => setStep("type")}
                style={{ alignItems: "center", paddingVertical: 8 }}
              >
                <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                  {t("trackers.shared.back")}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </KeyboardAwareScrollView>
      </View>
    </Modal>
  );
}
