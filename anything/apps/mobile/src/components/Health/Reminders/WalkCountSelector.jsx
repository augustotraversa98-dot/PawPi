import React from "react";
import { View, Text, TouchableOpacity, Pressable } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { X } from "lucide-react-native";
import { WALK_ROUTINE_COLORS as C } from "@/constants/walkRoutineColors";
import { useTranslation } from "react-i18next";
import { SheetModal } from "@/components/SheetModal";

export default function WalkCountSelector({
  visible,
  onClose,
  onSelectCount,
  petName,
}) {
  const { t } = useTranslation();
  // Modals are edge-to-edge on Android (SDK 54): keep the last option above the navigation bar.
  const insets = useSafeAreaInsets();
  const petLabel = petName || t("healthDataUi.yourPetLower");
  return (
    <SheetModal visible={visible} animationType="slide" transparent={true} onRequestClose={onClose}>
      <View
        style={{
          flex: 1,
          backgroundColor: "transparent" /* dim drawn by SheetModal */,
          justifyContent: "flex-end",
        }}
      >
        <Pressable
          style={{ flex: 1 }}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t("common.close")}
          testID="walk-count-backdrop"
        />
        <View
          testID="walk-count-sheet"
          style={{
            backgroundColor: C.cream,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            paddingBottom: Math.max(insets.bottom, 16) + 24,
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
                {t("routinesUi.walkCountSelector.walkRoutine")}
              </Text>
              <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                {t("routinesUi.walkCountSelector.howOften", { name: petLabel })}
              </Text>
            </View>
            <TouchableOpacity
              accessibilityLabel={t("common.close")} accessibilityRole="button"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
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
            {[1, 2].map((count) => (
              <TouchableOpacity
                key={count}
                accessibilityRole="button"
                onPress={() => onSelectCount(count)}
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
                  {count === 1
                    ? t("routinesUi.walkCountSelector.oncePerDay")
                    : t("routinesUi.walkCountSelector.twicePerDay")}
                </Text>
              </TouchableOpacity>
            ))}

            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => onSelectCount("custom")}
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
                {t("routinesUi.walkCountSelector.custom")}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </SheetModal>
  );
}
