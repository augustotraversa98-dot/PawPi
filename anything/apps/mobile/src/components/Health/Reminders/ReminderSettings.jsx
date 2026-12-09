import React from "react";
import { View, Text } from "react-native";
import { Switch } from "@/components/ui/Switch";
import { WALK_ROUTINE_COLORS as C } from "@/constants/walkRoutineColors";
import { useTranslation } from "react-i18next";

export default function ReminderSettings({
  reminderEnabled,
  timeSensitive,
  onReminderEnabledChange,
  onTimeSensitiveChange,
}) {
  const { t } = useTranslation();
  return (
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
          {t("routinesUi.reminderSettings.reminderEnabled")}
        </Text>
        <Switch
          accessibilityLabel={t("routinesUi.reminderSettings.reminderEnabled")}
          value={reminderEnabled}
          onValueChange={onReminderEnabledChange}
          trackColor={{ false: C.peach, true: C.sage + "60" }}
          thumbColor={reminderEnabled ? C.sage : "#fff"}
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
          {t("routinesUi.reminderSettings.timeSensitive")}
        </Text>
        <Switch
          accessibilityLabel={t("routinesUi.reminderSettings.timeSensitive")}
          value={timeSensitive}
          onValueChange={onTimeSensitiveChange}
          trackColor={{ false: C.peach, true: C.coral + "60" }}
          thumbColor={timeSensitive ? C.coral : "#fff"}
        />
      </View>
    </View>
  );
}
