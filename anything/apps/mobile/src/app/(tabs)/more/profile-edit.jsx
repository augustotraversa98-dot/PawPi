import { normalizeWeightUnit } from "@/utils/weightUnitAlias";
import React, { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  Platform,
  ActivityIndicator,
  Alert,
} from "react-native";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { alertPermissionDenied } from "@/utils/permissionAlert";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useNavigation } from "expo-router";
import { ArrowLeft, Check, Camera } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { useCurrentPet } from "@/hooks/usePetProfile";
import useUpload from "@/utils/useUpload";
import { useQueryClient } from "@tanstack/react-query";
import KeyboardAvoidingAnimatedView from "@/components/KeyboardAvoidingAnimatedView";
import BirthdayOrAgeField from "@/components/Pets/BirthdayOrAgeField";
import AdoptionDateField from "@/components/Pets/AdoptionDateField";
import { ageFormFromPet, estimateToSave, hasInvalidAge, petKeepsEstimates } from "@/utils/petAgeForm";
import { decimalToInput, parseWeight } from "@/utils/decimal";
import BreedPicker from "@/components/BreedPicker";
import SpeciesPicker from "@/components/Pets/SpeciesPicker";
import { breedListFor, DEFAULT_SPECIES, normalizeSpecies, speciesEmoji } from "@/constants/species";
import { canonicalizeDateValue } from "@/utils/canonicalDateTime";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
} from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import useBottomClearance from "@/hooks/useBottomClearance";
import useKeyboardMetrics from "@/hooks/useKeyboardMetrics";
import { defaultWeightUnit } from "@/utils/weightUnit";
import useHandleAvailability, { canSaveHandle } from "@/hooks/useHandleAvailability";
import HandleAvailabilityHint from "@/components/HandleAvailabilityHint";
import { sanitizeHandleInput } from "@/utils/validateHandle";
import { trackFeature } from "@/telemetry/track";
import { useFormTelemetry } from "@/telemetry/useFormTelemetry";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { goBackOr } from "@/utils/navigationBack";

// Shared form field styling (Liquid Glass, ticket 2.77): sunken well + hairline
// edge + body type. Behavior of each input (value/onChange/keyboard) is unchanged.
const inputStyle = {
  backgroundColor: MATERIALS.surfaceSunken,
  borderRadius: RADIUS.control,
  padding: SPACING.md + 2,
  ...TYPE.body,
  color: COLORS.warmBrown,
  borderWidth: 1,
  borderColor: MATERIALS.hairline,
};

const fieldLabelStyle = { ...TYPE.callout, fontWeight: "700", color: COLORS.warmBrown };

export default function ProfileEditScreen() {
  const insets = useSafeAreaInsets();
  // Keeps the sticky Save footer above the native tab bar (QA 2026-10-16 bug 01).
  const bottomClearance = useBottomClearance();
  // While typing, the Save footer joins the layout (instead of floating over the form,
  // where it hid the focused field) and drops the tab-bar clearance.
  const { keyboardVisible } = useKeyboardMetrics();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  const { data: currentPet, isLoading: loadingPet } = useCurrentPet();
  const [upload, { loading: uploading }] = useUpload();

  const [formData, setFormData] = useState({
    photo: null,
    species: DEFAULT_SPECIES,
    name: "",
    handle: "",
    description: "",
    breed: "",
    ageYears: "",
    ageMonths: "",
    // Explicit "I don't know the birthday" state (docs/roadmap.md) — not
    // just "birthday happens to be blank". Derived from the pet on load,
    // then owned by the toggle below.
    birthdayUnknown: false,
    gender: "",
    weight: "",
    weightUnit: defaultWeightUnit(),
    birthday: "",
    adoptionDate: "",
    notes: "",
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  // Leaving with unsaved edits (header Back, Android Back) asks first — the form as loaded is the baseline; a
  // finished save leaves freely. (Pattern of the AddVetRecordModal discard guard, #951.)
  const navigation = typeof useNavigation === "function" ? useNavigation() : null;
  const seededFormRef = useRef(null);
  const leavingRef = useRef(false);
  const dirtyRef = useRef(false);
  // While a save is in flight Back is ignored: discarding then would pop this screen, and the save's own
  // router.back() would pop the screen underneath too (R7-2-08, same as event-create / forum-compose).
  const busyRef = useRef(false);
  busyRef.current = isSubmitting;
  dirtyRef.current = seededFormRef.current != null && JSON.stringify(formData) !== seededFormRef.current;
  useEffect(() => {
    if (!navigation?.addListener) return undefined;
    const unsubscribe = navigation.addListener("beforeRemove", (e) => {
      if (leavingRef.current) return;
      if (busyRef.current) {
        e.preventDefault();
        return;
      }
      if (!dirtyRef.current) return;
      e.preventDefault();
      Alert.alert(t("common.discardTitle"), t("common.discardBody"), [
        { text: t("common.keepEditing"), style: "cancel" },
        {
          text: t("common.discardConfirm"),
          style: "destructive",
          onPress: () => {
            leavingRef.current = true;
            navigation.dispatch(e.data.action);
          },
        },
      ]);
    });
    return unsubscribe;
  }, [navigation, t]);
  // The age answers as loaded, so a save only sends an estimate the owner changed.
  const seededAge = useRef(null);
  // Same availability logic as onboarding: the pet's OWN current handle is fine; a taken or
  // malformed one blocks Save and offers free alternatives.
  const handleAvail = useHandleAvailability(formData.handle, {
    petId: currentPet?.id ?? null,
    currentHandle: currentPet?.handle || "",
    enabled: !!formData.handle.trim(),
  });
  const handleBlocksSave =
    !!formData.handle.trim() && !canSaveHandle(handleAvail.status);
  // Anonymous telemetry (additive): the Edit Profile form (view / complete / abandon / error).
  const formTelemetry = useFormTelemetry("edit_profile");

  // Pick a new pet photo from the library (the save handler uploads it). Replaces the previous
  // "coming soon" placeholder (App Store readiness 2.78 — no no-op buttons).
  const pickPhoto = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        alertPermissionDenied(t, t("profileEdit.photoPermTitle"), t("profileEdit.photoPermBody"));
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });
      if (!result.canceled && result.assets?.[0]?.uri) {
        setFormData((prev) => ({ ...prev, photo: result.assets[0].uri }));
      }
    } catch (e) {
      Alert.alert(t("profileEdit.couldNotPickPhoto"), friendlyErrorMessage(e, "common.pleaseTryAgain"));
    }
  };

  // Pre-fill form with current pet data
  useEffect(() => {
    if (currentPet) {
      console.log("[Profile Edit] Pre-filling form with pet data:", currentPet);

      seededAge.current = ageFormFromPet(currentPet);
      const seeded = {
        photo: currentPet.avatar_url || null,
        species: normalizeSpecies(currentPet.species),
        name: currentPet.name || "",
        handle: currentPet.handle || "",
        description: currentPet.description || "",
        breed: currentPet.breed || "",
        ...seededAge.current,
        gender: currentPet.gender || "",
        weight: decimalToInput(currentPet.weight),
        weightUnit:
          normalizeWeightUnit(currentPet.weight_unit) ||
          (currentPet.weight ? "lbs" : defaultWeightUnit()),
        birthday: canonicalizeDateValue(currentPet.birthday),
        adoptionDate: canonicalizeDateValue(currentPet.adoption_date),
        notes: currentPet.notes || "",
      };
      seededFormRef.current = JSON.stringify(seeded);
      setFormData(seeded);
    }
  }, [currentPet]);

  const handleSave = async () => {
    if (!formData.name.trim()) {
      Alert.alert(t("common.error"), t("profileEdit.nameRequired"));
      return;
    }

    if (!currentPet?.id) {
      Alert.alert(t("common.error"), t("profileEdit.noPetToUpdate"));
      return;
    }

    if (handleBlocksSave) return;

    // Refused before anything is uploaded or sent: never save a weight or an age that was read by guessing.
    const weight = parseWeight(formData.weight, formData.weightUnit);
    if (weight.invalid) {
      Alert.alert(t("common.error"), t("common.invalidWeight", { max: weight.max, unit: weight.unit }));
      return;
    }
    if (hasInvalidAge(formData)) {
      Alert.alert(t("common.error"), t("common.wholeNumber"));
      return;
    }

    setIsSubmitting(true);

    try {
      console.log("[Profile Edit] ========================================");
      console.log("[Profile Edit] Starting profile update...");
      console.log("[Profile Edit] Pet ID:", currentPet.id);
      console.log("[Profile Edit] Form data:", formData);

      let uploadedAvatarUrl = currentPet.avatar_url; // Keep existing if no new photo

      // Upload new photo if changed
      if (formData.photo && formData.photo !== currentPet.avatar_url) {
        console.log("[Profile Edit] Uploading new photo...");

        const uploadResult = await upload({
          reactNativeAsset: {
            uri: formData.photo,
            name: `pet-avatar-${Date.now()}.jpg`,
            mimeType: "image/jpeg",
          },
        });

        if (uploadResult.error) {
          throw new Error(`Photo upload failed: ${uploadResult.error}`);
        }

        if (!uploadResult.url) {
          throw new Error("Photo upload succeeded but no URL was returned");
        }

        uploadedAvatarUrl = uploadResult.url;
        console.log("[Profile Edit] ✅ Photo uploaded:", uploadedAvatarUrl);
      }

      // Prepare update payload. When the birthday is marked unknown, birthday is
      // explicitly cleared. age_years/age_months are only included for an
      // estimate the owner entered or changed (utils/petAgeForm.js), so saving
      // something else never restarts an estimate.
      const updatePayload = {
        name: formData.name.trim(),
        handle: formData.handle || null,
        description: formData.description.trim() || null,
        avatar_url: uploadedAvatarUrl,
        species: normalizeSpecies(formData.species),
        breed: formData.breed || null,
        gender: formData.gender || null,
        weight: weight.value ?? null,
        weight_unit: formData.weightUnit || "lbs",
        birthday: formData.birthdayUnknown ? null : formData.birthday || null,
        adoption_date: formData.adoptionDate || null,
        notes: formData.notes || null,
      };
      const estimate = estimateToSave(formData, seededAge.current);
      if (estimate) {
        updatePayload.age_years = estimate.years;
        updatePayload.age_months = estimate.months;
      }

      console.log(
        "[Profile Edit] Update payload:",
        JSON.stringify(updatePayload, null, 2),
      );

      // Update pet via API
      const response = await fetch(`/api/pets/${currentPet.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updatePayload),
      });

      if (!response.ok) {
        const errorData = await response.json();
        console.error("[Profile Edit] ERROR:", errorData);
        // Lost a race for the handle (or it was rejected): show fresh alternatives, not a raw error.
        if (errorData?.code === "handle_taken" || errorData?.code === "handle_invalid") {
          handleAvail.markTaken(formData.handle, errorData.alternatives);
          Alert.alert(t("common.error"), t("onboarding.handleSaveTaken"));
          return;
        }
        throw new Error(errorData.error || "Failed to update profile");
      }

      const { pet } = await response.json();
      console.log("[Profile Edit] ✅ Pet updated successfully:", pet);

      // Invalidate + immediately refetch the pets query so anything derived from
      // the pet row updates without an app restart — e.g. the Home "Getting
      // started" card's isProfileComplete() flips to done the moment breed / age /
      // gender / weight are filled in here. (usePetProfile keys off ["pets"].)
      await queryClient.invalidateQueries({ queryKey: ["pets"] });
      await queryClient.refetchQueries({ queryKey: ["pets"] });

      // A weight edit here can land in health_weight_logs now (petWeight.js
      // logCurrentWeight — once the pet has any weigh-in history), not just
      // pets.weight, so the Health → Track weight chart/history must refresh
      // too, same as WeightModal.jsx does after logging a weight there.
      await queryClient.invalidateQueries({ queryKey: ["health", "weight-logs"] });
      await queryClient.invalidateQueries({ queryKey: ["health", "timeline"] });

      console.log("[Profile Edit] ✅ Profile update complete!");
      console.log("[Profile Edit] ========================================");

      formTelemetry.complete();
      trackFeature("edit_profile");
      Alert.alert(t("profileEdit.successTitle"), t("profileEdit.successBody"));
      leavingRef.current = true; // saved: leaving is not "discarding"
      goBackOr(router, "/(tabs)/more");
    } catch (error) {
      console.error("[Profile Edit] ========================================");
      console.error("[Profile Edit] ERROR:", error.message);
      console.error("[Profile Edit] ========================================");
      formTelemetry.error();
      Alert.alert(
        t("common.error"),
        friendlyErrorMessage(error, "profileEdit.couldNotSave"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loadingPet) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: COLORS.cream,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <ActivityIndicator size="large" color={COLORS.coral} />
      </View>
    );
  }

  if (!currentPet) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: COLORS.cream,
          justifyContent: "center",
          alignItems: "center",
          padding: SPACING.xl,
        }}
      >
        <Text style={[TYPE.headline, { color: COLORS.mutedBrown, fontWeight: "500", textAlign: "center" }]}>
          {t("profileEdit.noPet")}
        </Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingAnimatedView
      style={{ flex: 1, backgroundColor: COLORS.cream }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <View style={{ flex: 1, paddingTop: insets.top }}>
        {/* Header */}
        <View
          style={{
            paddingHorizontal: SPACING.xl,
            paddingBottom: SPACING.md + 2,
            backgroundColor: MATERIALS.surface,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            borderBottomWidth: 1,
            borderBottomColor: MATERIALS.hairline,
          }}
        >
          <PressableScale accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => goBackOr(router, "/(tabs)/more")}>
            <ArrowLeft size={22} color={COLORS.warmBrown} />
          </PressableScale>
          <Text style={[TYPE.headline, { fontWeight: "800", color: COLORS.warmBrown }]}>
            {t("profileEdit.title")}
          </Text>
          <View style={{ width: 22 }} />
        </View>

        {/* Form */}
        <KeyboardAwareScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            paddingHorizontal: 20,
            paddingTop: 20,
            paddingBottom: keyboardVisible ? SPACING.xl : bottomClearance + 120,
          }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Photo */}
          <View style={{ alignItems: "center", marginBottom: SPACING.xxxl - 2 }}>
            {formData.photo ? (
              <Image
                source={{ uri: formData.photo }}
                style={{ width: 120, height: 120, borderRadius: 60 }}
                contentFit="cover"
              />
            ) : (
              <View
                style={{
                  width: 120,
                  height: 120,
                  borderRadius: 60,
                  backgroundColor: MATERIALS.surfaceSunken,
                  justifyContent: "center",
                  alignItems: "center",
                }}
              >
                <Text style={{ fontSize: 60 }}>{speciesEmoji(formData.species)}</Text>
              </View>
            )}
            <PressableScale
              testID="change-photo"
              onPress={pickPhoto}
              accessibilityRole="button"
              style={{
                marginTop: SPACING.md,
                paddingVertical: SPACING.sm + 2,
                paddingHorizontal: SPACING.xl,
                backgroundColor: MATERIALS.surfaceSunken,
                borderRadius: RADIUS.control,
                flexDirection: "row",
                alignItems: "center",
                gap: SPACING.sm,
              }}
            >
              <Camera size={16} color={COLORS.coral} />
              <Text style={[TYPE.callout, { fontWeight: "700", color: COLORS.coral }]}>
                {t("profileEdit.changePhoto")}
              </Text>
            </PressableScale>
          </View>

          {/* Name */}
          <FormField
            label={t("profileEdit.fieldName")}
            value={formData.name}
            onChangeText={(text) =>
              setFormData((prev) => ({ ...prev, name: text }))
            }
            placeholder={t("profileEdit.namePlaceholder")}
            required
          />

          {/* Handle */}
          <FormField
            label={t("profileEdit.fieldHandle")}
            value={formData.handle}
            onChangeText={(text) =>
              setFormData((prev) => ({ ...prev, handle: sanitizeHandleInput(text) }))
            }
            placeholder={t("profileEdit.handlePlaceholder")}
            autoCapitalize="none"
            marginBottom={SPACING.sm}
          />
          <View style={{ marginBottom: SPACING.xl }}>
            <HandleAvailabilityHint
              availability={handleAvail}
              testIDPrefix="profile-edit-handle"
              onPickAlternative={(alt) =>
                setFormData((prev) => ({ ...prev, handle: alt }))
              }
            />
          </View>

          {/* Description — the public "about" bio shown on the pet's profile (distinct from Notes below, which
              stays private). */}
          <View style={{ marginBottom: SPACING.xl }}>
            <Text style={[fieldLabelStyle, { marginBottom: SPACING.sm }]}>
              {t("profileEdit.fieldDescription")}
            </Text>
            <TextInput
              accessibilityLabel={t("profileEdit.fieldDescription")}
              style={{
                ...inputStyle,
                ...TYPE.callout,
                color: COLORS.warmBrown,
                minHeight: 80,
                textAlignVertical: "top",
              }}
              placeholder={t("profileEdit.descriptionPlaceholder")}
              placeholderTextColor={COLORS.mutedBrown}
              value={formData.description}
              onChangeText={(text) =>
                setFormData((prev) => ({ ...prev, description: text }))
              }
              maxLength={280}
              multiline
            />
          </View>

          {/* Kind of pet (0178). Changing it is allowed (a mistaken tap must not strand the owner) but asks first,
              because routines and care lists follow the species. The breed from the other list is cleared. */}
          <View style={{ marginBottom: SPACING.xl }}>
            <SpeciesPicker
              title={t("species.pickerLabel")}
              value={formData.species}
              onChange={(species) => {
                if (species === formData.species) return;
                const apply = () =>
                  setFormData((prev) => ({ ...prev, species, breed: "" }));
                const saved = normalizeSpecies(currentPet?.species);
                if (species === saved) return apply();
                Alert.alert(
                  t("species.changeTitle"),
                  t("species.changeBody", {
                    name: formData.name.trim() || currentPet?.name || "",
                    species: t(`species.names.${species}`),
                  }),
                  [
                    { text: t("common.cancel"), style: "cancel" },
                    { text: t("species.changeConfirm"), onPress: apply },
                  ],
                );
              }}
            />
          </View>

          {/* Breed — dog / cat: searchable picker (canonical list + Mixed breed + custom); other species: free text */}
          <View style={{ marginBottom: SPACING.xl }}>
            <Text style={[fieldLabelStyle, { marginBottom: SPACING.sm }]}>
              {breedListFor(formData.species) ? t("profileEdit.fieldBreed") : t("species.kindLabel")}
            </Text>
            {breedListFor(formData.species) ? (
              <BreedPicker
                key={formData.species}
                species={formData.species}
                value={formData.breed}
                onChange={(value) =>
                  setFormData((prev) => ({ ...prev, breed: value }))
                }
              />
            ) : (
              <TextInput
                testID="profile-edit-kind"
                value={formData.breed}
                onChangeText={(text) => setFormData((prev) => ({ ...prev, breed: text }))}
                placeholder={t("species.kindPlaceholder")}
                placeholderTextColor={COLORS.mutedBrown}
                maxLength={60}
                accessibilityLabel={t("species.kindLabel")}
                style={[
                  TYPE.body,
                  {
                    backgroundColor: MATERIALS.surfaceSunken,
                    borderRadius: RADIUS.control,
                    padding: SPACING.lg,
                    color: COLORS.warmBrown,
                  },
                ]}
              />
            )}
          </View>

          {/* Gender */}
          <Text style={[fieldLabelStyle, { marginBottom: SPACING.sm }]}>
            {t("profileEdit.fieldGender")}
          </Text>
          <View style={{ flexDirection: "row", gap: SPACING.sm + 2, marginBottom: SPACING.xl }}>
            {["male", "female", "unknown"].map((option) => (
              <PressableScale
                key={option}
                onPress={() =>
                  setFormData((prev) => ({ ...prev, gender: option }))
                }
                accessibilityRole="button"
                style={{
                  flex: 1,
                  paddingVertical: SPACING.md,
                  paddingHorizontal: SPACING.md,
                  borderRadius: RADIUS.control,
                  backgroundColor:
                    formData.gender === option ? COLORS.coral : MATERIALS.surfaceSunken,
                  borderWidth: 1,
                  borderColor: formData.gender === option ? COLORS.coral : COLORS.peach,
                  alignItems: "center",
                }}
              >
                <Text
                  style={[
                    TYPE.callout,
                    { fontWeight: "700", color: formData.gender === option ? "#FFF" : COLORS.warmBrown },
                  ]}
                >
                  {t(`profileEdit.gender${option.charAt(0).toUpperCase() + option.slice(1)}`)}
                </Text>
              </PressableScale>
            ))}
          </View>

          {/* Weight */}
          <Text style={[fieldLabelStyle, { marginBottom: SPACING.sm }]}>
            {t("profileEdit.fieldWeight")}
          </Text>
          <View
            style={{
              flexDirection: "row",
              gap: SPACING.md,
              marginBottom: SPACING.xl,
              alignItems: "flex-end",
            }}
          >
            <View style={{ flex: 1 }}>
              <TextInput
                accessibilityLabel={t("profileEdit.fieldWeight")}
                style={inputStyle}
                placeholder="0"
                placeholderTextColor={COLORS.mutedBrown}
                value={formData.weight}
                onChangeText={(text) => setFormData((prev) => ({ ...prev, weight: text }))}
                keyboardType="decimal-pad"
              />
            </View>
            <View style={{ flexDirection: "row", gap: SPACING.sm }}>
              {["kg", "lbs"].map((unit) => (
                <PressableScale
                  key={unit}
                  onPress={() =>
                    setFormData((prev) => ({ ...prev, weightUnit: unit }))
                  }
                  accessibilityRole="button"
                  accessibilityState={{ selected: formData.weightUnit === unit }}
                  style={{
                    paddingVertical: SPACING.md + 2,
                    paddingHorizontal: SPACING.xl,
                    borderRadius: RADIUS.control,
                    backgroundColor:
                      formData.weightUnit === unit ? COLORS.coral : MATERIALS.surfaceSunken,
                    borderWidth: 1,
                    borderColor:
                      formData.weightUnit === unit ? COLORS.coral : COLORS.peach,
                  }}
                >
                  <Text
                    style={[
                      TYPE.callout,
                      { fontWeight: "700", color: formData.weightUnit === unit ? "#FFF" : COLORS.warmBrown },
                    ]}
                  >
                    {unit}
                  </Text>
                </PressableScale>
              ))}
            </View>
          </View>

          {/* Birth date (known) or estimated age (unknown) — mutually exclusive */}
          <View style={{ marginBottom: SPACING.xl }}>
            {/* The heading names the date field, which an estimate replaces. */}
            {formData.birthdayUnknown ? null : (
              <Text style={[fieldLabelStyle, { marginBottom: SPACING.sm }]}>
                {t("profileEdit.fieldBirthday")}
              </Text>
            )}
            <BirthdayOrAgeField
              birthdayUnknown={formData.birthdayUnknown}
              onToggleUnknown={(unknown) =>
                setFormData((prev) => ({ ...prev, birthdayUnknown: unknown }))
              }
              birthday={formData.birthday}
              onBirthdayChange={(date) =>
                setFormData((prev) => ({ ...prev, birthday: date }))
              }
              ageYears={formData.ageYears}
              onAgeYearsChange={(text) =>
                setFormData((prev) => ({ ...prev, ageYears: text }))
              }
              ageMonths={formData.ageMonths}
              onAgeMonthsChange={(text) =>
                setFormData((prev) => ({ ...prev, ageMonths: text }))
              }
              estimateGrows={petKeepsEstimates(currentPet)}
            />
          </View>

          {/* Adoption Date */}
          <View style={{ marginBottom: SPACING.xl }}>
            <Text style={[fieldLabelStyle, { marginBottom: SPACING.sm }]}>
              {t("profileEdit.fieldAdoption")}
            </Text>
            <AdoptionDateField
              value={formData.adoptionDate}
              onChange={(date) =>
                setFormData((prev) => ({ ...prev, adoptionDate: date }))
              }
              fieldStyle={{
                backgroundColor: MATERIALS.surfaceSunken,
                padding: SPACING.md + 2,
                borderColor: MATERIALS.hairline,
              }}
              textStyle={{ ...TYPE.body }}
            />
          </View>

          {/* Notes */}
          <Text style={[fieldLabelStyle, { marginBottom: SPACING.sm }]}>
            {t("profileEdit.fieldNotes")}
          </Text>
          <TextInput
            accessibilityLabel={t("profileEdit.fieldNotes")}
            style={{
              ...inputStyle,
              ...TYPE.callout,
              color: COLORS.warmBrown,
              minHeight: 120,
              textAlignVertical: "top",
            }}
            placeholder={t("profileEdit.notesPlaceholder")}
            placeholderTextColor={COLORS.mutedBrown}
            value={formData.notes}
            onChangeText={(text) =>
              setFormData((prev) => ({ ...prev, notes: text }))
            }
            multiline
          />
        </KeyboardAwareScrollView>

        {/* Save Button */}
        <View
          testID="profile-edit-footer"
          style={{
            position: keyboardVisible ? "relative" : "absolute",
            bottom: 0,
            left: 0,
            right: 0,
            backgroundColor: COLORS.cream,
            paddingHorizontal: SPACING.xl,
            paddingTop: keyboardVisible ? SPACING.md : SPACING.lg,
            paddingBottom: keyboardVisible ? SPACING.md : bottomClearance + SPACING.lg,
            borderTopWidth: 1,
            borderTopColor: MATERIALS.hairline,
          }}
        >
          <PressableScale
            trackId="edit_profile_save"
            onPress={handleSave}
            disabled={isSubmitting || !formData.name.trim() || handleBlocksSave}
            accessibilityRole="button"
            style={{
              backgroundColor:
                formData.name.trim() && !handleBlocksSave
                  ? COLORS.coral
                  : MATERIALS.surfaceSunken,
              borderRadius: RADIUS.control,
              height: 56,
              flexDirection: "row",
              justifyContent: "center",
              alignItems: "center",
              gap: SPACING.sm,
            }}
          >
            {isSubmitting ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <>
                <Text style={[TYPE.headline, { color: "#FFF", fontWeight: "800" }]}>
                  {t("profileEdit.saveChanges")}
                </Text>
                <Check size={20} color="#FFF" />
              </>
            )}
          </PressableScale>
        </View>
      </View>
    </KeyboardAvoidingAnimatedView>
  );
}

const FormField = ({
  label,
  value,
  onChangeText,
  placeholder,
  required = false,
  keyboardType = "default",
  autoCapitalize = "words",
  marginBottom = SPACING.xl,
}) => (
  <View style={{ marginBottom }}>
    <Text style={[fieldLabelStyle, { marginBottom: SPACING.sm }]}>
      {label} {required && <Text style={{ color: COLORS.coral }}>*</Text>}
    </Text>
    <TextInput
      accessibilityLabel={label}
      style={inputStyle}
      placeholder={placeholder}
      placeholderTextColor={COLORS.mutedBrown}
      value={value}
      onChangeText={onChangeText}
      keyboardType={keyboardType}
      autoCapitalize={autoCapitalize}
    />
  </View>
);
