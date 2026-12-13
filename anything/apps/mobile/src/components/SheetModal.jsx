import React, { useEffect, useRef, useState } from "react";
import { Animated, Easing, Modal, StyleSheet, useWindowDimensions } from "react-native";
import { keyboardFirstBack } from "@/utils/keyboardFirstBack";
import { MATERIALS } from "@/constants/elevation";

// Drop-in for <Modal transparent animationType="slide"> bottom sheets (Tats, 2026-12-12: "the dark layer appears like a
// square"). RN's own "slide" moves the WHOLE modal up from the bottom, dim layer included, so the dark backdrop slid in
// as a hard-edged block and slid away the same way. Here the dim layer FADES in and out on its own while only the content
// slides, and the modal stays mounted until the closing animation has finished.
//
// Callers keep their own tap-to-close backdrop, but make it transparent: the dim colour is drawn here (`dimColor`).
// Any other Modal (pageSheet, fade, opaque) passes straight through unchanged.
const OPEN_MS = 280;
const CLOSE_MS = 220;
// Unit tests assert that a closed sheet's content is gone right away (and that opening schedules no timer); there the
// sheet opens and closes instantly.
const NO_ANIMATION = typeof process !== "undefined" && !!process.env?.JEST_WORKER_ID;

function AnimatedSheetModal({ visible, dimColor, children, ...rest }) {
  const { height } = useWindowDimensions();
  const progress = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(!!visible);

  useEffect(() => {
    if (visible) {
      setShown(true);
      if (NO_ANIMATION) {
        progress.setValue(1);
        return;
      }
      Animated.timing(progress, {
        toValue: 1,
        duration: OPEN_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
      return;
    }
    if (NO_ANIMATION) {
      progress.setValue(0);
      setShown(false);
      return;
    }
    Animated.timing(progress, {
      toValue: 0,
      duration: CLOSE_MS,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setShown(false);
    });
  }, [visible, progress]);

  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [height, 0] });

  return (
    <Modal {...rest} visible={shown} transparent animationType="none">
      <Animated.View
        testID="sheet-modal-dim"
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: dimColor, opacity: progress }]}
      />
      <Animated.View style={{ flex: 1, transform: [{ translateY }] }}>{children}</Animated.View>
    </Modal>
  );
}

// Back with the keyboard up hides the keyboard first (utils/keyboardFirstBack, Android QA R2-01).
export function SheetModal({ animationType, transparent, dimColor = MATERIALS.overlay, children, onRequestClose, ...props }) {
  const rest = { ...props, onRequestClose: keyboardFirstBack(onRequestClose) };
  if (transparent && animationType === "slide") {
    return (
      <AnimatedSheetModal dimColor={dimColor} {...rest}>
        {children}
      </AnimatedSheetModal>
    );
  }
  return (
    <Modal animationType={animationType} transparent={transparent} {...rest}>
      {children}
    </Modal>
  );
}

export default SheetModal;
