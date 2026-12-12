import React from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, Plus } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/colors";
import { usePetProfile, useCurrentPet } from "@/hooks/usePetProfile";
import { PetAvatar } from "./PetAvatar";
import { SharedPetBadge } from "./SharedPetBadge";
import { breedLabel } from "@/data/dogBreeds";
import { SheetModal } from "@/components/SheetModal";

// Bottom-sheet picker listing the person's real dogs: their own (scoped server-side by owner_user_id = user_profiles.id) and the
// ones SHARED with them (family / caregiver grants), the latter with a role badge and who shared them. Marks the active dog, lets the user
// switch via setCurrentPet, and exposes an "Add a dog" action at the bottom.
export function PetPickerSheet({ visible, onClose, onAddDog }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { data: pets, isLoading, isError, refetch } = usePetProfile();
  const { data: currentPet, setCurrentPet } = useCurrentPet();

  const handleSelect = (petId) => {
    setCurrentPet(petId);
    onClose();
  };

  return (
    <SheetModal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        {/* Dim backdrop */}
        <TouchableOpacity
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "transparent" /* dim drawn by SheetModal */,
          }}
          activeOpacity={1}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t("common.close")}
        />

        <View
          style={{
            backgroundColor: COLORS.cream,
            borderTopLeftRadius: 30,
            borderTopRightRadius: 30,
            maxHeight: "80%",
            paddingBottom: insets.bottom + 8,
          }}
        >
          {/* Handle */}
          <View style={{ alignItems: "center", paddingTop: 12, paddingBottom: 2 }}>
            <View
              style={{
                width: 38,
                height: 4,
                borderRadius: 2,
                backgroundColor: COLORS.peach,
              }}
            />
          </View>

          <Text
            style={{
              fontSize: 18,
              fontWeight: "800",
              color: COLORS.warmBrown,
              textAlign: "center",
              paddingVertical: 12,
            }}
          >
            {t("pets.myDogs")}
          </Text>

          <ScrollView
            style={{ paddingHorizontal: 16 }}
            contentContainerStyle={{ paddingBottom: 8 }}
            showsVerticalScrollIndicator={false}
          >
            {isLoading ? (
              <ActivityIndicator
                color={COLORS.coral}
                style={{ marginVertical: 24 }}
              />
            ) : isError && !(pets && pets.length) ? (
              <TouchableOpacity
                testID="pet-picker-error"
                accessibilityRole="button"
                onPress={() => refetch?.()}
                style={{ padding: 16, alignItems: "center" }}
              >
                <Text style={{ fontSize: 14, color: COLORS.mutedBrown, textAlign: "center", lineHeight: 20 }}>
                  {t("sharedDog.pickerLoadError")}
                </Text>
                <Text style={{ fontSize: 14, fontWeight: "800", color: COLORS.coral, marginTop: 8 }}>
                  {t("common.retry")}
                </Text>
              </TouchableOpacity>
            ) : (
              (pets || []).map((pet) => {
                const active = pet.id === currentPet?.id;
                return (
                  <TouchableOpacity
                    key={pet.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                    onPress={() => handleSelect(pet.id)}
                    activeOpacity={0.85}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      padding: 12,
                      borderRadius: 16,
                      marginBottom: 10,
                      backgroundColor: COLORS.card,
                      borderWidth: 1.5,
                      borderColor: active ? COLORS.coral : COLORS.peach,
                    }}
                  >
                    <PetAvatar uri={pet.avatar_url} size={44} />
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <Text
                        style={{
                          fontSize: 16,
                          fontWeight: "800",
                          color: COLORS.warmBrown,
                        }}
                      >
                        {pet.name}
                      </Text>
                      {pet.breed ? (
                        <Text
                          style={{
                            fontSize: 13,
                            color: COLORS.mutedBrown,
                            marginTop: 2,
                          }}
                        >
                          {breedLabel(t, pet.breed)}
                        </Text>
                      ) : null}
                    </View>
                    {pet.is_shared ? <SharedPetBadge pet={pet} align="flex-end" style={{ marginRight: 8, maxWidth: 130 }} /> : null}
                    {active && <Check size={20} color={COLORS.coral} />}
                  </TouchableOpacity>
                );
              })
            )}

            {/* Add a dog */}
            <TouchableOpacity
              onPress={onAddDog}
              accessibilityRole="button"
              activeOpacity={0.85}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                padding: 14,
                borderRadius: 16,
                marginTop: 4,
                backgroundColor: COLORS.sand,
                borderWidth: 1.5,
                borderColor: COLORS.peach,
                borderStyle: "dashed",
              }}
            >
              <Plus size={18} color={COLORS.coral} />
              <Text style={{ fontSize: 15, fontWeight: "800", color: COLORS.coral }}>
                {t("pets.addADog")}
              </Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </SheetModal>
  );
}
