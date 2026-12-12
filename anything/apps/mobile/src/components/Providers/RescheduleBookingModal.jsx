import React, { useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/colors";
import KeyboardSafeFormModal from "@/components/KeyboardSafeFormModal";
import DateField from "@/components/DateField";
import TimeField from "@/components/TimeField";
import BookingSlotPicker from "@/components/Providers/BookingSlotPicker";
import { useRescheduleBooking } from "@/hooks/useProviders";
import { isSlotCapability, slotZonedParts } from "@/utils/providerSlots";
import { isPastDateTime } from "@/utils/bookingDates";
import { addBookingToCalendar, addTelehealthToCalendar } from "@/utils/calendarIntegration";
import { friendlyErrorMessage } from "@/utils/appAlert";

/**
 * The owner moves their own business booking to another time, when the business lets clients reschedule that
 * service. Same calendar as booking: open slots of the same service only (the server checks again). The booking
 * keeps its id, so the old time is freed and the new one booked for the business, the owner's activity and the
 * reminders at once; the phone-calendar event (when the owner added one) moves with it.
 */
export default function RescheduleBookingModal({ visible, onClose, booking, petName, onDone }) {
  const { t } = useTranslation();
  const reschedule = useRescheduleBooking();
  const slotBased = isSlotCapability(booking?.capability);
  const [slot, setSlot] = useState(null);
  const [slotTimeZone, setSlotTimeZone] = useState(null);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");

  useEffect(() => {
    if (!visible) {
      setSlot(null);
      setSlotTimeZone(null);
      setDate("");
      setTime("");
    }
  }, [visible]);

  const providerName = booking?.provider_name || t("dataAccess.provider");

  const save = () => {
    if (!booking || reschedule.isPending) return;
    let when;
    let parts;
    if (slotBased) {
      if (!slot || !slotTimeZone) {
        Alert.alert(t("booking.pickSlotTitle"), t("booking.pickSlotBody"));
        return;
      }
      if (new Date(slot.start).getTime() <= Date.now()) {
        Alert.alert(t("booking.pastTimeTitle"), t("booking.pastTimeBody"));
        return;
      }
      when = { start_at: slot.start };
      parts = { ...slotZonedParts(slot.start, slotTimeZone), start_at: slot.start, end_at: slot.end };
    } else {
      if (!date || !time) {
        Alert.alert(t("bookingSummary.reschedulePickTitle"), t("bookingSummary.reschedulePickBody"));
        return;
      }
      if (isPastDateTime(date, time)) {
        Alert.alert(t("booking.pastTimeTitle"), t("booking.pastTimeBody"));
        return;
      }
      when = { appointment_date: date, appointment_time: time };
      parts = { date, time };
    }
    reschedule.mutate(
      { bookingId: booking.id, ...when },
      {
        onSuccess: async (result) => {
          // Move the phone-calendar event too, when the owner had added one (best-effort).
          if (booking.calendar_event_id) {
            const moved = result?.booking ?? {};
            const item = {
              title: booking.service_name,
              appointment_date: parts.date,
              appointment_time: parts.time,
              start_at: moved.start_at ?? parts.start_at,
              end_at: moved.end_at ?? parts.end_at,
              provider_name: booking.provider_name,
            };
            try {
              if (booking.capability === "telehealth") {
                await addTelehealthToCalendar(item, petName, booking.calendar_event_id);
              } else {
                await addBookingToCalendar(item, petName, booking.calendar_event_id);
              }
            } catch {
              /* the phone calendar is optional */
            }
          }
          onDone?.();
          onClose();
          Alert.alert(
            t("bookingSummary.rescheduleDoneTitle"),
            t("bookingSummary.rescheduleDoneBody", { provider: providerName }),
          );
        },
        onError: (e) => {
          const code = e?.code ?? e?.message;
          if (code === "slot_in_past") {
            Alert.alert(t("booking.pastTimeTitle"), t("booking.pastTimeBody"));
          } else if (code === "selected_slot_unavailable") {
            Alert.alert(t("bookingSummary.rescheduleTakenTitle"), t("bookingSummary.rescheduleTakenBody"));
          } else {
            Alert.alert(t("bookingSummary.rescheduleErrorTitle"), friendlyErrorMessage(e, "common.pleaseTryAgain"));
          }
        },
      },
    );
  };

  const ready = slotBased ? !!slot : !!(date && time);

  return (
    <KeyboardSafeFormModal
      visible={visible}
      onClose={onClose}
      title={t("bookingSummary.rescheduleTitle")}
      subtitle={t("bookingSummary.rescheduleSubtitle", { provider: providerName })}
      ctaLabel={reschedule.isPending ? t("bookingSummary.rescheduling") : t("bookingSummary.rescheduleCta")}
      ctaColor={COLORS.coral}
      onCtaPress={save}
      ctaDisabled={!ready}
      busy={reschedule.isPending}
      backgroundColor={COLORS.cream}
    >
      {slotBased ? (
        <View style={{ marginBottom: 16 }} testID="reschedule-slot-picker">
          <BookingSlotPicker
            providerId={booking?.provider_id}
            capability={booking?.capability}
            serviceId={booking?.service_id ?? undefined}
            selected={slot}
            onSelect={(s, tz) => {
              setSlot(s);
              setSlotTimeZone(tz);
            }}
            t={t}
          />
        </View>
      ) : (
        <>
          <Text style={{ color: COLORS.warmBrown, fontWeight: "700", marginBottom: 8 }}>
            {t("booking.sectionDate")}
          </Text>
          <View style={{ marginBottom: 16 }}>
            <DateField value={date} onChange={setDate} minimumDate={new Date()} testID="reschedule-date" />
          </View>
          <Text style={{ color: COLORS.warmBrown, fontWeight: "700", marginBottom: 8 }}>
            {t("booking.sectionTime")}
          </Text>
          <View style={{ marginBottom: 16 }}>
            <TimeField value={time} onChange={setTime} testID="reschedule-time" />
          </View>
        </>
      )}
    </KeyboardSafeFormModal>
  );
}
