import React, { useContext, useMemo, useRef, useState } from "react";
import { View, Text, Pressable, Platform } from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { Calendar } from "lucide-react-native";
import {
  formatDisplayDate,
  initialPickerDate,
  normalizePickerBound,
  pickedDateToCanonical,
  resolvePickerBounds,
} from "../utils/canonicalDateTime";
import { currentDateLocale } from "../utils/localeDateTime";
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
  coral: COLORS.coral,
};

/**
 * DateField — app-wide date input.
 *
 * Closed state looks like the existing form fields (pass `fieldStyle` to
 * match the host form). Tapping it opens an inline native CALENDAR
 * (iOS display="inline", Android display="calendar") — never typed text.
 * iOS: a day tap commits and closes; rolling the month / year wheels commits but keeps it open
 * (a day tap or Done closes it). Android: the calendar dialog's OK / Cancel close it.
 * Opens on the current value if set, otherwise on today.
 *
 * `value` accepts canonical "YYYY-MM-DD" plus legacy stored values
 * ("MM/DD/YYYY", ISO datetimes). Displays localized ("21 April 2025" / "21 de
 * abril de 2025"). `onChange` ALWAYS receives canonical "YYYY-MM-DD".
 *
 * Hardened (night run 2026-11-23): null / undefined / "" / 0 / Invalid Date / an
 * epoch (1969-1970) value all read as EMPTY (placeholder, picker opens on today);
 * the picker is only ever handed a valid Date; a dismissed, empty, invalid or
 * epoch-timestamp pick is ignored and keeps the previous value; min/max are
 * normalised (valid + stable per day) before they reach the native picker.
 *
 * Language: the closed field always shows the value in the APP language (formatDisplayDate reads
 * i18n). iOS gets `locale`. Android's native calendar dialog ignores `locale` and draws month / day
 * names in the PHONE's language (platform limitation, device finding F-18); we can only set its
 * buttons, so OK / Cancel are passed in the app language and brand coral.
 */
// iOS inline calendar: rolling the month / year wheels keeps the day of the month (clamped to the new
// month's length: 31 March -> 30 April) and changes the month or year. A day tap stays inside the month on
// screen. Only a wheel roll keeps the calendar open.
export function isWheelRoll(previous, selected) {
  if (!(previous instanceof Date) || !(selected instanceof Date)) return false;
  if (Number.isNaN(previous.getTime()) || Number.isNaN(selected.getTime())) return false;
  const sameMonth =
    previous.getFullYear() === selected.getFullYear() && previous.getMonth() === selected.getMonth();
  if (sameMonth) return false;
  if (selected.getDate() === previous.getDate()) return true;
  const lastDayOfSelectedMonth = new Date(selected.getFullYear(), selected.getMonth() + 1, 0).getDate();
  return selected.getDate() === lastDayOfSelectedMonth && previous.getDate() > lastDayOfSelectedMonth;
}

export default function DateField({
  value,
  onChange,
  placeholder,
  fieldStyle,
  textStyle,
  minimumDate,
  maximumDate,
  accentColor = C.coral,
  testID,
  // Optional controlled open state. When `open`/`onToggle` are provided the
  // host owns visibility (used to keep sibling pickers mutually exclusive);
  // otherwise the field manages its own inline calendar.
  open,
  onToggle,
  // Greyed out and not tappable (e.g. "End date" on a one-time medication: a single dose has no end).
  disabled = false,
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
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : internalOpen;
  const setOpen = (next) => {
    if (isControlled) onToggle?.(next);
    else setInternalOpen(next);
  };
  const display = formatDisplayDate(value);

  // ALWAYS real bounds (night run 2026-12-02): the iOS native picker reads a missing min/max as 0 ms
  // (1 Jan 1970 UTC = 31 Dec 1969 in Buenos Aires) once its recycled view has held a bound before, and
  // clamped "Next due" / vet-appointment calendars to 1969. Caller bounds win; otherwise
  // 2000-01-01 .. today + 30 years (see resolvePickerBounds). Kept stable per day via the ms values
  // (a bare `new Date()` prop would change every render).
  const callerMinMs = normalizePickerBound(minimumDate, "start")?.getTime();
  const callerMaxMs = normalizePickerBound(maximumDate, "end")?.getTime();
  const todayKey = new Date().toDateString();
  const bounds = useMemo(
    () =>
      resolvePickerBounds({
        minimumDate: callerMinMs === undefined ? undefined : new Date(callerMinMs),
        maximumDate: callerMaxMs === undefined ? undefined : new Date(callerMaxMs),
        value,
      }),
    [callerMinMs, callerMaxMs, value, todayKey],
  );
  const minDate = bounds.minimumDate;
  const maxDate = bounds.maximumDate;
  const pickerValue = useMemo(
    () =>
      initialPickerDate(value, new Date(), {
        minimumDate: minDate,
        maximumDate: maxDate,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [value, minDate, maxDate, isOpen],
  );

  const handleChange = (event, selected) => {
    // null → dismissed / no date / Invalid Date / epoch timestamp: keep the old value.
    const canonical = pickedDateToCanonical(event, selected);
    if (Platform.OS !== "ios") {
      // Android's calendar is a dialog: it closes itself, and "dismissed" means the user cancelled.
      setOpen(false);
      if (canonical) onChange(canonical);
      return;
    }
    // iOS inline calendar: rolling the month / year wheels ALSO fires onChange (Tats, 2026-12-11: the
    // calendar closed as soon as the month wheel landed, so month and year each needed a reopen). Every
    // change is committed; a wheel roll keeps the calendar open, a day tap (or Done) closes it.
    if (canonical) onChange(canonical);
    if (!canonical || !isWheelRoll(pickerValue, selected)) setOpen(false);
  };

  return (
    <View>
      <Pressable
        testID={testID}
        onPress={() => setOpen(!isOpen)}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={display || placeholder || t("leftoverUi.selectDate")}
        accessibilityState={{ expanded: !!isOpen && !disabled, disabled }}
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
          disabled ? { opacity: 0.45 } : null,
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
          {display || placeholder || t("leftoverUi.selectDate")}
        </Text>
        <Calendar size={16} color={C.mutedBrown} />
      </Pressable>
      {isOpen && !disabled && (
        <View ref={pickerWrapRef} collapsable={false} onLayout={revealPicker}>
        <DateTimePicker
          testID={testID ? `${testID}-picker` : undefined}
          value={pickerValue}
          mode="date"
          // Month and day names in the app's language, not the phone's (iOS).
          locale={currentDateLocale()}
          display={Platform.OS === "ios" ? "inline" : "calendar"}
          onChange={handleChange}
          minimumDate={minDate}
          maximumDate={maxDate}
          accentColor={accentColor}
          themeVariant="light"
          // Android dialog buttons in the app language (its month names follow the phone; see above).
          positiveButton={{ label: t("leftoverUi.pickerConfirm"), textColor: accentColor }}
          negativeButton={{ label: t("common.cancel"), textColor: accentColor }}
        />
        {Platform.OS === "ios" ? (
          // Rolling the month / year wheels keeps the calendar open; Done closes it without a day tap.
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
            <Text style={[TYPE.body, { color: accentColor, fontWeight: "700" }]}>{t("common.done")}</Text>
          </Pressable>
        ) : null}
        </View>
      )}
    </View>
  );
}
