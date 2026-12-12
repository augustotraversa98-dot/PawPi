import { COLORS } from "@/constants/theme";
import React from "react";
import { View, Text, TouchableOpacity, ScrollView, Pressable } from "react-native";
import { X, Clock } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { snoozeOptionsAt } from "@/data/remindersData";
import { useTranslation } from "react-i18next";
import { SheetModal } from "@/components/SheetModal";

// Brand tokens only (R2-F E-10: the local hex shades were off the kit).
const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  peach: COLORS.peach,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
  sand: COLORS.sand,
};

export default function SnoozeModal({ visible, onClose, onSelect, reminder }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  if (!reminder) return null;

  const handleSelect = (option) => {
    onSelect(option);
    onClose();
  };

  return (
    <SheetModal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      // Edge-to-edge: the dim also covers the Android status bar.
      statusBarTranslucent
      navigationBarTranslucent
    >
      <View
        style={{
          flex: 1,
          backgroundColor: "transparent" /* dim drawn by SheetModal */,
          justifyContent: "flex-end",
        }}
      >
        {/* Tap outside the sheet closes it. */}
        <Pressable
          testID="snooze-backdrop"
          accessible={false}
          onPress={onClose}
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        />
        <View
          style={{
            backgroundColor: C.cream,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            paddingTop: 24,
            paddingBottom: insets.bottom + 24,
            paddingHorizontal: 20,
            maxHeight: "80%",
          }}
        >
          {/* Header */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 20,
            }}
          >
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
            >
              <Clock size={24} color={C.coral} />
              <Text
                style={{ flexShrink: 1, fontSize: 20, fontWeight: "800", color: C.warmBrown }}
              >
                {t("routinesUi.snooze.snoozeReminder")}
              </Text>
            </View>
            <TouchableOpacity
              accessibilityLabel={t("common.close")} accessibilityRole="button"
              onPress={onClose}
              hitSlop={4}
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: C.sand,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <X size={18} color={C.mutedBrown} />
            </TouchableOpacity>
          </View>

          {/* Scrolls at large font sizes so every option and Cancel stay reachable. */}
          <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
          {/* Reminder info */}
          <View
            style={{
              backgroundColor: C.card,
              borderRadius: 12,
              padding: 14,
              marginBottom: 20,
              borderWidth: 1,
              borderColor: C.peach,
            }}
          >
            <Text
              style={{ fontSize: 14, fontWeight: "600", color: C.warmBrown }}
            >
              {reminder.title}
            </Text>
            <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }}>
              {reminder.description}
            </Text>
          </View>

          {/* Snooze options */}
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: C.mutedBrown,
              marginBottom: 12,
            }}
          >
            {t("routinesUi.snooze.snoozeFor")}
          </Text>

          <View style={{ gap: 10 }}>
            {snoozeOptionsAt().map((option) => (
              <TouchableOpacity
                key={String(option.value)}
                accessibilityRole="button"
                accessibilityLabel={option.label}
                onPress={() => handleSelect(option)}
                style={{
                  backgroundColor: C.card,
                  borderRadius: 14,
                  paddingVertical: 16,
                  paddingHorizontal: 18,
                  borderWidth: 1.5,
                  borderColor: C.peach,
                }}
              >
                <Text
                  style={{
                    fontSize: 15,
                    fontWeight: "600",
                    color: C.warmBrown,
                    textAlign: "center",
                  }}
                >
                  {option.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Cancel */}
          <TouchableOpacity
            accessibilityRole="button"
            onPress={onClose}
            style={{
              marginTop: 16,
              paddingVertical: 12,
              minHeight: 44,
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                fontSize: 14,
                fontWeight: "600",
                color: C.mutedBrown,
                textAlign: "center",
              }}
            >
              {t("routinesUi.snooze.cancel")}
            </Text>
          </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </SheetModal>
  );
}
