import React from "react";
import { Modal, Pressable } from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react-native";
import { COLORS, SPACING } from "@/constants/theme";

// Full-screen "open bigger" viewer for a single photo (chat attachments, etc.). Tap
// anywhere, or the close button, to dismiss. No zoom/pan — the ask is to see the
// photo bigger, not a gallery.
export function ImageLightbox({ uri, onClose }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  return (
    <Modal
      visible={!!uri}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <Pressable
        onPress={onClose}
        accessible={false}
        style={{
          flex: 1,
          backgroundColor: "rgba(0,0,0,0.92)",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {uri ? (
          <Image
            source={{ uri }}
            style={{ width: "100%", height: "100%" }}
            contentFit="contain"
          />
        ) : null}
        <Pressable
          onPress={onClose}
          hitSlop={16}
          accessibilityLabel={t("common.close")}
          accessibilityRole="button"
          style={{
            position: "absolute",
            top: insets.top + SPACING.md,
            right: SPACING.lg,
            padding: SPACING.sm,
          }}
        >
          <X size={28} color={COLORS.cream} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}
