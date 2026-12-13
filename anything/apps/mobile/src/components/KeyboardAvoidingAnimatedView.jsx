
import React, { useRef, useEffect } from 'react';
import { Platform, Keyboard, KeyboardAvoidingView } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

// How far the keyboard (top edge `keyboardY`) reaches into a view whose frame is `layout`. Never
// negative, 0 for a missing measurement.
export function computeAvoidHeight(layout, keyboardY) {
  const y = layout?.y;
  const h = layout?.height;
  if (![y, h, keyboardY].every(Number.isFinite)) return 0;
  return Math.max(y + h - keyboardY, 0);
}

const KeyboardAvoidingAnimatedView = (props, ref) => {
  const {
    children,
    behavior: requestedBehavior = 'padding',
    keyboardVerticalOffset = 0,
    style,
    contentContainerStyle,
    enabled = true,
    onLayout,
    ...leftoverProps
  } = props;

  // 'height' renders as 'padding' (QA night 2026-12-05, Android): the old 'height' branch set
  // `height: initialHeightRef.current - keyboard` inside a Reanimated worklet, which captured the
  // ref's first value (0) and dropped `flex`, so the view collapsed to zero height. Android was the
  // default user of 'height': the dog-profile edit screen rendered blank, and the Services
  // Category / Area pickers opened an invisible modal that swallowed every tap until Back.
  // Padding is the path the forum reply box and provider chat already use on both platforms.
  const behavior = requestedBehavior === 'height' ? 'padding' : requestedBehavior;

  const animatedViewRef = useRef(null); // ref to animated view in this polyfill
  const bottomRef = useRef(0); // current bottom offset value of animated view
  const bottomHeight = useSharedValue(0); // whats going to be added to the bottom when keyboard appears
  // Keyboard top (screenY) while it is up, null while it is down. The view's own frame can change
  // AFTER the keyboard came up: on Android the bottom tab bar hides for the keyboard, so a tab
  // screen grows by the tab bar's height and the padding measured on keyboardDidShow is short by
  // exactly that much (QA 2026-12-12 R2-05: Editar perfil "Guardar cambios" under the keyboard).
  // handleLayout re-measures against the new frame.
  const keyboardYRef = useRef(null);

  useEffect(() => {
    if (!enabled) return;

    const onKeyboardShow = (event) => {
      const { duration, endCoordinates } = event;
      const animatedView = animatedViewRef.current;

      if (!animatedView) return;

      // calculate how much the view needs to move up
      const keyboardY = endCoordinates.screenY - keyboardVerticalOffset;
      keyboardYRef.current = keyboardY;
      const height = computeAvoidHeight(animatedView, keyboardY);

      bottomHeight.value = withTiming(height, {
        duration: duration > 10 ? duration : 300,
      });
      bottomRef.current = height;
    };

    const onKeyboardHide = () => {
      keyboardYRef.current = null;
      bottomHeight.value = withTiming(0, { duration: 300 });
      bottomRef.current = 0;
    };

    // Keep this instance's own subscriptions and .remove() them individually
    // on cleanup. Keyboard.addListener shares one app-wide listener registry
    // per event name (it is not scoped to this component), so
    // Keyboard.removeAllListeners(eventName) here would also tear down any
    // other mounted listener for the same event (e.g. KeyboardAwareScrollView's)
    // without it knowing — when that other component then also calls its own
    // .remove(), native is told to remove more listeners than were added,
    // crashing with "Attempted to remove more RCTKeyboardObserver listeners
    // than added" (reliable on a full-stack teardown like Reset App Data /
    // logout, where several keyboard-aware components unmount together).
    // Android never emits keyboardWill* (iOS-only): listening only to those left every
    // composer here (forum-thread reply box, profile edit, services search) under the
    // keyboard on Android, where edge-to-edge means the window is not resized for it either
    // (QA 2026-12-04, A-01). Android emits keyboardDid*; same pairing as useKeyboardMetrics.
    const isIOS = Platform.OS === 'ios';
    const showSubscription = Keyboard.addListener(
      isIOS ? 'keyboardWillShow' : 'keyboardDidShow',
      onKeyboardShow,
    );
    const hideSubscription = Keyboard.addListener(
      isIOS ? 'keyboardWillHide' : 'keyboardDidHide',
      onKeyboardHide,
    );

    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, [keyboardVerticalOffset, enabled, bottomHeight]);

  const animatedStyle = useAnimatedStyle(() => {
    if (behavior === 'padding') {
      return {
        paddingBottom: bottomHeight.value,
      };
    }
    return {};
  });

  const positionAnimatedStyle = useAnimatedStyle(() => ({
    bottom: bottomHeight.value,
  }));

  const handleLayout = (event) => {
    const layout = event.nativeEvent.layout;
    animatedViewRef.current = layout;
    // Keyboard up and the frame moved (tab bar hid, header resized): follow it. Padding sits inside
    // this view, so changing it never changes this frame (no layout loop).
    if (enabled && keyboardYRef.current != null) {
      const height = computeAvoidHeight(layout, keyboardYRef.current);
      if (height !== bottomRef.current) {
        bottomRef.current = height;
        bottomHeight.value = withTiming(height, { duration: 120 });
      }
    }

    if (onLayout) {
      onLayout(event);
    }
  };

  const renderContent = () => {
    if (behavior === 'position') {
      return (
        <Animated.View
          style={[
            contentContainerStyle,
            positionAnimatedStyle,
          ]}
        >
          {children}
        </Animated.View>
      );
    }
    // render children if padding or height
    return children;
  };

  // for web, default to unused keyboard avoiding view
  if (Platform.OS === 'web') {
    return (
      <KeyboardAvoidingView
        behavior={behavior}
        style={style}
        contentContainerStyle={contentContainerStyle}
        {...leftoverProps}
      >
        {children}
      </KeyboardAvoidingView>
    );
  }

  return (
    <Animated.View
      ref={ref}
      style={[style, animatedStyle]}
      onLayout={handleLayout}
      {...leftoverProps}
    >
      {renderContent()}
    </Animated.View>
  );
};

KeyboardAvoidingAnimatedView.displayName = 'KeyboardAvoidingAnimatedView';

export default KeyboardAvoidingAnimatedView;
