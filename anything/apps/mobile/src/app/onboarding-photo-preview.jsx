import React, { useState, useRef } from "react";
import { View, Text, Alert, Platform, ScrollView } from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { emitOnboardingPhoto, backToWizard } from "@/utils/onboardingPhotoBus";
import { RefreshCw, Image as ImageIcon } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ImagePicker from "expo-image-picker";
import * as ExpoCamera from "expo-camera";
import { COLORS, TYPE, RADIUS, SPACING, ELEVATION } from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import { useLeaveOnboardingIfHasPets } from "@/utils/onboardingGuard";
import { alertPermissionRefused } from "@/utils/permissionAlert";

// On web, expo-image-picker returns a transient blob: URL (URL.createObjectURL)
// that is revoked on page reload and can't be turned into an upload file. Convert
// it to a self-contained base64 data URL so it survives AsyncStorage + reloads,
// renders in previews, and can be uploaded. Native file:// uris persist fine and
// are returned unchanged.
async function toPersistentPhotoUri(uri) {
  if (Platform.OS !== "web" || !uri || uri.startsWith("data:")) {
    return uri;
  }
  const blob = await fetch(uri).then((r) => r.blob());
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read photo"));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(blob);
  });
}

export default function OnboardingPhotoPreviewScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  useLeaveOnboardingIfHasPets("onboarding-photo-preview");
  const { t } = useTranslation();
  const params = useLocalSearchParams();
  const [photoUri, setPhotoUri] = useState(params.photoUri);
  const isPickingImage = useRef(false);

  const handleUsePhoto = async (shouldCreatePost) => {
    try {
      console.log("[PhotoPreview] Saving photo, createPost:", shouldCreatePost);

      // Save photo URI to be used in main onboarding. On web, persist a data URL
      // (the picker's blob: URL would be dead by the time onboarding reads it).
      const persistentUri = await toPersistentPhotoUri(photoUri);
      await AsyncStorage.setItem("onboarding_pet_photo", persistentUri);

      // Set flag for whether to create first daily moment post
      if (shouldCreatePost) {
        await AsyncStorage.setItem("create_first_moment", "true");
      } else {
        await AsyncStorage.removeItem("create_first_moment");
      }

      console.log("[PhotoPreview] Navigating to onboarding");
      emitOnboardingPhoto(persistentUri);
      backToWizard(router, 2);
    } catch (error) {
      console.error("[PhotoPreview] Error saving photo:", error);
      Alert.alert(
        t("onboarding.previewSaveErrorTitle"),
        t("onboarding.previewSaveErrorBody"),
      );
    }
  };

  const handleRetake = async () => {
    // Prevent multiple simultaneous picker calls
    if (isPickingImage.current) {
      console.log("[PhotoPreview] Camera picker already open, ignoring");
      return;
    }

    try {
      console.log("[PhotoPreview] Retaking photo");

      // Check camera permission
      const { status: currentStatus } =
        await ExpoCamera.Camera.getCameraPermissionsAsync();
      let permissionStatus = currentStatus;

      // Request permission if not granted (shouldn't happen since we already had it)
      if (permissionStatus !== "granted") {
        const asked = await ExpoCamera.Camera.requestCameraPermissionsAsync();
        permissionStatus = asked.status;

        if (asked.status !== "granted") {
          // Refused for good ("Don't ask again"): offer the app's Settings instead of a dead end.
          alertPermissionRefused(asked, {
            title: t("onboarding.previewCameraPermTitle"),
            body: t("onboarding.previewCameraPermBody"),
            cancelLabel: t("common.cancel"),
            settingsLabel: t("common.openSettings"),
          });
          return;
        }
      }

      isPickingImage.current = true;

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      isPickingImage.current = false;

      if (!result.canceled && result.assets && result.assets.length > 0) {
        console.log("[PhotoPreview] New photo captured");
        setPhotoUri(result.assets[0].uri);
      } else {
        console.log("[PhotoPreview] Camera cancelled");
      }
    } catch (error) {
      isPickingImage.current = false;
      console.error("[PhotoPreview] Camera error:", error);
      Alert.alert(
        t("onboarding.photoCameraErrorTitle"),
        t("onboarding.photoCameraErrorBody"),
      );
    }
  };

  const handleChooseAnother = async () => {
    // Prevent multiple simultaneous picker calls
    if (isPickingImage.current) {
      console.log("[PhotoPreview] Gallery picker already open, ignoring");
      return;
    }

    try {
      console.log("[PhotoPreview] Choosing another photo");

      // Check gallery permission
      const { status: currentStatus } =
        await ImagePicker.getMediaLibraryPermissionsAsync();
      let permissionStatus = currentStatus;

      // Request permission if not granted (shouldn't happen since we already had it)
      if (permissionStatus !== "granted" && permissionStatus !== "limited") {
        const asked = await ImagePicker.requestMediaLibraryPermissionsAsync();
        permissionStatus = asked.status;

        if (asked.status !== "granted" && asked.status !== "limited") {
          alertPermissionRefused(asked, {
            title: t("onboarding.previewLibraryPermTitle"),
            body: t("onboarding.previewLibraryPermBody"),
            cancelLabel: t("common.cancel"),
            settingsLabel: t("common.openSettings"),
          });
          return;
        }
      }

      isPickingImage.current = true;

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      isPickingImage.current = false;

      if (!result.canceled && result.assets && result.assets.length > 0) {
        console.log("[PhotoPreview] New photo selected");
        setPhotoUri(result.assets[0].uri);
      } else {
        console.log("[PhotoPreview] Gallery cancelled");
      }
    } catch (error) {
      isPickingImage.current = false;
      console.error("[PhotoPreview] Gallery error:", error);
      Alert.alert(
        t("onboarding.photoGalleryErrorTitle"),
        t("onboarding.photoGalleryErrorBody"),
      );
    }
  };

  // "Skip photo" means no photo: also forget one saved on an earlier pass, and the first-moment flag.
  const handleSkip = async () => {
    await AsyncStorage.multiRemove(["onboarding_pet_photo", "create_first_moment"]).catch(() => {});
    emitOnboardingPhoto(null);
    backToWizard(router, 2);
  };

  return (
    // Scrolls when it does not fit (280dp photo + 4 buttons on a small phone / large font).
    <ScrollView
      testID="onboarding-photo-preview-scroll"
      style={{ flex: 1, backgroundColor: COLORS.cream }}
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: insets.top + SPACING.xl,
        paddingBottom: insets.bottom + SPACING.huge,
        paddingHorizontal: SPACING.xxl,
      }}
    >
      {/* Photo Preview */}
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
        {/* Title */}
        <Text
          style={[
            TYPE.title,
            {
              fontSize: 28,
              color: COLORS.warmBrown,
              textAlign: "center",
              marginBottom: SPACING.sm,
              letterSpacing: -0.5,
            },
          ]}
        >
          {t("onboarding.previewTitle")}
        </Text>

        <Text
          style={[
            TYPE.body,
            {
              color: COLORS.mutedBrown,
              textAlign: "center",
              marginBottom: SPACING.huge,
            },
          ]}
        >
          {t("onboarding.previewSubtitle")}
        </Text>

        {/* Photo */}
        <View
          style={{
            width: 280,
            height: 280,
            borderRadius: 140,
            overflow: "hidden",
            borderWidth: 4,
            borderColor: COLORS.coral,
            shadowColor: COLORS.coral,
            shadowOffset: { width: 0, height: 8 },
            shadowOpacity: 0.3,
            shadowRadius: 16,
            elevation: 8,
            marginBottom: 50,
          }}
        >
          <Image
            source={{ uri: photoUri }}
            style={{ width: "100%", height: "100%" }}
            contentFit="cover"
          />
        </View>
      </View>

      {/* Action Buttons */}
      <View style={{ gap: SPACING.md }}>
        {/* Post as daily + use as profile photo - Primary */}
        <PressableScale
          onPress={() => handleUsePhoto(true)}
          accessibilityRole="button"
          style={{
            backgroundColor: COLORS.coral,
            borderRadius: RADIUS.control,
            paddingVertical: SPACING.lg,
            alignItems: "center",
            shadowColor: COLORS.coral,
            ...ELEVATION.sm,
          }}
        >
          <Text
            style={[
              TYPE.headline,
              {
                fontSize: 17,
                color: "#FFF",
                marginBottom: SPACING.xs,
              },
            ]}
          >
            {t("onboarding.previewPostDaily")}
          </Text>
          <Text
            style={[
              TYPE.subhead,
              {
                color: "#FFF",
                opacity: 0.9,
              },
            ]}
          >
            {t("onboarding.previewPostDailyHint")}
          </Text>
        </PressableScale>

        {/* Only use as profile photo - Secondary */}
        <PressableScale
          onPress={() => handleUsePhoto(false)}
          accessibilityRole="button"
          style={{
            backgroundColor: COLORS.sand,
            borderRadius: RADIUS.control,
            paddingVertical: SPACING.lg,
            alignItems: "center",
            borderWidth: 2,
            borderColor: COLORS.peach,
          }}
        >
          <Text
            style={[
              TYPE.headline,
              {
                fontSize: 17,
                color: COLORS.coral,
              },
            ]}
          >
            {t("onboarding.previewProfileOnly")}
          </Text>
          <Text
            style={[
              TYPE.subhead,
              {
                color: COLORS.mutedBrown,
              },
            ]}
          >
            {t("onboarding.previewProfileOnlyHint")}
          </Text>
        </PressableScale>

        {/* Secondary Actions Row */}
        <View style={{ flexDirection: "row", gap: SPACING.md, marginTop: SPACING.sm }}>
          {/* Retake */}
          <PressableScale
            onPress={handleRetake}
            disabled={isPickingImage.current}
            accessibilityRole="button"
            style={{
              flex: 1,
              backgroundColor: COLORS.sand,
              borderRadius: RADIUS.control,
              paddingVertical: SPACING.lg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: SPACING.sm,
              borderWidth: 2,
              borderColor: COLORS.peach,
              opacity: isPickingImage.current ? 0.5 : 1,
            }}
          >
            <RefreshCw size={20} color={COLORS.mutedBrown} />
            <Text
              style={[
                TYPE.body,
                {
                  fontWeight: "700",
                  color: COLORS.mutedBrown,
                },
              ]}
            >
              {t("onboarding.previewRetake")}
            </Text>
          </PressableScale>

          {/* Choose Another */}
          <PressableScale
            onPress={handleChooseAnother}
            disabled={isPickingImage.current}
            accessibilityRole="button"
            style={{
              flex: 1,
              backgroundColor: COLORS.sand,
              borderRadius: RADIUS.control,
              paddingVertical: SPACING.lg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: SPACING.sm,
              borderWidth: 2,
              borderColor: COLORS.peach,
              opacity: isPickingImage.current ? 0.5 : 1,
            }}
          >
            <ImageIcon size={20} color={COLORS.mutedBrown} />
            <Text
              style={[
                TYPE.body,
                {
                  fontWeight: "700",
                  color: COLORS.mutedBrown,
                },
              ]}
            >
              {t("onboarding.previewChoose")}
            </Text>
          </PressableScale>
        </View>

        {/* Skip Photo */}
        <PressableScale
          accessibilityRole="button"
          onPress={handleSkip}
          style={{
            paddingVertical: SPACING.md,
            alignItems: "center",
          }}
        >
          <Text
            style={[
              TYPE.body,
              {
                fontWeight: "700",
                color: COLORS.mutedBrown,
                textDecorationLine: "underline",
              },
            ]}
          >
            {t("onboarding.previewSkipPhoto")}
          </Text>
        </PressableScale>
      </View>

      {/* Footer Helper Text */}
      <Text
        style={[
          TYPE.subhead,
          {
            color: COLORS.mutedBrown,
            textAlign: "center",
            marginTop: SPACING.xxl,
            opacity: 0.8,
          },
        ]}
      >
        {t("onboarding.photoChangeLater")}
      </Text>
    </ScrollView>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
