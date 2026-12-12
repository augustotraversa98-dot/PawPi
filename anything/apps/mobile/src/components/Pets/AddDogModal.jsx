import React, { useRef, useState } from "react";
import { withFriendlyError } from "@/utils/withFriendlyError";
import { alertPermissionDenied } from "@/utils/permissionAlert";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Platform,
  ActivityIndicator,
  Alert,
  ActionSheetIOS,
} from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import { X, Check, Camera } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/colors";
import { useCreatePet, useCurrentPet, usePetProfile } from "@/hooks/usePetProfile";
import { uuidv4 } from "@/telemetry/uuid";
import { ownerNameOfPet } from "@/utils/petPermissions";
import { findSamePet } from "@/utils/findSamePet";
import useUpload from "@/utils/useUpload";
import DateField from "@/components/DateField";
import BreedPicker from "@/components/BreedPicker";
import SpeciesPicker from "@/components/Pets/SpeciesPicker";
import { breedListFor, DEFAULT_SPECIES, speciesEmoji } from "@/constants/species";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import { defaultWeightUnit } from "@/utils/weightUnit";
import { parseWeight } from "@/utils/decimal";
import { trackFeature } from "@/telemetry/track";
import { useFormTelemetry } from "@/telemetry/useFormTelemetry";
import { keyboardFirstBack } from "@/utils/keyboardFirstBack";

const makeEmpty = () => ({
  photo: null,
  species: DEFAULT_SPECIES,
  name: "",
  breed: "",
  gender: "",
  weight: "",
  weightUnit: defaultWeightUnit(),
  birthday: "",
  notes: "",
});

// Lightweight "add a dog" form. Creates ONE pets row for the current owner via
// POST /api/pets (owner_user_id resolved server-side), makes the new dog active
// via setCurrentPet, then closes. Does NOT touch auth/session or onboarding.
export function AddDogModal({ visible, onClose }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const createPet = useCreatePet();
  const { setCurrentPet } = useCurrentPet();
  // Every dog the person already has, shared ones included (the duplicate check below must see them).
  const { data: knownPets } = usePetProfile();
  const [upload, { loading: uploading }] = useUpload();
  // ONE Idempotency-Key per "add this dog" attempt, reused by every retry of it (a lost response / double tap can never create a second
  // row); a fresh key once the name changes or the attempt succeeded. { key, name } | null.
  const attemptRef = useRef(null);

  const [form, setForm] = useState(makeEmpty);
  const [submitting, setSubmitting] = useState(false);
  // Anonymous telemetry (additive): view when the modal opens, abandon if it closes unsaved.
  const formTelemetry = useFormTelemetry("add_dog", { active: visible });

  const setField = (key, value) => setForm((p) => ({ ...p, [key]: value }));

  const close = () => {
    setForm(makeEmpty());
    attemptRef.current = null;
    onClose();
  };

  // X / Android Back: a filled form asks before throwing the typed dog away (pattern from AddVetRecordModal, #951);
  // an untouched form closes at once. While saving, closing is ignored (the save would land on a reset form).
  const isDirty = JSON.stringify(form) !== JSON.stringify({ ...makeEmpty(), weightUnit: form.weightUnit });
  const requestClose = () => {
    if (submitting || uploading) return;
    if (!isDirty) {
      close();
      return;
    }
    Alert.alert(t("common.discardTitle"), t("common.discardBody"), [
      { text: t("common.keepEditing"), style: "cancel" },
      { text: t("common.discardConfirm"), style: "destructive", onPress: close },
    ]);
  };

  const keyForName = (name) => {
    const norm = name.trim().toLowerCase();
    if (!attemptRef.current || attemptRef.current.name !== norm) {
      attemptRef.current = { key: uuidv4(), name: norm };
    }
    return attemptRef.current.key;
  };

  const pickFromGallery = withFriendlyError(async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (!result.canceled) setField("photo", result.assets[0].uri);
  });

  const takePhoto = withFriendlyError(async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      alertPermissionDenied(t, t("addDog.cameraPermTitle"), t("addDog.cameraPermBody"));
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (!result.canceled) setField("photo", result.assets[0].uri);
  });

  const handlePickPhoto = () => {
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [t("common.cancel"), t("addDog.takePhotoIcon"), t("addDog.chooseFromGalleryIcon")],
          cancelButtonIndex: 0,
        },
        (idx) => {
          if (idx === 1) takePhoto();
          if (idx === 2) pickFromGallery();
        },
      );
    } else {
      Alert.alert(t("addDog.addPhotoTitle"), t("addDog.addPhotoBody"), [
        { text: t("addDog.takePhoto"), onPress: takePhoto },
        { text: t("addDog.chooseFromGallery"), onPress: pickFromGallery },
        { text: t("common.cancel"), style: "cancel" },
      ]);
    }
  };

  // A dog with this name is already in the list (own or SHARED with the person): the usual way a partner ends up with the same dog twice.
  // Ask before creating; "different dog" goes ahead (the Idempotency-Key makes sure it is created exactly once).
  const handleSave = () => {
    const name = form.name.trim();
    if (!name) {
      Alert.alert(t("addDog.nameNeededTitle"), t("addDog.nameNeededBody"));
      return;
    }
    const weight = parseWeight(form.weight, form.weightUnit);
    if (weight.invalid) {
      Alert.alert(t("common.error"), t("common.invalidWeight", { max: weight.max, unit: weight.unit }));
      return;
    }
    const same = findSamePet(knownPets, name);
    if (same) {
      Alert.alert(
        t("addDog.dupTitle", { name }),
        same.is_shared
          ? t("addDog.dupBodyShared", { name, owner: ownerNameOfPet(same) || "" })
          : t("addDog.dupBodyOwn", { name }),
        [
          { text: t("addDog.dupCancel"), style: "cancel" },
          { text: t("addDog.dupDifferent"), onPress: () => saveDog() },
        ],
      );
      return;
    }
    saveDog();
  };

  const saveDog = async () => {
    setSubmitting(true);
    try {
      let avatarUrl = null;
      if (form.photo) {
        const uploadResult = await upload({
          reactNativeAsset: {
            uri: form.photo,
            name: `pet-avatar-${Date.now()}.jpg`,
            mimeType: "image/jpeg",
          },
        });
        if (uploadResult.error || !uploadResult.url) {
          throw new Error("photo upload failed");
        }
        avatarUrl = uploadResult.url;
      }

      const result = await createPet.mutateAsync({
        name: form.name.trim(),
        species: form.species,
        breed: form.breed.trim() || null,
        gender: form.gender || null,
        weight: parseWeight(form.weight, form.weightUnit).value ?? null,
        weight_unit: form.weightUnit,
        birthday: form.birthday.trim() || null,
        notes: form.notes.trim() || null,
        avatar_url: avatarUrl,
        idempotencyKey: keyForName(form.name),
      });

      attemptRef.current = null; // created: the next "add a dog" is a new attempt
      const newPetId = result?.pet?.id;
      if (newPetId) setCurrentPet(newPetId);
      formTelemetry.complete();
      trackFeature("add_dog");

      Alert.alert(t("addDog.savedTitle"), t("addDog.savedBody", { name: form.name.trim() }));
      close();
    } catch (error) {
      formTelemetry.error();
      Alert.alert(t("addDog.errorTitle"), t("addDog.errorBody"));
    } finally {
      setSubmitting(false);
    }
  };

  const busy = submitting || uploading;
  const canSave = !!form.name.trim() && !busy;

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={keyboardFirstBack(requestClose)}
      variant="screen"
      backgroundColor={COLORS.cream}
      contentContainerStyle={{ padding: 20, paddingBottom: 24 }}
      header={(
        <>
          {/* Header */}
          <View
            style={{
              paddingTop: insets.top + 8,
              paddingHorizontal: 20,
              paddingBottom: 14,
              backgroundColor: COLORS.card,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              borderBottomWidth: 1,
              borderBottomColor: COLORS.peach,
            }}
          >
            <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} testID="add-dog-close" onPress={requestClose}>
              <X size={22} color={COLORS.warmBrown} />
            </TouchableOpacity>
            <Text
              style={{ fontSize: 18, fontWeight: "800", color: COLORS.warmBrown }}
            >
              {t("addDog.title")}
            </Text>
            <View style={{ width: 22 }} />
          </View>
        </>
      )}
      footer={(
        <>
          {/* Save */}
          <View
            style={{
              backgroundColor: COLORS.cream,
              paddingHorizontal: 20,
              paddingTop: 16,
              paddingBottom: 0,
              borderTopWidth: 1,
              borderTopColor: COLORS.sand,
            }}
          >
            <TouchableOpacity
              testID="add-dog-save"
              accessibilityRole="button"
              accessibilityState={{ disabled: !canSave }}
              onPress={handleSave}
              disabled={!canSave}
              style={{
                backgroundColor: canSave ? COLORS.coral : COLORS.sand,
                borderRadius: 18,
                height: 56,
                flexDirection: "row",
                justifyContent: "center",
                alignItems: "center",
                gap: 8,
              }}
            >
              {busy ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <>
                  <Text
                    style={{ color: "#FFF", fontSize: 17, fontWeight: "800" }}
                  >
                    {t("common.save")}
                  </Text>
                  <Check size={20} color="#FFF" />
                </>
              )}
            </TouchableOpacity>
          </View>
        </>
      )}
    >
      {/* Photo */}
      <View style={{ alignItems: "center", marginBottom: 28 }}>
        {form.photo ? (
          <Image
            source={{ uri: form.photo }}
            style={{ width: 120, height: 120, borderRadius: 60 }}
            contentFit="cover"
          />
        ) : (
          <View
            style={{
              width: 120,
              height: 120,
              borderRadius: 60,
              backgroundColor: COLORS.sand,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <Text style={{ fontSize: 60 }}>{speciesEmoji(form.species)}</Text>
          </View>
        )}
        <TouchableOpacity
          onPress={handlePickPhoto}
          accessibilityRole="button"
          style={{
            marginTop: 12,
            paddingVertical: 10,
            paddingHorizontal: 20,
            backgroundColor: COLORS.sand,
            borderRadius: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Camera size={16} color={COLORS.coral} />
          <Text
            style={{ fontSize: 14, fontWeight: "700", color: COLORS.coral }}
          >
            {form.photo ? t("addDog.changePhoto") : t("addDog.addPhoto")}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Kind of pet (0178): dog and cat first, the rest one tap away. A breed from the other list is cleared. */}
      <View style={{ marginBottom: 20 }}>
        <SpeciesPicker
          title={t("species.pickerLabel")}
          value={form.species}
          onChange={(species) =>
            setForm((prev) => (prev.species === species ? prev : { ...prev, species, breed: "" }))
          }
        />
      </View>

      {/* Name */}
      <Field
        label={t("addDog.fieldName")}
        required
        value={form.name}
        onChangeText={(v) => setField("name", v)}
        placeholder={t("addDog.namePlaceholder")}
      />

      {/* Breed — dog / cat: searchable picker (canonical list + Mixed breed + custom); other species: free text */}
      {breedListFor(form.species) ? (
        <View style={{ marginBottom: 20 }}>
          <Label>{t("addDog.fieldBreed")}</Label>
          <BreedPicker
            key={form.species}
            species={form.species}
            value={form.breed}
            onChange={(value) => setField("breed", value)}
          />
        </View>
      ) : (
        <Field
          label={t("species.kindLabel")}
          value={form.breed}
          onChangeText={(v) => setField("breed", v)}
          placeholder={t("species.kindPlaceholder")}
        />
      )}

      {/* Gender */}
      <Label>{t("addDog.fieldGender")}</Label>
      <View style={{ flexDirection: "row", gap: 10, marginBottom: 20 }}>
        {[
          { key: "male", label: t("addDog.genderMale") },
          { key: "female", label: t("addDog.genderFemale") },
          { key: "unknown", label: t("addDog.genderUnknown") },
        ].map(({ key: option, label }) => {
          const selected = form.gender === option;
          return (
            <TouchableOpacity
              key={option}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              onPress={() => setField("gender", option)}
              style={{
                flex: 1,
                paddingVertical: 12,
                borderRadius: 12,
                backgroundColor: selected ? COLORS.coral : COLORS.sand,
                borderWidth: 1,
                borderColor: selected ? COLORS.coral : COLORS.peach,
                alignItems: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 14,
                  fontWeight: "700",
                  color: selected ? "#FFF" : COLORS.warmBrown,
                }}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Weight */}
      <Label>{t("addDog.fieldWeight")}</Label>
      <View
        style={{
          flexDirection: "row",
          gap: 12,
          marginBottom: 20,
          alignItems: "flex-end",
        }}
      >
        <View style={{ flex: 1 }}>
          <TextInput
            accessibilityLabel={t("addDog.fieldWeight")}
            style={inputStyle}
            placeholder="0"
            placeholderTextColor={COLORS.mutedBrown}
            value={form.weight}
            onChangeText={(v) => setField("weight", v)}
            keyboardType="decimal-pad"
          />
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {["kg", "lbs"].map((unit) => {
            const selected = form.weightUnit === unit;
            return (
              <TouchableOpacity
                key={unit}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                onPress={() => setField("weightUnit", unit)}
                style={{
                  paddingVertical: 14,
                  paddingHorizontal: 20,
                  borderRadius: 12,
                  backgroundColor: selected ? COLORS.coral : COLORS.sand,
                  borderWidth: 1,
                  borderColor: selected ? COLORS.coral : COLORS.peach,
                }}
              >
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "700",
                    color: selected ? "#FFF" : COLORS.warmBrown,
                  }}
                >
                  {unit}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Birthday */}
      <View style={{ marginBottom: 20 }}>
        <Label>{t("addDog.fieldBirthday")}</Label>
        <DateField
          value={form.birthday}
          onChange={(date) => setField("birthday", date)}
          maximumDate={new Date()}
          fieldStyle={{
            backgroundColor: "#FFF",
            padding: 14,
            borderColor: COLORS.sand,
          }}
          textStyle={{ fontSize: 16, fontWeight: "600" }}
        />
      </View>

      {/* Notes */}
      <Label>{t("addDog.fieldNotes")}</Label>
      <TextInput
        accessibilityLabel={t("addDog.fieldNotes")}
        style={[inputStyle, { minHeight: 110, textAlignVertical: "top" }]}
        placeholder={t("addDog.notesPlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        value={form.notes}
        onChangeText={(v) => setField("notes", v)}
        multiline
      />
    </KeyboardSafeSheet>
  );
}

const inputStyle = {
  backgroundColor: "#FFF",
  borderRadius: 12,
  padding: 14,
  fontSize: 16,
  fontWeight: "600",
  color: COLORS.warmBrown,
  borderWidth: 1,
  borderColor: COLORS.sand,
};

const Label = ({ children }) => (
  <Text
    style={{
      fontSize: 14,
      fontWeight: "700",
      color: COLORS.warmBrown,
      marginBottom: 8,
    }}
  >
    {children}
  </Text>
);

const Field = ({ label, required = false, ...inputProps }) => (
  <View style={{ marginBottom: 20 }}>
    <Text
      style={{
        fontSize: 14,
        fontWeight: "700",
        color: COLORS.warmBrown,
        marginBottom: 8,
      }}
    >
      {label} {required && <Text style={{ color: COLORS.coral }}>*</Text>}
    </Text>
    <TextInput
      style={inputStyle}
      placeholderTextColor={COLORS.mutedBrown}
      autoCapitalize="words"
      {...inputProps}
    />
  </View>
);
