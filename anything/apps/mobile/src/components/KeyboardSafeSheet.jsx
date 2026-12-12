import React, { useCallback, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import KeyboardAwareScrollView from "./KeyboardAwareScrollView";
import useKeyboardMetrics from "@/hooks/useKeyboardMetrics";
import useDiscardGuard from "@/hooks/useDiscardGuard";
import { COLORS } from "@/constants/theme";
import {
  computeFooterBottomPadding,
  computeFrameKeyboardOverlap,
  computeSheetHeight,
  SHEET_DEFAULT_RATIO,
} from "@/utils/keyboardLayout";
import { SheetModal } from "@/components/SheetModal";

const NO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };

// useSafeAreaInsets throws when there is no SafeAreaProvider (isolated component tests, a Modal
// rendered outside the app shell). A sheet should still lay out, with zero insets.
function useInsetsOrZero() {
  try {
    return useSafeAreaInsets() || NO_INSETS;
  } catch {
    return NO_INSETS;
  }
}

const resolve = (slot, state) => (typeof slot === "function" ? slot(state) : slot);

/**
 * KeyboardSafeSheet — the ONE shared shell for a form that has text inputs and a header and/or a
 * pinned footer (Save / Next / Create). See docs/keyboard-convention.md.
 *
 * Why it exists (root cause of the recurring "keyboard hides the fields" bug): the old hand-rolled
 * sheets were `Modal transparent > KeyboardAvoidingView > View height:"90%"` with a fixed header,
 * a fixed footer padded by `insets.bottom + 20`, and a scroll view in the middle. With the keyboard
 * up the container shrank to (window - keyboard), the sheet took 90% of THAT, and the fixed chrome
 * (header, sub-header, footer hint, 54pt of home-indicator padding under the Save button) ate most
 * of what remained, leaving a sliver of scroll area. On top of that the focused input was only
 * scrolled "above the keyboard", so an input in the band between the scroll view and the keyboard
 * stayed hidden behind the footer.
 *
 * What this component does instead:
 * 1. Presentation: `variant="sheet"` is a tall bottom sheet that, while the keyboard is up, grows to
 *    ALL the space between the status bar and the keyboard (computeSheetHeight). `variant="screen"`
 *    is a full-window form. Both live in a transparent Modal that covers the whole window, so the
 *    keyboard coordinates are correct (no pageSheet offset).
 * 2. Chrome budget: `subheader` is hidden while the keyboard is up, and the footer's bottom padding
 *    drops to 12pt (the keyboard already covers the home indicator). Header and footer are slots
 *    that may be functions receiving `{ keyboardVisible, keyboardOverlap }` to compact further.
 * 3. The footer is a sibling OUTSIDE the scroll view, pinned directly above the keyboard (the
 *    container is padded by the real keyboard overlap, from useKeyboardMetrics).
 * 4. The body is a KeyboardAwareScrollView (focused input scrolled into the VISIBLE area, taps keep
 *    working, drag dismisses the keyboard). Tapping the dimmed backdrop dismisses the keyboard.
 *
 * `fit` (sheet only): for SHORT forms. The sheet is only as tall as its content, capped at the same
 * maximum height (maxHeight instead of height; the scroll body shrinks instead of filling). Tall,
 * scrolling forms must NOT use it: a flex:1 scroll body inside a maxHeight-only parent collapses
 * to 0 height (the Quick Check zero-height bug), which is why `fit` switches the body to
 * flexShrink and the default does not.
 *
 * `isDirty` (opt-in discard guard, F-17 / #951): when true (or a function returning true) Android Back
 * asks "Discard changes?" before calling onRequestClose; `busy` (a save in flight) ignores Back. Header /
 * footer function slots also receive `requestClose` so the host's X goes through the same guard. Without
 * `isDirty` Back behaves exactly as before.
 *
 * `onBackPress` (optional): Android Back only. Called first; return true when it closed an inner layer of
 * the form (a picker in `overlay`, a sub-step), and the sheet stays open. The header X never calls it.
 *
 * Props: visible, onRequestClose, onBackPress, variant ("sheet" | "screen"), header, subheader, footer, overlay, children,
 * scrollRef, contentContainerStyle, backgroundColor, ratio, animationType, fit, isDirty, busy, testID.
 */
export default function KeyboardSafeSheet({
  visible,
  onRequestClose,
  onBackPress,
  variant = "sheet",
  header,
  subheader,
  footer,
  overlay,
  children,
  scrollRef,
  contentContainerStyle,
  backgroundColor = COLORS.cream,
  ratio = SHEET_DEFAULT_RATIO,
  animationType = "slide",
  fit = false,
  isDirty,
  busy = false,
  testID,
}) {
  const insets = useInsetsOrZero();
  const { height: windowHeight } = useWindowDimensions();
  const { keyboardVisible, keyboardOverlap: iosOverlap, keyboardScreenY } = useKeyboardMetrics();
  // Android: the root's own frame decides how far the keyboard reaches into it. Edge-to-edge
  // (targetSdk 35+) does not resize the window, so without this the footer (Save) sat under the
  // keyboard on every form (QA night 2026-12-05 N-44); a phone that still resizes gives 0 here.
  const [rootFrame, setRootFrame] = useState(null);
  const onRootLayout = useCallback((event) => {
    const { y, height } = event?.nativeEvent?.layout || {};
    setRootFrame((prev) => (prev && prev.y === y && prev.height === height ? prev : { y, height }));
  }, []);
  const keyboardOverlap =
    Platform.OS === "android"
      ? computeFrameKeyboardOverlap(rootFrame, keyboardVisible ? keyboardScreenY : null)
      : iosOverlap;
  const guarded = useDiscardGuard({ isDirty, onClose: onRequestClose, busy });
  // No guard requested: hand the caller's handler through untouched (no behaviour change).
  const requestClose = isDirty === undefined && !busy ? onRequestClose : guarded;
  const state = { keyboardVisible, keyboardOverlap, requestClose };
  const handleBack = onBackPress
    ? () => {
        if (onBackPress()) return;
        requestClose?.();
      }
    : requestClose;
  const isScreen = variant === "screen";

  const footerNode = resolve(footer, state);
  const footerPaddingBottom = computeFooterBottomPadding({
    keyboardVisible,
    insetBottom: insets.bottom,
  });

  // iOS: explicit pixel height (definite, so the flex:1 scroll body never collapses to 0 — see the
  // quickcheck zero-height gotcha). Android with the keyboard reaching into the sheet: the same rule,
  // measured against the root's own height. Otherwise (no keyboard, or a window that resized for it)
  // a percentage of the container is right.
  const sheetHeight =
    Platform.OS === "ios"
      ? computeSheetHeight({
          windowHeight,
          keyboardOverlap,
          insetTop: insets.top,
          ratio,
        })
      : keyboardOverlap > 0 && rootFrame
        ? computeSheetHeight({
            windowHeight: rootFrame.height,
            keyboardOverlap,
            insetTop: insets.top,
            ratio,
          })
        : `${Math.round(ratio * 100)}%`;

  const body = (
    <>
      {resolve(header, state) != null ? (
        <View
          testID="keyboard-sheet-header"
          style={{ paddingTop: isScreen ? insets.top : 20 }}
        >
          {resolve(header, state)}
        </View>
      ) : null}
      {!keyboardVisible && subheader != null ? (
        <View testID="keyboard-sheet-subheader">{resolve(subheader, state)}</View>
      ) : null}
      <KeyboardAwareScrollView
        ref={scrollRef}
        style={fit && !isScreen ? { flexGrow: 0, flexShrink: 1 } : { flex: 1 }}
        contentContainerStyle={contentContainerStyle}
        showsVerticalScrollIndicator={false}
        testID="keyboard-sheet-scroll"
      >
        {children}
      </KeyboardAwareScrollView>
      {footerNode != null ? (
        <View
          testID="keyboard-sheet-footer"
          style={{ paddingBottom: footerPaddingBottom }}
        >
          {footerNode}
        </View>
      ) : null}
    </>
  );

  return (
    <SheetModal
      visible={visible}
      animationType={animationType}
      transparent
      onRequestClose={handleBack}
      testID={testID}
    >
      <View
        testID="keyboard-sheet-root"
        onLayout={onRootLayout}
        style={{
          flex: 1,
          justifyContent: "flex-end",
          // The sheet variant's dim is drawn (and faded) by SheetModal.
          backgroundColor: isScreen ? backgroundColor : "transparent",
          // Lift everything by the real keyboard overlap (0 with no keyboard, or on an Android
          // phone whose window already resized for it).
          paddingBottom: keyboardOverlap,
        }}
      >
        {!isScreen ? (
          // Tapping the dimmed area dismisses the keyboard; it never closes the sheet (an
          // accidental tap must not throw away a half-filled form).
          <Pressable
            testID="keyboard-sheet-backdrop"
            accessible={false}
            style={StyleSheet.absoluteFill}
            onPress={Keyboard.dismiss}
          />
        ) : null}
        <View
          testID="keyboard-sheet-surface"
          style={
            isScreen
              ? { flex: 1, backgroundColor }
              : {
                  backgroundColor,
                  borderTopLeftRadius: 24,
                  borderTopRightRadius: 24,
                  ...(fit ? { maxHeight: sheetHeight } : { height: sheetHeight }),
                  // With no footer the sheet itself clears the home indicator.
                  paddingBottom: footerNode == null ? footerPaddingBottom : 0,
                }
          }
        >
          {body}
          {/* Absolutely-positioned layers (pickers, popovers) that must cover the whole form. */}
          {overlay}
        </View>
      </View>
    </SheetModal>
  );
}
