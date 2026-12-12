import React from "react";
import { View, Text } from "react-native";
import { X } from "lucide-react-native";
import KeyboardSafeSheet from "./KeyboardSafeSheet";
import { PressableScale } from "./ui";
import {
  COLORS,
  MATERIALS,
  RADIUS,
  SPACING,
  TYPE,
  ELEVATION,
} from "@/constants/theme";
import { useTranslation } from "react-i18next";
import useDiscardGuard from "@/hooks/useDiscardGuard";
import { keyboardFirstBack } from "@/utils/keyboardFirstBack";

// Restyled to the 2.77 design tokens (was a local hex map). Same palette family,
// now centralized + lighter chrome.
const C = {
  cream: MATERIALS.surfaceAlt,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
  peach: MATERIALS.hairline,
  sand: COLORS.sand,
};

/**
 * KeyboardSafeFormModal
 *
 * A reusable modal wrapper that handles:
 * - Keyboard avoidance (iOS/Android) via the shared KeyboardSafeSheet
 * - Scrollable form content
 * - Fixed bottom CTA button
 * - Header with title/subtitle/close button
 * - Proper padding to prevent keyboard overlap
 *
 * Usage:
 * <KeyboardSafeFormModal
 *   visible={visible}
 *   onClose={onClose}
 *   title="Create Routine"
 *   subtitle="Set up your dog's schedule"
 *   icon="🐕"
 *   ctaLabel="Save Routine"
 *   ctaColor={COLORS.coral}
 *   onCtaPress={handleSave}
 *   ctaDisabled={false}
 * >
 *   <YourFormFields />
 * </KeyboardSafeFormModal>
 *
 * Opt-in discard guard: pass `isDirty` (boolean, or a function read at close time) and Android Back
 * or the X ask "Discard changes?" before `onClose` while the form holds unsaved input. `busy` (a save
 * in flight) ignores Back / X and disables the CTA, so it cannot be double-submitted.
 */
export default function KeyboardSafeFormModal({
  visible,
  onClose,
  title,
  subtitle,
  icon,
  ctaLabel,
  ctaColor = COLORS.coral, // brand coral (was an off-palette green #6B8E6F)
  onCtaPress,
  ctaDisabled = false,
  children,
  backgroundColor = C.cream,
  headerPaddingTop = 16,
  scrollRef,
  isDirty,
  busy = false,
}) {
  const { t } = useTranslation();
  const guardedClose = useDiscardGuard({ isDirty, onClose, busy });
  const requestClose = isDirty === undefined && !busy ? onClose : guardedClose;
  const ctaOff = ctaDisabled || busy;
  // Presentation + keyboard handling live in the shared KeyboardSafeSheet (full-screen variant):
  // the footer is pinned directly above the keyboard, its home-indicator padding collapses while
  // the keyboard is up, and the focused input is scrolled into the visible area.
  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={keyboardFirstBack(requestClose)}
      variant="screen"
      scrollRef={scrollRef}
      backgroundColor={backgroundColor}
      contentContainerStyle={{ padding: 20, paddingBottom: 24 }}
      header={
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            padding: 20,
            paddingTop: headerPaddingTop,
            borderBottomWidth: 1,
            borderBottomColor: C.peach,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={[TYPE.title2, { color: C.warmBrown, marginBottom: 4 }]}>
              {icon ? `${icon} ` : ""}
              {title}
            </Text>
            {subtitle && (
              <Text style={[TYPE.callout, { color: C.mutedBrown }]}>
                {subtitle}
              </Text>
            )}
          </View>
          <PressableScale
            testID="keyboard-form-close"
            onPress={requestClose}
            accessibilityRole="button"
            accessibilityLabel={t("feedUi.keyboardSafeFormModal.close")}
            // 36pt circle + 4pt each side = a 44pt touch target.
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            style={{
              width: 36,
              height: 36,
              borderRadius: RADIUS.chip,
              backgroundColor: C.sand,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <X size={20} color={C.warmBrown} />
          </PressableScale>
        </View>
      }
      footer={
        <View
          style={{
            padding: 20,
            paddingBottom: 0,
            borderTopWidth: 1,
            borderTopColor: C.peach,
            backgroundColor,
          }}
        >
          <PressableScale
            testID="keyboard-form-cta"
            onPress={onCtaPress}
            disabled={ctaOff}
            accessibilityRole="button"
            accessibilityState={{ disabled: ctaOff, busy }}
            style={{
              backgroundColor: ctaColor,
              borderRadius: RADIUS.control,
              paddingVertical: SPACING.lg,
              alignItems: "center",
              opacity: ctaOff ? 0.6 : 1,
              shadowColor: ctaColor,
              ...(ctaOff ? ELEVATION.none : ELEVATION.sm),
            }}
          >
            <Text style={[TYPE.headline, { color: "#FFF" }]}>{ctaLabel ?? t("common.save")}</Text>
          </PressableScale>
        </View>
      }
    >
      {children}
    </KeyboardSafeSheet>
  );
}
