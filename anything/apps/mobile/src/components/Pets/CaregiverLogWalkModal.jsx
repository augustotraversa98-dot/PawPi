import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  ActivityIndicator,
  Alert,
} from "react-native";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X, PawPrint } from "lucide-react-native";
import { PressableScale } from "@/components/ui";
import { COLORS, TYPE, SPACING, RADIUS, MATERIALS } from "@/constants/theme";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import { parseWholeNumber, WALK_MINUTES_MAX } from "@/utils/decimal";
import useSingleFlight from "@/hooks/useSingleFlight";

// FF2 — a compact "Log a walk" sheet a FAMILY caregiver opens for a pet SHARED with them (from the
// "Shared with me" tab). Posts to /api/health/walk-logs for the given petId; the server anchors the
// write to the pet's owner (owner-OR-family gate), so the household sees it. Owned-pet logging flows
// are untouched — this is a separate, petId-scoped entry point for shared pets.
export default function CaregiverLogWalkModal({ visible, petId, petName, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [duration, setDuration] = useState("");
  const [notes, setNotes] = useState("");

  const reset = () => {
    setDuration("");
    setNotes("");
  };

  const logWalk = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/health/walk-logs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          petId,
          durationMinutes: parseWholeNumber(duration).value ?? null,
          notes: notes || null,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to log walk");
      }
      return res.json();
    },
    onSuccess: () => {
      // Reflect in the shared pet's care-ring + history for anyone viewing.
      qc.invalidateQueries({ queryKey: ["health", "walk-logs"] });
      if (petId != null) qc.invalidateQueries({ queryKey: ["care-ring", petId] });
      reset();
      onClose?.();
      Alert.alert(t("caregiverLog.saved"));
    },
    onError: () => {
      Alert.alert(t("caregiverLog.saveError"));
    },
  });

  // One save at a time: `disabled={isPending}` lands a render after the first tap, so a quick double tap logged
  // the walk twice. The mutation's own onError still shows the alert.
  const singleFlight = useSingleFlight();
  const save = () => {
    if (parseWholeNumber(duration, { max: WALK_MINUTES_MAX }).invalid) {
      Alert.alert(t("common.error"), t("common.invalidMinutes"));
      return;
    }
    singleFlight(() => logWalk.mutateAsync().catch(() => {}));
  };

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onClose}
      variant="sheet"
      fit
      backgroundColor={COLORS.cream}
      contentContainerStyle={{ paddingHorizontal: SPACING.xl, paddingBottom: SPACING.md }}
      header={(
        <View style={{ paddingHorizontal: SPACING.xl }}>
          <View style={{ flexDirection: "row", alignItems: "center", marginBottom: SPACING.md }}>
            <PawPrint size={20} color={COLORS.coral} style={{ marginRight: SPACING.sm }} />
            <View style={{ flex: 1 }}>
              <Text style={[TYPE.title2, { color: COLORS.warmBrown }]}>
                {t("caregiverLog.logWalkTitle")}
              </Text>
              {petName ? (
                <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>
                  {t("caregiverLog.logWalkFor", { name: petName })}
                </Text>
              ) : null}
            </View>
            <PressableScale
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={t("common.close", "Close")}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              testID="caregiver-log-walk-close"
            >
              <X size={22} color={COLORS.mutedBrown} />
            </PressableScale>
          </View>
        </View>
      )}
      footer={(
        <View style={{ paddingHorizontal: SPACING.xl }}>
          <PressableScale
            onPress={save}
            disabled={logWalk.isPending}
            accessibilityRole="button"
            testID="caregiver-log-walk-save"
            style={{
              marginTop: SPACING.lg,
              backgroundColor: COLORS.coral,
              borderRadius: RADIUS.card,
              paddingVertical: SPACING.md,
              alignItems: "center",
              opacity: logWalk.isPending ? 0.6 : 1,
            }}
          >
            {logWalk.isPending ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <Text style={[TYPE.headline, { color: "#FFF" }]}>{t("caregiverLog.save")}</Text>
            )}
          </PressableScale>
        </View>
      )}
    >
      <Text style={[TYPE.footnote, { color: COLORS.warmBrown, marginBottom: 4 }]}>
        {t("caregiverLog.duration")}
      </Text>
      <TextInput
        accessibilityLabel={t("caregiverLog.duration")}
        testID="caregiver-log-walk-duration"
        value={duration}
        onChangeText={setDuration}
        keyboardType="number-pad"
        placeholder={t("caregiverLog.durationPlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        style={inputStyle}
      />

      <Text style={[TYPE.footnote, { color: COLORS.warmBrown, marginTop: SPACING.md, marginBottom: 4 }]}>
        {t("caregiverLog.notes")}
      </Text>
      <TextInput
        accessibilityLabel={t("caregiverLog.notes")}
        testID="caregiver-log-walk-notes"
        value={notes}
        onChangeText={setNotes}
        placeholder={t("caregiverLog.notesPlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        multiline
        style={[inputStyle, { minHeight: 64, textAlignVertical: "top" }]}
      />
    </KeyboardSafeSheet>
  );
}

const inputStyle = {
  backgroundColor: COLORS.card,
  borderRadius: RADIUS.control,
  borderWidth: 1,
  borderColor: COLORS.peach,
  paddingHorizontal: SPACING.md,
  paddingVertical: SPACING.sm + 2,
  color: COLORS.warmBrown,
  fontSize: 16,
};
