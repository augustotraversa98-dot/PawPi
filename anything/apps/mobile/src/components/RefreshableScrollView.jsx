import React, { forwardRef } from "react";
import { RefreshControl } from "react-native";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { COLORS } from "@/constants/colors";
import { useRefresh } from "@/hooks/useRefresh";

/**
 * A KeyboardAwareScrollView (a ScrollView that keeps the focused TextInput above
 * the keyboard) pre-wired with pull-to-refresh. Swap a plain `<ScrollView>` for
 * `<RefreshableScrollView refetch={fn}>` to opt a screen in — all other
 * ScrollView props are forwarded unchanged.
 *
 * @param {Function|Array<Function>} refetch refetch fn(s) the pull re-triggers
 * @param {string} [tintColor] spinner color (defaults to the app coral)
 */
export const RefreshableScrollView = forwardRef(function RefreshableScrollView(
  { refetch, tintColor = COLORS.coral, children, ...scrollViewProps },
  ref,
) {
  const { refreshing, onRefresh } = useRefresh(refetch);
  return (
    <KeyboardAwareScrollView
      ref={ref}
      {...scrollViewProps}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={tintColor}
          colors={[tintColor]}
        />
      }
    >
      {children}
    </KeyboardAwareScrollView>
  );
});
