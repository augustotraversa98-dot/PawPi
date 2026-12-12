import React, { useState, useMemo, useEffect } from "react";
import { View, Text, TouchableOpacity, ActivityIndicator } from "react-native";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { COLORS } from "@/constants/colors";
import { useProviderAvailability } from "@/hooks/useProviders";
import { ErrorState } from "@/components/ui/ErrorState";
import {
  monthRange,
  buildMonthMatrix,
  slotZonedParts,
} from "@/utils/providerSlots";
import { formatDisplayTime } from "@/utils/canonicalDateTime";
import { currentDateLocale } from "@/utils/localeDateTime";

// OSDE-style slot picker (PR-2): a month calendar where only days WITH availability (from today
// on, in the clinic's zone) are selectable, then discrete time-slot chips for the chosen day. Consumes PR-1's
// GET /availability ({ time_zone, availability:[{date, slots:[{start,end}]}] }) — slots are
// absolute-UTC instants formatted in the provider's time_zone. Selection is lifted to the
// parent via onSelect(slot, timeZone); the parent derives appointment_date/time + start_at.
// No free-form entry: a range with no availability shows an empty state, never a text field.

// Monday-first short weekday headers (reference week starts Mon 2024-01-01) and the month title,
// in the APP language (es-AR / en-GB), not the phone's: a Spanish app on an English phone showed
// "December 2026" / "M T W". Built per render so a language switch applies without a restart.
function weekdayLabels(locale) {
  return Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(locale, { weekday: "narrow" }).format(new Date(2024, 0, 1 + i)),
  );
}

function monthLabel(year, month, locale) {
  const label = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
  }).format(new Date(year, month, 1));
  // Spanish month names are lowercase ("diciembre de 2026"); a title starts with a capital.
  return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
}

// The phone's own calendar date ('YYYY-MM-DD'), used until the clinic's time_zone arrives.
function localDateStr(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function BookingSlotPicker({
  providerId,
  capability,
  serviceId,
  selected,
  onSelect,
  t,
}) {
  const locale = currentDateLocale();
  const now = new Date();
  const [visible, setVisible] = useState({
    year: now.getFullYear(),
    month: now.getMonth(),
  });
  const { from, to } = monthRange(visible.year, visible.month);
  // serviceId in the key so switching service refetches slots at that service's duration.
  const { data, isLoading, isError, refetch } = useProviderAvailability(providerId, {
    from,
    to,
    capability,
    serviceId,
  });
  const timeZone = data?.time_zone ?? null;

  // "Today" on the clinic's calendar (its time_zone; the phone's date until that is known).
  // Days before it are greyed out and a slot that already started is never offered. The server
  // already drops past slots; this keeps an older/cached response from offering them too.
  const nowIso = now.toISOString();
  const today = timeZone ? slotZonedParts(nowIso, timeZone).date : localDateStr(now);

  // date → slots[] for days that actually have at least one open slot still ahead.
  const byDay = useMemo(() => {
    const map = new Map();
    for (const d of data?.availability ?? []) {
      if (d.date < today) continue;
      const open = (d.slots ?? []).filter((s) => s.start > nowIso);
      if (open.length > 0) map.set(d.date, open);
    }
    return map;
  }, [data, today, nowIso]);

  const [day, setDay] = useState(null);
  // Progressive disclosure: NO day is auto-selected — the user taps a date to reveal its
  // slots. We only CLEAR a stale day (one that lost its slots after month nav / capability
  // switch); we never default to the first available day.
  useEffect(() => {
    if (day && !byDay.has(day)) setDay(null);
  }, [byDay]); // eslint-disable-line react-hooks/exhaustive-deps

  const weeks = buildMonthMatrix(visible.year, visible.month);
  // No browsing back before the current month: every day there is already gone.
  const atCurrentMonth =
    visible.year < now.getFullYear() ||
    (visible.year === now.getFullYear() && visible.month <= now.getMonth());
  const daySlots = day ? byDay.get(day) ?? [] : [];

  const goMonth = (delta) => {
    onSelect?.(null, timeZone); // a slot from the old month no longer applies
    setDay(null);
    setVisible((v) => {
      const m = v.month + delta;
      return {
        year: v.year + Math.floor(m / 12),
        month: ((m % 12) + 12) % 12,
      };
    });
  };

  const selectDay = (date) => {
    if (date === day) return;
    onSelect?.(null, timeZone); // switching day clears the chosen slot
    setDay(date);
  };

  return (
    <View>
      {/* Month navigation */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 12,
        }}
      >
        <TouchableOpacity
          testID="booking-month-prev"
          onPress={() => goMonth(-1)}
          disabled={atCurrentMonth}
          accessibilityRole="button"
          accessibilityLabel={t("booking.prevMonth")}
          accessibilityState={{ disabled: atCurrentMonth }}
          // 44pt target (was a 22pt icon + 8 padding = 38pt).
          style={{
            minWidth: 44,
            minHeight: 44,
            alignItems: "center",
            justifyContent: "center",
            opacity: atCurrentMonth ? 0.3 : 1,
          }}
        >
          <ChevronLeft size={22} color={COLORS.warmBrown} />
        </TouchableOpacity>
        <Text style={{ fontSize: 15, fontWeight: "800", color: COLORS.warmBrown }}>
          {monthLabel(visible.year, visible.month, locale)}
        </Text>
        <TouchableOpacity
          testID="booking-month-next"
          onPress={() => goMonth(1)}
          accessibilityRole="button"
          accessibilityLabel={t("booking.nextMonth")}
          // 44pt target (was a 22pt icon + 8 padding = 38pt).
          style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}
        >
          <ChevronRight size={22} color={COLORS.warmBrown} />
        </TouchableOpacity>
      </View>

      {/* Weekday header (Mon-first) */}
      <View style={{ flexDirection: "row", marginBottom: 4 }}>
        {weekdayLabels(locale).map((label, i) => (
          <Text
            key={i}
            style={{
              flex: 1,
              textAlign: "center",
              fontSize: 12,
              fontWeight: "700",
              color: COLORS.mutedBrown,
            }}
          >
            {label}
          </Text>
        ))}
      </View>

      {/* Day grid — a day is selectable only if it has ≥1 slot. */}
      {weeks.map((week, wi) => (
        <View key={wi} style={{ flexDirection: "row" }}>
          {week.map((date, di) => {
            if (!date) return <View key={di} style={{ flex: 1, height: 44 }} />;
            const available = byDay.has(date);
            const isSelectedDay = date === day;
            const dayNum = Number(date.slice(8, 10));
            return (
              <View key={di} style={{ flex: 1, alignItems: "center" }}>
                <TouchableOpacity
                  testID={`booking-day-${date}`}
                  disabled={!available}
                  onPress={() => selectDay(date)}
                  accessibilityRole="button"
                  accessibilityState={{
                    disabled: !available,
                    selected: isSelectedDay,
                  }}
                  // The 3pt margin around the 38pt circle is tappable too: a 44pt target per day.
                  hitSlop={3}
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 19,
                    margin: 3,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: isSelectedDay
                      ? COLORS.coral
                      : available
                        ? COLORS.sand
                        : "transparent",
                    borderWidth: available && !isSelectedDay ? 1 : 0,
                    borderColor: COLORS.peach,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: available ? "700" : "400",
                      color: isSelectedDay
                        ? "#FFF"
                        : available
                          ? COLORS.warmBrown
                          : COLORS.mutedBrown,
                      opacity: available ? 1 : 0.4,
                    }}
                  >
                    {dayNum}
                  </Text>
                </TouchableOpacity>
              </View>
            );
          })}
        </View>
      ))}

      {/* Slots for the open day, or an honest empty state (no free-form fallback). */}
      <View style={{ marginTop: 14 }}>
        {isLoading ? (
          <ActivityIndicator color={COLORS.coral} />
        ) : isError && !data ? (
          // A failed availability read is NOT "no free slots" — that would send the owner away (R4-4-05).
          <ErrorState testID="booking-slots-error" onRetry={() => refetch?.()} />
        ) : byDay.size === 0 ? (
          <Text
            testID="booking-no-slots"
            style={{ color: COLORS.mutedBrown, fontSize: 14, textAlign: "center" }}
          >
            {t("booking.noSlots")}
          </Text>
        ) : !day ? (
          // Progressive disclosure: no slots until a date is chosen (keeps the form compact).
          <Text
            testID="booking-pick-date"
            style={{ color: COLORS.mutedBrown, fontSize: 14, textAlign: "center" }}
          >
            {t("booking.pickDateForSlots")}
          </Text>
        ) : (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 9 }}>
            {daySlots.map((slot) => {
              const isSel = selected?.start === slot.start;
              const label = timeZone
                ? formatDisplayTime(slotZonedParts(slot.start, timeZone).time)
                : "";
              return (
                <TouchableOpacity
                  key={slot.start}
                  testID={`booking-slot-${slot.start}`}
                  onPress={() => onSelect?.(slot, timeZone)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSel }}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    borderRadius: 12,
                    borderWidth: 1.5,
                    borderColor: isSel ? COLORS.coral : COLORS.peach,
                    backgroundColor: isSel ? COLORS.coral : COLORS.sand,
                  }}
                >
                  <Text
                    style={{
                      fontWeight: "700",
                      fontSize: 13,
                      color: isSel ? "#FFF" : COLORS.mutedBrown,
                    }}
                  >
                    {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </View>
    </View>
  );
}
