import React, { useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { ChevronDown, ChevronRight } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/colors";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { PetAvatar } from "./PetAvatar";
import { PetPickerSheet } from "./PetPickerSheet";
import { AddDogModal } from "./AddDogModal";
import { SharedPetBadge } from "./SharedPetBadge";

// The picker and the add-dog form are each their own native <Modal>. SheetModal's close is
// animated (~220ms), so the picker's modal is still presented while it slides off; opening the
// add-dog modal in the same tick raced it on iOS (TestFlight, 2026-12-19: "add new pet" did
// nothing, and the pill then stopped responding — the picker's modal never finished dismissing
// either). Give the picker's close animation time to finish before presenting the next modal.
const MODAL_HANDOFF_MS = 260;

// Single entry point for switching/adding dogs. Owns the picker + add-dog modal
// state so it can be dropped anywhere. `pill` is the compact header element
// (Feed/Health); `row` is the "My Dogs" list item (More tab). Both open the
// same picker, which is the only selection mechanism (setCurrentPet).
export function PetSwitcher({ variant = "pill" }) {
  const { t } = useTranslation();
  // `hasNoPets` is true only once the pets read answered with zero pets. Until then (cold start, offline launch with no
  // cache) the trigger stays neutral ("My pets") instead of flashing "Add your first pet" at a user who has pets.
  const { data: currentPet, hasNoPets } = useCurrentPet();
  const [pickerVisible, setPickerVisible] = useState(false);
  const [addVisible, setAddVisible] = useState(false);
  const addTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(addTimerRef.current), []);

  // Close the picker, then open the form once the picker's own close animation has finished —
  // see MODAL_HANDOFF_MS above.
  const openAdd = () => {
    setPickerVisible(false);
    clearTimeout(addTimerRef.current);
    addTimerRef.current = setTimeout(() => setAddVisible(true), MODAL_HANDOFF_MS);
  };

  const trigger =
    variant === "row" ? (
      <TouchableOpacity
        onPress={() => setPickerVisible(true)}
        accessibilityRole="button"
        accessibilityLabel={t("pets.myDogs")}
        activeOpacity={0.9}
        style={{
          flexDirection: "row",
          alignItems: "center",
          padding: 16,
          backgroundColor: COLORS.card,
          borderRadius: 18,
          marginBottom: 10,
          shadowColor: COLORS.terracotta,
          shadowOffset: { width: 0, height: 3 },
          shadowOpacity: 0.06,
          shadowRadius: 10,
          elevation: 2,
          borderWidth: 1,
          borderColor: COLORS.peach,
        }}
      >
        <PetAvatar uri={currentPet?.avatar_url} size={44} />
        <View style={{ flex: 1, marginLeft: 14 }}>
          <Text style={{ fontSize: 16, fontWeight: "700", color: COLORS.warmBrown }}>
            {t("pets.myDogs")}
          </Text>
          <Text
            style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 2 }}
            numberOfLines={1}
          >
            {currentPet
              ? t("pets.activePrefix", { name: currentPet.name })
              : hasNoPets
                ? t("pets.addYourFirstDog")
                : ""}
          </Text>
          {currentPet?.is_shared ? <SharedPetBadge pet={currentPet} style={{ marginTop: 4 }} /> : null}
        </View>
        <ChevronRight size={18} color={COLORS.peach} />
      </TouchableOpacity>
    ) : (
      <TouchableOpacity
        onPress={() => setPickerVisible(true)}
        accessibilityRole="button"
        accessibilityLabel={currentPet?.name ? `${t("pets.myDogs")}: ${currentPet.name}` : t("pets.myDogs")}
        hitSlop={{ top: 4, bottom: 4, left: 0, right: 0 }}
        activeOpacity={0.85}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          alignSelf: "flex-start",
          backgroundColor: COLORS.sand,
          borderRadius: 18,
          paddingVertical: 6,
          paddingHorizontal: 10,
          borderWidth: 1,
          borderColor: COLORS.peach,
        }}
      >
        <PetAvatar uri={currentPet?.avatar_url} size={28} />
        <Text
          style={{
            fontSize: 15,
            fontWeight: "800",
            color: COLORS.warmBrown,
            maxWidth: 160,
          }}
          numberOfLines={1}
        >
          {currentPet?.name || (hasNoPets ? t("pets.addYourDog") : t("pets.myDogs"))}
        </Text>
        <ChevronDown size={16} color={COLORS.terracotta} />
      </TouchableOpacity>
    );

  return (
    <>
      {trigger}
      <PetPickerSheet
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        onAddDog={openAdd}
      />
      <AddDogModal visible={addVisible} onClose={() => setAddVisible(false)} />
    </>
  );
}
