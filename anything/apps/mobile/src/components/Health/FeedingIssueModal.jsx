import React, { useState } from "react";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Alert,
} from "react-native";
import { useTranslation } from "react-i18next";
import { X, Camera } from "lucide-react-native";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { invalidateHealthGraph } from "@/hooks/useHealthReinforcement";
import { formatLocalTime } from "@/utils/localeDateTime";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import useSingleFlight from "@/hooks/useSingleFlight";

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
  honey: "#F4A460",
};

export default function FeedingIssueModal({
  visible,
  onClose,
  onSaved,
  reminder,
  petName,
}) {
  const { t } = useTranslation();
  const { data: currentPet } = useCurrentPet();
  const queryClient = useQueryClient();

  const [appetite, setAppetite] = useState("normal");
  const [finishedMeal, setFinishedMeal] = useState("yes");
  const [vomiting, setVomiting] = useState(false);
  const [notes, setNotes] = useState("");

  const logIssueMutation = useMutation({
    mutationFn: async () => {
      if (!currentPet?.id) {
        throw new Error("No current pet selected");
      }

      const response = await fetch("/api/health/food-logs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          petId: currentPet.id,
          mealType: reminder.title || "meal",
          foodName: null,
          amount: null,
          appetite,
          finishedMeal: finishedMeal === "yes",
          waterIntake: null,
          vomitingOrReaction: vomiting,
          notes: notes || null,
        }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to log food");
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["health", "food-logs"] });
      queryClient.invalidateQueries({ queryKey: ["health", "timeline"] });
      // A food log fills the Care Ring's Care segment — refresh it live.
      invalidateHealthGraph(queryClient, currentPet?.id);

      // Show feedback based on what was logged
      let message = t("health.feeding.loggedWithNotes", { title: reminder.title });
      if (appetite === "low" || vomiting) {
        message += t("health.feeding.watchAppend");
      }

      Alert.alert(`✅ ${t("health.feeding.loggedTitle")}`, message);
      resetForm();
      onSaved();
    },
    onError: (error) => {
      console.error("[FeedingIssueModal] Error:", error);
      Alert.alert(t("health.feeding.errorTitle"), t("health.feeding.errorBody"));
    },
  });

  const resetForm = () => {
    setAppetite("normal");
    setFinishedMeal("yes");
    setVomiting(false);
    setNotes("");
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  // One save at a time: `disabled={isPending}` lands a render after the first tap, so a quick double tap logged
  // the meal twice. The mutation's own onError still shows the alert.
  const singleFlight = useSingleFlight();
  const handleSave = () => {
    singleFlight(() => logIssueMutation.mutateAsync().catch(() => {}));
  };

  const mealName = reminder?.title || t("health.feeding.thisMeal");
  const scheduledTime = reminder?.scheduledAt
    ? formatLocalTime(reminder.scheduledAt)
    : "";

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={handleClose}
      variant="screen"
      backgroundColor={C.cream}
      contentContainerStyle={{ padding: 20, paddingBottom: 24 }}
      header={(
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
                {t("health.feeding.issueTitle")}
              </Text>
              <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                {t("health.feeding.issueSubtitle", { meal: mealName, time: scheduledTime, pet: petName })}
              </Text>
            </View>
            <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              onPress={handleClose}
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
              disabled={logIssueMutation.isPending}
              style={{
                backgroundColor: C.sage,
                borderRadius: 14,
                paddingVertical: 16,
                alignItems: "center",
                opacity: logIssueMutation.isPending ? 0.6 : 1,
              }}
            >
              <Text style={{ fontSize: 16, fontWeight: "700", color: "#FFF" }}>
                {logIssueMutation.isPending ? t("health.feeding.saving") : t("health.feeding.save")}
              </Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    >
      {/* Appetite */}
      <View style={{ marginBottom: 20 }}>
        <Text
          style={{
            fontSize: 14,
            fontWeight: "700",
            color: C.warmBrown,
            marginBottom: 10,
          }}
        >
          {t("health.feeding.appetite")}
        </Text>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {[
            { value: "low", label: t("health.feeding.appetiteLow") },
            { value: "normal", label: t("health.feeding.appetiteNormal") },
            { value: "high", label: t("health.feeding.appetiteHigh") },
          ].map(({ value: level, label }) => (
            <TouchableOpacity
              accessibilityRole="button"
              key={level}
              onPress={() => setAppetite(level)}
              style={{
                flex: 1,
                backgroundColor:
                  appetite === level ? C.sage + "20" : C.sand,
                borderRadius: 12,
                paddingVertical: 12,
                borderWidth: 1.5,
                borderColor: appetite === level ? C.sage : C.peach,
                alignItems: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 14,
                  fontWeight: appetite === level ? "700" : "600",
                  color: appetite === level ? C.sage : C.warmBrown,
                }}
              >
                {label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Finished meal */}
      <View style={{ marginBottom: 20 }}>
        <Text
          style={{
            fontSize: 14,
            fontWeight: "700",
            color: C.warmBrown,
            marginBottom: 10,
          }}
        >
          {t("health.feeding.finishedMeal")}
        </Text>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {[
            { value: "yes", label: t("health.feeding.finishedYes") },
            { value: "partially", label: t("health.feeding.finishedPartially") },
            { value: "no", label: t("health.feeding.finishedNo") },
          ].map(({ value: option, label }) => (
            <TouchableOpacity
              accessibilityRole="button"
              key={option}
              onPress={() => setFinishedMeal(option)}
              style={{
                flex: 1,
                backgroundColor:
                  finishedMeal === option ? C.sage + "20" : C.sand,
                borderRadius: 12,
                paddingVertical: 12,
                borderWidth: 1.5,
                borderColor: finishedMeal === option ? C.sage : C.peach,
                alignItems: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 14,
                  fontWeight: finishedMeal === option ? "700" : "600",
                  color: finishedMeal === option ? C.sage : C.warmBrown,
                }}
              >
                {label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Vomiting or reaction */}
      <View style={{ marginBottom: 20 }}>
        <Text
          style={{
            fontSize: 14,
            fontWeight: "700",
            color: C.warmBrown,
            marginBottom: 10,
          }}
        >
          {t("health.feeding.vomiting")}
        </Text>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {[
            { value: false, label: t("health.feeding.no") },
            { value: true, label: t("health.feeding.yes") },
          ].map((option) => (
            <TouchableOpacity
              accessibilityRole="button"
              key={option.label}
              onPress={() => setVomiting(option.value)}
              style={{
                flex: 1,
                backgroundColor:
                  vomiting === option.value
                    ? option.value
                      ? C.coral + "20"
                      : C.sage + "20"
                    : C.sand,
                borderRadius: 12,
                paddingVertical: 12,
                borderWidth: 1.5,
                borderColor:
                  vomiting === option.value
                    ? option.value
                      ? C.coral
                      : C.sage
                    : C.peach,
                alignItems: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 14,
                  fontWeight: vomiting === option.value ? "700" : "600",
                  color:
                    vomiting === option.value
                      ? option.value
                        ? C.coral
                        : C.sage
                      : C.warmBrown,
                }}
              >
                {option.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Notes */}
      <View style={{ marginBottom: 20 }}>
        <Text
          style={{
            fontSize: 14,
            fontWeight: "700",
            color: C.warmBrown,
            marginBottom: 10,
          }}
        >
          {t("health.feeding.notes")}
        </Text>
        <TextInput
          accessibilityLabel={t("health.feeding.notes")}
          value={notes}
          onChangeText={setNotes}
          placeholder={t("health.feeding.notesPlaceholder")}
          placeholderTextColor={C.mutedBrown}
          multiline
          numberOfLines={4}
          style={{
            backgroundColor: C.sand,
            borderRadius: 12,
            padding: 12,
            fontSize: 14,
            color: C.warmBrown,
            textAlignVertical: "top",
            minHeight: 80,
            borderWidth: 1,
            borderColor: C.peach,
          }}
        />
      </View>

      {/* Info box */}
      {(appetite === "low" || vomiting || finishedMeal === "no") && (
        <View
          style={{
            backgroundColor: "#FFF4E6",
            borderRadius: 12,
            padding: 14,
            borderWidth: 1,
            borderColor: "#FFE4C4",
            marginBottom: 20,
          }}
        >
          <Text
            style={{
              fontSize: 13,
              color: C.mutedBrown,
              lineHeight: 18,
            }}
          >
            {t("health.feeding.watchNote")}
          </Text>
        </View>
      )}
    </KeyboardSafeSheet>
  );
}
