import React, { useState } from "react";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Modal,
  TextInput,
  Image,
  Alert,
  ActivityIndicator,
} from "react-native";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import KeyboardAvoidingAnimatedView from "@/components/KeyboardAvoidingAnimatedView";
import useKeyboardMetrics from "@/hooks/useKeyboardMetrics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  X,
  Camera,
  Image as ImageIcon,
  Check,
  Info,
  AlertCircle,
} from "lucide-react-native";
import * as ImagePicker from "expo-image-picker";
import useUpload from "@/utils/useUpload";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateHealthGraph } from "@/hooks/useHealthReinforcement";
import { useTranslation } from "react-i18next";
import { alertPermissionRefused as alertPermissionDenied } from "@/utils/permissionAlert";
import { friendlyErrorMessage } from "@/utils/appAlert";
import useDiscardGuard from "@/hooks/useDiscardGuard";
import { normalizeBodyArea } from "@/utils/routineShape";

const C = {
  cream: COLORS.cream,
  card: "#FFFBF7",
  coral: COLORS.coral,
  peach: "#FFE5D9",
  terracotta: COLORS.terracotta,
  warmBrown: COLORS.warmBrown,
  mutedBrown: "#8B7355",
  sage: COLORS.sage,
  sand: "#F5EDE4",
};

// Body area configurations with observation chips
const BODY_AREA_OBSERVATIONS = {
  eyes: [
    "No visible change",
    "Redness",
    "Discharge",
    "Cloudy",
    "Squinting",
    "Other",
  ],
  ears: [
    "No visible change",
    "Redness",
    "Smell",
    "Discharge",
    "Scratching",
    "Other",
  ],
  paws: [
    "No visible change",
    "Redness",
    "Swelling",
    "Limping",
    "Cracked pads",
    "Other",
  ],
  teeth: [
    "No visible change",
    "Bad breath",
    "Red gums",
    "Tartar",
    "Bleeding",
    "Other",
  ],
  skin_fur: [
    "No visible change",
    "Redness",
    "Rash",
    "Dry skin",
    "Hair loss",
    "Other",
  ],
  face: [
    "No visible change",
    "Redness",
    "Swelling",
    "Discharge",
    "Sensitivity",
    "Other",
  ],
  full_body: [
    "No visible change",
    "Redness",
    "Swelling",
    "Lumps",
    "Sensitivity",
    "Other",
  ],
  other: [
    "No visible change",
    "Redness",
    "Swelling",
    "Discharge",
    "Sensitivity",
    "Other",
  ],
};

// Display-only mapping: the English chip text is what gets saved in the note, so it stays the stored value.
const OBS_KEYS = {
  "No visible change": "noVisibleChange",
  Redness: "redness",
  Discharge: "discharge",
  Cloudy: "cloudy",
  Squinting: "squinting",
  Other: "other",
  Smell: "smell",
  Scratching: "scratching",
  Swelling: "swelling",
  Limping: "limping",
  "Cracked pads": "crackedPads",
  "Bad breath": "badBreath",
  "Red gums": "redGums",
  Tartar: "tartar",
  Bleeding: "bleeding",
  Rash: "rash",
  "Dry skin": "drySkin",
  "Hair loss": "hairLoss",
  Sensitivity: "sensitivity",
  Lumps: "lumps",
};

const BODY_AREA_LABELS = {
  eyes: "Eyes",
  ears: "Ears",
  paws: "Paws",
  teeth: "Teeth",
  skin_fur: "Skin / Fur",
  face: "Face",
  full_body: "Full Body",
  other: "Other",
};

export default function PhotoCheckCaptureModal({
  visible,
  onClose,
  bodyArea: rawBodyArea,
  reminderId,
  onComplete,
}) {
  // "Paws" saved by older routines / the demo seed -> "paws", so the label is translated and the photo is filed
  // under the same id the reminders use.
  const bodyArea = normalizeBodyArea(rawBodyArea);
  const { t } = useTranslation();
  // Full-screen Modal: edge-to-edge on Android (SDK 54), so pad by the real status/nav bars (H-08).
  const insets = useSafeAreaInsets();
  const { keyboardVisible } = useKeyboardMetrics();
  const { data: currentPet } = useCurrentPet();
  const queryClient = useQueryClient();
  const [upload, { loading: uploading }] = useUpload();

  const [step, setStep] = useState("capture"); // 'capture', 'notes', 'skipConfirm'
  const [imageUri, setImageUri] = useState(null);
  const [notes, setNotes] = useState("");
  const [selectedObservations, setSelectedObservations] = useState([]);
  const [saving, setSaving] = useState(false);

  const bodyAreaLabel = BODY_AREA_LABELS[bodyArea]
    ? t(`routineCard.areas.${bodyArea}`)
    : t("healthUi.photoCheckCapture.bodyAreaFallback");
  const observations = BODY_AREA_OBSERVATIONS[bodyArea] || [];

  const handleClose = () => {
    setStep("capture");
    setImageUri(null);
    setNotes("");
    setSelectedObservations([]);
    onClose();
  };

  // Android Back / the X with a photo taken (or notes / observations picked) asks before throwing it
  // away (R7-2-04, #951 pattern); ignored while the save is in flight. A successful save closes directly.
  const requestClose = useDiscardGuard({
    isDirty: () => !!imageUri || notes.trim().length > 0 || selectedObservations.length > 0,
    onClose: handleClose,
    busy: saving,
  });

  const handleTakePhoto = async () => {
    try {
      const permissionResult =
        await ImagePicker.requestCameraPermissionsAsync();

      if (permissionResult.granted === false) {
        alertPermissionDenied(permissionResult, { title: t("health.photoCheck.cameraPermissionTitle"), body: t("health.photoCheck.cameraPermissionBody"), cancelLabel: t("common.cancel"), settingsLabel: t("health.photoCheck.openSettings") });
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: false,
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setImageUri(result.assets[0].uri);
        setStep("notes");
      }
    } catch (error) {
      console.error("[PhotoCheckCapture] Camera error:", error);
      Alert.alert(t("health.photoCheck.errorTitle"), t("health.photoCheck.cameraError"));
    }
  };

  const handleChooseFromGallery = async () => {
    try {
      const permissionResult =
        await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (permissionResult.granted === false) {
        alertPermissionDenied(permissionResult, { title: t("health.photoCheck.libraryPermissionTitle"), body: t("health.photoCheck.cameraPermissionBody"), cancelLabel: t("common.cancel"), settingsLabel: t("health.photoCheck.openSettings") });
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: false,
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setImageUri(result.assets[0].uri);
        setStep("notes");
      }
    } catch (error) {
      console.error("[PhotoCheckCapture] Gallery error:", error);
      Alert.alert(t("health.photoCheck.errorTitle"), t("health.photoCheck.galleryError"));
    }
  };

  const handleSkipPhoto = () => {
    setStep("skipConfirm");
  };

  const handleSkipConfirmed = () => {
    setStep("notes");
  };

  const toggleObservation = (observation) => {
    if (selectedObservations.includes(observation)) {
      setSelectedObservations(
        selectedObservations.filter((o) => o !== observation),
      );
    } else {
      setSelectedObservations([...selectedObservations, observation]);
    }
  };

  const handleSave = async () => {
    if (!currentPet?.id) {
      Alert.alert(t("health.photoCheck.errorTitle"), t("health.photoCheck.noPetSelected"));
      return;
    }

    setSaving(true);

    try {
      let uploadedImageUrl = null;

      // Upload photo if provided
      if (imageUri) {
        console.log("[PhotoCheckCapture] Uploading photo...");
        // (AUDIT A-04) A body-photo is medical data → upload to the PRIVATE
        // bucket scoped to this pet. The server returns a KEY (not a URL); it is
        // stored in image_url and rendered later through the auth-gated streamer.
        const uploadResult = await upload({
          reactNativeAsset: {
            uri: imageUri,
            name: `photo_check_${bodyArea}_${Date.now()}.jpg`,
            mimeType: "image/jpeg",
          },
          visibility: "private",
          petId: currentPet.id,
        });

        if (uploadResult.error) {
          throw new Error(uploadResult.error);
        }

        uploadedImageUrl = uploadResult.key ?? uploadResult.url;
      }

      // Combine notes and observations
      const combinedNotes = [...selectedObservations, notes.trim()]
        .filter(Boolean)
        .join("; ");

      // Save to database
      console.log("[PhotoCheckCapture] Saving photo check...");
      const response = await fetch("/api/health/photo-checks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          petId: currentPet.id,
          bodyArea,
          imageUrl: uploadedImageUrl || "",
          notes: combinedNotes,
        }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to save photo check");
      }

      console.log("[PhotoCheckCapture] Photo check saved successfully");

      // (AUDIT A-24) Refresh the photo-check list + the Care Ring / vet-summary
      // readiness so the capture shows up immediately (previously invalidated
      // nothing — the new photo only appeared after a manual reload).
      queryClient.invalidateQueries({ queryKey: ["health", "photo-checks"] });
      // Health → Today resolves a due photo check against its own ["photo-checks", petId] read (useTodayReminders).
      queryClient.invalidateQueries({ queryKey: ["photo-checks", currentPet.id] });
      invalidateHealthGraph(queryClient, currentPet.id);

      // Mark reminder as complete
      if (reminderId && onComplete) {
        onComplete(reminderId);
      }

      // Success feedback
      Alert.alert(t("health.photoCheck.savedTitle"), t("health.photoCheck.savedBody"));

      // Close modal
      handleClose();
    } catch (error) {
      console.error("[PhotoCheckCapture] Save error:", error);
      Alert.alert(
        t("health.photoCheck.errorTitle"),
        friendlyErrorMessage(error, "health.photoCheck.saveError"),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      // Android back mid-upload/save is ignored (busy), so the save is not orphaned behind a closed sheet.
      onRequestClose={requestClose}
    >
      {/* Lifts the Save footer above the keyboard on BOTH platforms (RN KeyboardAvoidingView with behavior
          undefined left it under the keyboard on Android, where edge-to-edge does not resize the window). */}
      <KeyboardAvoidingAnimatedView style={{ flex: 1, backgroundColor: C.cream }} behavior="padding">
        {/* Header */}
        <View
          style={{
            paddingTop: Math.max(insets.top, 20) + 16,
            paddingHorizontal: 20,
            paddingBottom: 16,
            borderBottomWidth: 1,
            borderBottomColor: C.peach,
            backgroundColor: C.card,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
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
              {t("healthUi.photoCheckCapture.titleWithArea", { area: bodyAreaLabel })}
            </Text>
            <Text style={{ fontSize: 14, color: C.mutedBrown }}>
              {step === "capture" &&
                t("healthUi.photoCheckCapture.subtitleCapture")}
              {step === "notes" && t("healthUi.photoCheckCapture.subtitleNotes")}
              {step === "skipConfirm" && t("healthUi.photoCheckCapture.subtitleSkip")}
            </Text>
          </View>
          <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            onPress={requestClose}
            disabled={saving}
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

        {/* Capture Step */}
        {step === "capture" && (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: 20 }}
          >
            {/* Safety Info */}
            <View
              style={{
                backgroundColor: C.sand,
                borderRadius: 16,
                padding: 16,
                marginBottom: 24,
                borderWidth: 1,
                borderColor: C.peach,
                flexDirection: "row",
                gap: 10,
              }}
            >
              <Info size={16} color={C.mutedBrown} style={{ marginTop: 2 }} />
              <Text
                style={{
                  fontSize: 12,
                  color: C.mutedBrown,
                  lineHeight: 18,
                  flex: 1,
                }}
              >
                {t("healthUi.photoCheckCaptureModal.photoCheckHelpsYouTrack")}
              </Text>
            </View>

            {/* Tip */}
            <View
              style={{
                backgroundColor: "#4DB8E8" + "15",
                borderRadius: 16,
                padding: 16,
                marginBottom: 24,
                borderWidth: 1,
                borderColor: "#4DB8E8" + "40",
              }}
            >
              <Text
                style={{
                  fontSize: 14,
                  fontWeight: "600",
                  color: C.warmBrown,
                  marginBottom: 8,
                }}
              >
                {t("healthUi.photoCheckCaptureModal.photoTip")}
              </Text>
              <Text
                style={{
                  fontSize: 12,
                  color: C.mutedBrown,
                  lineHeight: 18,
                }}
              >
                {t("healthUi.photoCheckCaptureModal.tryToUseSimilarLighting")}
              </Text>
            </View>

            {/* Primary: Take Photo */}
            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleTakePhoto}
              style={{
                backgroundColor: C.coral,
                borderRadius: 18,
                padding: 20,
                marginBottom: 12,
                flexDirection: "row",
                alignItems: "center",
                gap: 14,
                shadowColor: C.coral,
                shadowOffset: { width: 0, height: 4 },
                shadowOpacity: 0.25,
                shadowRadius: 8,
                elevation: 4,
              }}
            >
              <View
                style={{
                  width: 50,
                  height: 50,
                  borderRadius: 25,
                  backgroundColor: "rgba(255,255,255,0.3)",
                  justifyContent: "center",
                  alignItems: "center",
                }}
              >
                <Camera size={24} color="#FFF" />
              </View>
              <Text
                style={{
                  fontSize: 16,
                  fontWeight: "800",
                  color: "#FFF",
                }}
              >
                {t("healthUi.photoCheckCaptureModal.takePhoto")}
              </Text>
            </TouchableOpacity>

            {/* Secondary: Choose from Gallery */}
            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleChooseFromGallery}
              style={{
                backgroundColor: C.card,
                borderRadius: 18,
                padding: 20,
                marginBottom: 24,
                flexDirection: "row",
                alignItems: "center",
                gap: 14,
                borderWidth: 1.5,
                borderColor: C.peach,
              }}
            >
              <View
                style={{
                  width: 50,
                  height: 50,
                  borderRadius: 25,
                  backgroundColor: C.sage + "20",
                  justifyContent: "center",
                  alignItems: "center",
                }}
              >
                <ImageIcon size={24} color={C.sage} />
              </View>
              <Text
                style={{
                  flexShrink: 1,
                  fontSize: 16,
                  fontWeight: "700",
                  color: C.warmBrown,
                }}
              >
                {t("healthUi.photoCheckCaptureModal.chooseFromGallery")}
              </Text>
            </TouchableOpacity>

            {/* Skip Photo Link */}
            <View
              style={{
                backgroundColor: C.sand,
                borderRadius: 16,
                padding: 16,
                borderWidth: 1,
                borderColor: C.peach,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  color: C.mutedBrown,
                  textAlign: "center",
                  marginBottom: 12,
                }}
              >
                {t("healthUi.photoCheckCaptureModal.photoRecommendedForBetterComparison")}
              </Text>
              <TouchableOpacity
                accessibilityRole="button"
                onPress={handleSkipPhoto}
                style={{
                  paddingVertical: 8,
                  alignItems: "center",
                }}
              >
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "700",
                    color: C.terracotta,
                    textDecorationLine: "underline",
                  }}
                >
                  {t("healthUi.photoCheckCaptureModal.skipPhoto")}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        )}

        {/* Skip Confirm Step */}
        {step === "skipConfirm" && (
          <View style={{ flex: 1, padding: 20, justifyContent: "center" }}>
            <View style={{ alignItems: "center", marginBottom: 32 }}>
              <View
                style={{
                  width: 80,
                  height: 80,
                  borderRadius: 40,
                  backgroundColor: "#FEF3C7",
                  justifyContent: "center",
                  alignItems: "center",
                  marginBottom: 20,
                }}
              >
                <AlertCircle size={40} color="#F59E0B" />
              </View>
              <Text
                style={{
                  fontSize: 20,
                  fontWeight: "800",
                  color: C.warmBrown,
                  textAlign: "center",
                  marginBottom: 12,
                }}
              >
                {t("healthUi.photoCheckCaptureModal.saveWithoutPhoto")}
              </Text>
              <Text
                style={{
                  fontSize: 15,
                  color: C.mutedBrown,
                  textAlign: "center",
                  lineHeight: 22,
                }}
              >
                {t("healthUi.photoCheckCaptureModal.photosMakeItEasierTo")}
              </Text>
            </View>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => setStep("capture")}
              style={{
                backgroundColor: C.coral,
                borderRadius: 16,
                paddingVertical: 16,
                alignItems: "center",
                marginBottom: 12,
              }}
            >
              <Text style={{ fontSize: 16, fontWeight: "700", color: "#FFF" }}>
                {t("healthUi.photoCheckCaptureModal.addPhoto")}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleSkipConfirmed}
              style={{
                backgroundColor: C.sand,
                borderRadius: 16,
                paddingVertical: 16,
                alignItems: "center",
                borderWidth: 1.5,
                borderColor: C.peach,
              }}
            >
              <Text
                style={{ fontSize: 16, fontWeight: "700", color: C.terracotta }}
              >
                {t("healthUi.photoCheckCaptureModal.saveNoteOnly")}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Notes Step */}
        {step === "notes" && (
          <KeyboardAwareScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: 20, paddingBottom: 120 }}
          >
            {/* Photo Preview (if photo was taken) */}
            {imageUri && (
              <View style={{ marginBottom: 24 }}>
                <Text
                  style={{
                    fontSize: 15,
                    fontWeight: "700",
                    color: C.warmBrown,
                    marginBottom: 12,
                  }}
                >
                  {t("healthUi.photoCheckCaptureModal.photoPreview")}
                </Text>
                <View
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 20,
                    padding: 12,
                    borderWidth: 1.5,
                    borderColor: C.peach,
                  }}
                >
                  <Image
                    source={{ uri: imageUri }}
                    style={{
                      width: "100%",
                      height: 200,
                      borderRadius: 14,
                    }}
                    resizeMode="cover"
                  />
                </View>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => {
                    setImageUri(null);
                    setStep("capture");
                  }}
                  style={{
                    paddingVertical: 12,
                    alignItems: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: "600",
                      color: C.terracotta,
                      textDecorationLine: "underline",
                    }}
                  >
                    {t("healthUi.photoCheckCaptureModal.changePhoto")}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Observation Chips */}
            <Text
              style={{
                fontSize: 15,
                fontWeight: "700",
                color: C.warmBrown,
                marginBottom: 12,
              }}
            >
              {t("healthUi.photoCheckCaptureModal.anythingChanged")}
            </Text>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                gap: 8,
                marginBottom: 20,
              }}
            >
              {observations.map((obs) => {
                const isSelected = selectedObservations.includes(obs);
                return (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    key={obs}
                    onPress={() => toggleObservation(obs)}
                    style={{
                      backgroundColor: isSelected ? "#4DB8E8" : C.card,
                      borderRadius: 20,
                      paddingVertical: 10,
                      paddingHorizontal: 16,
                      borderWidth: 1.5,
                      borderColor: isSelected ? "#4DB8E8" : C.peach,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: isSelected ? "700" : "600",
                        color: isSelected ? "#FFF" : C.warmBrown,
                      }}
                    >
                      {t(`healthUi.photoObs.${OBS_KEYS[obs] || "other"}`)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Notes Text Input */}
            <Text
              style={{
                fontSize: 15,
                fontWeight: "700",
                color: C.warmBrown,
                marginBottom: 12,
              }}
            >
              {t("healthUi.photoCheckCaptureModal.notesOptional")}
            </Text>
            <TextInput
              accessibilityLabel={t("healthUi.photoCheckCaptureModal.notesOptional")}
              value={notes}
              onChangeText={setNotes}
              placeholder={t("health.photoCheck.notesPlaceholder")}
              placeholderTextColor={C.mutedBrown}
              multiline
              numberOfLines={4}
              style={{
                backgroundColor: C.card,
                borderRadius: 16,
                padding: 16,
                borderWidth: 1.5,
                borderColor: C.peach,
                fontSize: 14,
                color: C.warmBrown,
                minHeight: 100,
                textAlignVertical: "top",
                marginBottom: 20,
              }}
            />

            {/* Info */}
            <View
              style={{
                backgroundColor: C.sand,
                borderRadius: 16,
                padding: 14,
                borderWidth: 1,
                borderColor: C.peach,
                flexDirection: "row",
                gap: 10,
              }}
            >
              <Info size={16} color={C.mutedBrown} style={{ marginTop: 2 }} />
              <Text
                style={{
                  fontSize: 12,
                  color: C.mutedBrown,
                  lineHeight: 18,
                  flex: 1,
                }}
              >
                {t("healthUi.photoCheckCaptureModal.thisPhotoCheckWillBe")}
              </Text>
            </View>
          </KeyboardAwareScrollView>
        )}

        {/* Save Button (only in notes step) */}
        {step === "notes" && (
          <View
            style={{
              padding: 20,
              paddingBottom: keyboardVisible ? 12 : Math.max(insets.bottom, 10) + 20,
              borderTopWidth: 1,
              borderTopColor: C.peach,
              backgroundColor: C.cream,
            }}
          >
            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleSave}
              disabled={saving || uploading}
              style={{
                backgroundColor: C.coral,
                borderRadius: 16,
                paddingVertical: 16,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                shadowColor: C.coral,
                shadowOffset: { width: 0, height: 4 },
                shadowOpacity: 0.25,
                shadowRadius: 8,
                elevation: 4,
                opacity: saving || uploading ? 0.6 : 1,
              }}
            >
              {saving || uploading ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Check size={20} color="#FFF" />
              )}
              <Text
                style={{
                  flexShrink: 1,
                  fontSize: 16,
                  fontWeight: "800",
                  color: "#FFF",
                }}
              >
                {uploading
                  ? t("healthUi.photoCheckCapture.uploading")
                  : saving
                    ? t("healthUi.photoCheckCapture.saving")
                    : t("healthUi.photoCheckCapture.savePhotoCheck")}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </KeyboardAvoidingAnimatedView>
    </Modal>
  );
}
