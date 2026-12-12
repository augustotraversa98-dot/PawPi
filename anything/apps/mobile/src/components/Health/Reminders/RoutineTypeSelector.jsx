import { COLORS } from "@/constants/theme";
import React from "react";
import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { X } from "lucide-react-native";
import { ROUTINE_TYPES, ROUTINE_TYPE_CONFIG } from "@/data/routinesData";
import { useTranslation } from "react-i18next";
import { routineTypesFor } from "@/constants/species";
import { speciesT } from "@/utils/speciesCopy";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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

export default function RoutineTypeSelector({
  visible,
  onClose,
  onSelectType,
  // The active pet's species (0178): types that don't fit it are not offered (no Walks for a cat).
  species,
}) {
  const { t } = useTranslation();
  // Modals are edge-to-edge on Android (SDK 54): keep the last option clear of the navigation bar.
  // (useSafeAreaInsets throws without a provider in bare renders — same fallback as useBottomClearance.)
  let bottomInset = 0;
  try {
    bottomInset = useSafeAreaInsets()?.bottom ?? 0;
  } catch {
    bottomInset = 0;
  }
  const fitsSpecies = routineTypesFor(species);
  const routineTypes = [
    ROUTINE_TYPES.FEEDING,
    ROUTINE_TYPES.WALK,
    ROUTINE_TYPES.PHOTO_CHECK,
    ROUTINE_TYPES.MEDICAL_CARE,
    ROUTINE_TYPES.WELLNESS_CHECK,
    ROUTINE_TYPES.VET_APPOINTMENT,
  ].filter((type) => fitsSpecies.includes(type));

  const handleSelect = (type) => {
    onSelectType(type);
    onClose();
  };

  return (
    <SheetModal
      visible={visible}
      animationType="slide"
      transparent={true}
      onRequestClose={onClose}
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
        <View
          style={{
            backgroundColor: C.cream,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            maxHeight: "80%",
          }}
        >
          {/* Header */}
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
                {t("routinesUi.routineTypeSelector.createRoutine")}
              </Text>
              <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                {t("routinesUi.routineTypeSelector.chooseTheTypeOfCare")}
              </Text>
            </View>
            <TouchableOpacity
              accessibilityLabel={t("common.close")} accessibilityRole="button"
              onPress={onClose}
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: C.sand,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <X size={20} color={C.warmBrown} />
            </TouchableOpacity>
          </View>

          {/* Routine Type Options */}
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 16 + bottomInset }}>
            <View style={{ gap: 12 }}>
              {routineTypes.map((type) => {
                const config = ROUTINE_TYPE_CONFIG[type];
                return (
                  <TouchableOpacity
                    key={type}
                    testID={`routine-type-${type}`}
                    accessibilityRole="button"
                    onPress={() => handleSelect(type)}
                    style={{
                      backgroundColor: C.card,
                      borderRadius: 16,
                      padding: 16,
                      borderWidth: 1.5,
                      borderColor: C.peach,
                      flexDirection: "row",
                      alignItems: "center",
                    }}
                  >
                    <View
                      style={{
                        width: 52,
                        height: 52,
                        borderRadius: 26,
                        backgroundColor: config.color + "20",
                        justifyContent: "center",
                        alignItems: "center",
                        marginRight: 14,
                      }}
                    >
                      <Text style={{ fontSize: 26 }}>{config.icon}</Text>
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
                        {config.label}
                      </Text>
                      <Text style={{ fontSize: 13, color: C.mutedBrown }}>
                        {type === ROUTINE_TYPES.PHOTO_CHECK
                          ? speciesT(t, species, "healthDataUi.routineType.photo_check.description")
                          : config.description}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
        </View>
      </View>
    </SheetModal>
  );
}
