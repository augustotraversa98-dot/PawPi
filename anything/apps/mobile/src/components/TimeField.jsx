import React, { useContext, useRef, useState } from "react";
import { View, Text, Pressable, Platform } from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { Clock } from "lucide-react-native";
import {
  formatDisplayTime,
  initialPickerTime,
  timePickerBounds,
  toCanonicalTime,
} from "../utils/canonicalDateTime";
import { timePickerLocale } from "../utils/localeDateTime";
import { COLORS, MATERIALS, RADIUS, SPACING, TYPE } from "@/constants/theme";
import { useTranslation } from "react-i18next";
import { ScrollRevealContext } from "./scrollRevealContext";

// 2.77: sourced from the design tokens (was a local hex map) — same hues, softer
// radius + the shared input look.
const C = {
  card: MATERIALS.surface,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
  peach: MATERIALS.hairline,
};

/**
 * TimeField — app-wide time input.
 *
 * Closed state looks like the existing form fields (pass `fieldStyle` to
 * match the host form). Tapping it opens the native WHEEL/SPINNER
 * (iOS display="spinner", Android spinner dialog) — never typed text.
 * Opens on the current value if set, otherwise on now.
 *
 * `value` accepts canonical "HH:MM" plus legacy "HH:MM:SS". Displays per
 * 24-hour HH:MM, e.g. "20:00".
 * `onChange` ALWAYS receives canonical "HH:MM" (24h).
 *
 * Android: the native dialog ignores `locale` (it follows the phone's language) and, without
 * `is24Hour`, the phone's 12/24h setting, so a field that shows "20:00" opened an AM/PM wheel.
 * It gets is24Hour plus OK / Cancel in the app language and brand coral.
 */
export default function TimeField({
  value,
  onChange,
  placeholder,
  fieldStyle,
  textStyle,
  testID,
}) {
  const { t } = useTranslation();
  // iOS draws the calendar / wheel INLINE under the field; near the bottom of a form it opened
  // off-screen. Once it has a size, the enclosing KeyboardAwareScrollView scrolls it into view.
  const scrollReveal = useContext(ScrollRevealContext);
  const pickerWrapRef = useRef(null);
  const revealPicker = () => {
    if (Platform.OS !== "ios" || !scrollReveal) return;
    setTimeout(() => scrollReveal.reveal(pickerWrapRef.current), 60);
  };
  const [open, setOpen] = useState(false);
  const display = formatDisplayTime(value);
  const pickerValue = initialPickerTime(value);

  const handleOpenToggle = () => {
    const next = !open;
    setOpen(next);
    // iOS spinner has no confirm step — it only fires onChange when a wheel
    // moves. Commit the opening value for an empty field so what the wheels
    // show is what the field holds.
    if (next && Platform.OS === "ios" && !display) {
      onChange(toCanonicalTime(initialPickerTime(value)));
    }
  };

  const handleChange = (event, selected) => {
    if (Platform.OS === "android") {
      // Android spinner is a dialog with OK/Cancel; it closes itself.
      setOpen(false);
      if (event?.type === "dismissed" || !selected) return;
      const canonical = toCanonicalTime(selected);
      if (canonical) onChange(canonical);
      return;
    }
    // iOS spinner stays open (tap the field again to collapse); every wheel
    // settle commits the canonical value.
    const canonical = selected ? toCanonicalTime(selected) : "";
    if (canonical) onChange(canonical);
  };

  return (
    <View>
      <Pressable
        testID={testID}
        onPress={handleOpenToggle}
        accessibilityRole="button"
        accessibilityLabel={display || placeholder || t("leftoverUi.selectTime")}
        accessibilityState={{ expanded: !!open }}
        style={[
          {
            backgroundColor: C.card,
            borderRadius: RADIUS.control,
            padding: SPACING.md,
            borderWidth: 1,
            borderColor: C.peach,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          },
          fieldStyle,
        ]}
      >
        <Text
          style={[
            TYPE.body,
            {
              // Long Spanish dates / large font scale wrap instead of pushing the icon off the field.
              flexShrink: 1,
              marginRight: SPACING.sm,
              color: display ? C.warmBrown : C.mutedBrown,
            },
            textStyle,
          ]}
        >
          {display || placeholder || t("leftoverUi.selectTime")}
        </Text>
        <Clock size={16} color={C.mutedBrown} />
      </Pressable>
      {open && (
        <View ref={pickerWrapRef} collapsable={false} onLayout={revealPicker}>
        <DateTimePicker
          testID={testID ? `${testID}-picker` : undefined}
          value={pickerValue}
          // iOS reuses native picker views: without explicit bounds a recycled wheel kept a stale
          // (or 0 ms = 1970) min/max from the previous field. The whole day of the value is always valid.
          {...(Platform.OS === "ios" ? timePickerBounds(pickerValue) : null)}
          mode="time"
          // The app's language with a 24-hour clock, not the phone's setting (iOS).
          locale={timePickerLocale()}
          display="spinner"
          onChange={handleChange}
          themeVariant="light"
          is24Hour
          positiveButton={{ label: t("leftoverUi.pickerConfirm"), textColor: COLORS.coral }}
          negativeButton={{ label: t("common.cancel"), textColor: COLORS.coral }}
        />
        {Platform.OS === "ios" ? (
          // The iOS wheel has no confirm step and stayed open until the field was tapped again
          // (users did not find that). Every wheel move is already committed; Done just closes it.
          <Pressable
            testID={testID ? `${testID}-done` : undefined}
            onPress={() => setOpen(false)}
            accessibilityRole="button"
            accessibilityLabel={t("common.done")}
            hitSlop={SPACING.xs}
            style={{
              alignSelf: "flex-end",
              minHeight: 44,
              minWidth: 44,
              paddingHorizontal: SPACING.lg,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <Text style={[TYPE.body, { color: COLORS.coral, fontWeight: "700" }]}>{t("common.done")}</Text>
          </Pressable>
        ) : null}
        </View>
      )}
    </View>
  );
}
