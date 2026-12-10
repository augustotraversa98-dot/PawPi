import React from "react";
import { COLORS } from "@/constants/theme";
import { View, Text, TouchableOpacity } from "react-native";
import { X, Pencil } from "lucide-react-native";
import { REMINDER_TYPE_CONFIG } from "@/data/remindersData";
import { formatScheduledTime } from "@/utils/scheduledTimeFormat";
import { useTranslation } from "react-i18next";

// A heads-up (early reminder) card for Health → Today. Deliberately NOT a task card:
// it surfaces during the early window of a lead-time reminder ("1 day before", etc.)
// so the user knows something is coming, while the real instance stays pinned at its
// event time. So: no Complete / Log / Take-photo. Exactly two actions —
//   Close = acknowledge (durably hide ONLY this heads-up; the real reminder still
//           surfaces at its true time)
//   Edit  = open the source routine's edit flow.
// Shows the type icon, the task title (WHAT), and "Due <when>" (the real event time).

const C = {
  card: COLORS.card,
  terracotta: COLORS.terracotta,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
  peach: COLORS.peach,
  sand: COLORS.sand,
};

export default function HeadsUpReminderCard({ reminder, now, onClose, onEdit }) {
  const { t } = useTranslation();
  const config = REMINDER_TYPE_CONFIG[reminder.type];
  const eventTime =
    reminder.eventTime ?? reminder.scheduledAt ?? reminder.nextTriggerAt;

  return (
    <View
      style={{
        backgroundColor: C.card,
        borderRadius: 16,
        padding: 14,
        borderWidth: 1.5,
        borderColor: C.terracotta + "33",
        // Softer, flat — reads as a heads-up, not an actionable task card.
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          marginBottom: 10,
        }}
      >
        <Text style={{ fontSize: 22, marginRight: 12 }}>
          {config?.icon || "📌"}
        </Text>
        <View style={{ flex: 1 }}>
          <Text
            style={{
              fontSize: 15,
              fontWeight: "700",
              color: C.warmBrown,
              marginBottom: 2,
            }}
          >
            {reminder.title}
          </Text>
          <Text
            style={{
              fontSize: 12,
              color: C.mutedBrown,
              fontWeight: "600",
            }}
          >
            {t("routinesUi.shared.due", { when: formatScheduledTime(eventTime, now) })}
          </Text>
        </View>
      </View>

      <View style={{ flexDirection: "row", gap: 8 }}>
        <TouchableOpacity
          accessibilityRole="button"
          onPress={() => onClose?.(reminder)}
          style={{
            flex: 1,
            minHeight: 44,
            borderRadius: 12,
            paddingVertical: 10,
            borderWidth: 1.5,
            borderColor: C.peach,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
          }}
        >
          <X size={15} color={C.mutedBrown} strokeWidth={2.5} />
          <Text
            style={{ fontSize: 14, fontWeight: "700", color: C.mutedBrown }}
          >
            {t("routinesUi.headsUpReminderCard.close")}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          onPress={() => onEdit?.(reminder)}
          style={{
            flex: 1,
            minHeight: 44,
            borderRadius: 12,
            paddingVertical: 10,
            borderWidth: 1.5,
            borderColor: C.terracotta,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
          }}
        >
          <Pencil size={15} color={C.terracotta} strokeWidth={2.5} />
          <Text
            style={{ fontSize: 14, fontWeight: "700", color: C.terracotta }}
          >
            {t("routinesUi.headsUpReminderCard.edit")}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
