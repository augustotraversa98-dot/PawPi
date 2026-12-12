import React, { useCallback, useMemo, useRef } from "react";
import { View, Text, ActivityIndicator, Alert } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  CalendarClock,
  Check,
  X,
  Globe,
  PawPrint,
  User,
  Footprints,
} from "lucide-react-native";
import { COLORS, TYPE, SPACING, RADIUS } from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import BusinessHeader from "@/components/Business/BusinessHeader";
import { useActiveProvider } from "@/hooks/useActiveProvider";
import { useProviderBookings, useBookingAction } from "@/hooks/useProviders";
import { bookingActions } from "@/utils/bookingActions";
import { bookingTone } from "@/components/Providers/BookingStatusChip";
import {
  toCanonicalDate,
  formatDisplayDate,
  formatDisplayTime,
} from "@/utils/canonicalDateTime";
import { friendlyErrorMessage } from "@/utils/appAlert";

// Business mode v2 → Bookings tab. An agenda of UPCOMING reservations for the active provider,
// chronological. Reuses the SAME provider-bookings read the web BookingsInbox uses
// (useProviderBookings → GET /api/providers/[id]/bookings). Read-mostly: a still-requested booking
// gets Confirm / Decline (the clean reuse of the existing status update, useBookingAction); every
// other action (reschedule, assign, records) stays on the web dashboard ("Manage on web").
//
// This agenda IS the calendar for MVP — a full month-grid calendar is intentionally deferred.

// Small status chip mirroring the web StatusBadge palette so the two surfaces read alike.
const STATUS_STYLE = {
  requested: { bg: "#FFF1E2", fg: COLORS.terracotta },
  confirmed: { bg: "#E5F4EC", fg: "#1F7A4D" },
  completed: { bg: "#EAF0F6", fg: "#33587A" },
  declined: { bg: "#FBE6E4", fg: "#B23B30" },
  cancelled: { bg: "#EFEAE6", fg: COLORS.mutedBrown },
};

// A request that carries an online payment shows where the payment is (awaiting / paid / not paid · slot released /
// declined) instead of a bare "Pending", so the business knows whether the slot is really taken.
function StatusChip({ status, paymentState, t }) {
  const payTone = status === "requested" && paymentState ? bookingTone(status, paymentState) : null;
  const style = payTone ?? STATUS_STYLE[status] ?? STATUS_STYLE.requested;
  const label = payTone ? t(payTone.key) : t(`business.bookings.status.${status}`);
  return (
    <View
      style={{
        backgroundColor: style.bg,
        borderRadius: RADIUS.chip,
        paddingHorizontal: SPACING.sm,
        paddingVertical: 3,
        alignSelf: "flex-start",
      }}
    >
      <Text
        accessibilityRole="text"
        style={[TYPE.caption, { color: style.fg, fontWeight: "700", letterSpacing: 0 }]}
      >
        {label}
      </Text>
    </View>
  );
}

function BookingCard({ booking, t, onConfirm, onDecline, onStartWalk, acting, highlighted = false }) {
  const acts = bookingActions(booking);
  const isWalk = booking.capability === "walker";
  const when = [
    formatDisplayDate(booking.appointment_date),
    booking.appointment_time ? formatDisplayTime(booking.appointment_time) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View
      testID={`business-booking-${booking.id}`}
      style={{
        backgroundColor: COLORS.card,
        borderRadius: RADIUS.card,
        borderWidth: highlighted ? 2 : 1,
        borderColor: highlighted ? COLORS.coral : COLORS.peach,
        padding: SPACING.lg,
        marginBottom: SPACING.md,
      }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        {/* Shrinks / wraps so a long Spanish date never pushes the status chip off the card. */}
        <Text
          numberOfLines={2}
          style={[TYPE.footnote, { color: COLORS.mutedBrown, fontWeight: "700", flexShrink: 1, marginRight: SPACING.sm }]}
        >
          {when}
        </Text>
        <StatusChip status={booking.booking_status} paymentState={booking.payment_state} t={t} />
      </View>
      {booking.payment_state === "in_person" &&
      (booking.booking_status === "requested" || booking.booking_status === "confirmed") ? (
        <Text
          testID={`business-booking-${booking.id}-in-person`}
          style={[TYPE.caption, { color: COLORS.mutedBrown, fontWeight: "700", marginTop: 4 }]}
        >
          {t("bookingStatus.payment.in_person")}
        </Text>
      ) : null}

      <Text style={[TYPE.headline, { color: COLORS.warmBrown, marginTop: 6 }]} numberOfLines={1}>
        {booking.service_name || booking.title || t("business.bookings.noService")}
      </Text>

      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.lg, marginTop: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <PawPrint size={14} color={COLORS.mutedBrown} />
          <Text style={[TYPE.subhead, { color: COLORS.warmBrown }]} numberOfLines={1}>
            {booking.pet_name || t("business.bookings.noPet")}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 }}>
          <User size={14} color={COLORS.mutedBrown} />
          <Text style={[TYPE.subhead, { color: COLORS.mutedBrown }]} numberOfLines={1}>
            {/* The API sends owner_name = NULLIF(BTRIM(full_name), ''): null for a blank name → the neutral word (R4-1-05). */}
            {booking.owner_name || t("business.messages.customer")}
          </Text>
        </View>
      </View>

      {/* Confirm / Decline — only for a still-requested booking (clean reuse of the status update). */}
      {acts.canConfirm || acts.canDecline ? (
        <View style={{ flexDirection: "row", gap: SPACING.md, marginTop: SPACING.md }}>
          {acts.canConfirm ? (
            <PressableScale
              onPress={() => onConfirm(booking)}
              disabled={acting}
              accessibilityRole="button"
              testID={`business-booking-confirm-${booking.id}`}
              style={{
                flex: 1,
                backgroundColor: COLORS.coral,
                borderRadius: RADIUS.chip,
                paddingVertical: SPACING.sm,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                opacity: acting ? 0.6 : 1,
              }}
            >
              <Check size={16} color="#FFF" />
              <Text style={[TYPE.callout, { color: "#FFF", fontWeight: "700" }]}>
                {t("business.bookings.confirm")}
              </Text>
            </PressableScale>
          ) : null}
          {acts.canDecline ? (
            <PressableScale
              onPress={() => onDecline(booking)}
              disabled={acting}
              accessibilityRole="button"
              testID={`business-booking-decline-${booking.id}`}
              style={{
                flex: 1,
                backgroundColor: COLORS.sand,
                borderRadius: RADIUS.chip,
                paddingVertical: SPACING.sm,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                opacity: acting ? 0.6 : 1,
              }}
            >
              <X size={16} color={COLORS.mutedBrown} />
              <Text style={[TYPE.callout, { color: COLORS.warmBrown, fontWeight: "700" }]}>
                {t("business.bookings.decline")}
              </Text>
            </PressableScale>
          ) : null}
        </View>
      ) : null}

      {/* Walker bookings get a "Start walk" door to the walker workspace (check-in + live GPS
          record happen there). Minimal affordance — no new booking logic on this screen. */}
      {isWalk ? (
        <PressableScale
          onPress={onStartWalk}
          accessibilityRole="button"
          testID={`business-booking-start-walk-${booking.id}`}
          style={{
            marginTop: SPACING.md,
            borderRadius: RADIUS.chip,
            borderWidth: 1.5,
            borderColor: COLORS.coral,
            paddingVertical: SPACING.sm,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
          }}
        >
          <Footprints size={16} color={COLORS.coral} />
          <Text style={[TYPE.callout, { color: COLORS.coral, fontWeight: "700" }]}>
            {t("business.bookings.startWalk")}
          </Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

export default function BusinessBookings() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const { activeProvider } = useActiveProvider();
  const providerId = activeProvider?.id;

  const {
    data: bookingsData,
    isLoading,
    isError,
    refetch,
  } = useProviderBookings(providerId);
  const bookings = bookingsData ?? [];
  // Opened from a notification about one booking (?bookingId=): that booking sits first, outlined, even when it has
  // left the agenda (a cancellation, or a past date), so the tap always lands on the thing it was about.
  const params = useLocalSearchParams();
  const focusBookingId = (Array.isArray(params.bookingId) ? params.bookingId[0] : params.bookingId) || null;
  const focusedBooking = focusBookingId
    ? bookings.find((b) => String(b.id) === String(focusBookingId)) ?? null
    : null;
  const bookingAction = useBookingAction(providerId);

  // Upcoming + active only (requested/confirmed, date >= today), chronological. Declined/
  // cancelled/completed are hidden from the agenda (the booking-status-clarity convention);
  // deep history stays on the web dashboard.
  const upcoming = useMemo(() => {
    const today = toCanonicalDate(new Date());
    return bookings
      .filter(
        (b) =>
          (b.booking_status === "requested" || b.booking_status === "confirmed") &&
          typeof b.appointment_date === "string" &&
          // A DATE arrives as "YYYY-MM-DDT00:00:00.000Z": compare the day part only.
          b.appointment_date.slice(0, 10) >= today,
      )
      .sort((a, b) => {
        const ka = `${a.appointment_date.slice(0, 10)}T${a.appointment_time || "00:00"}`;
        const kb = `${b.appointment_date.slice(0, 10)}T${b.appointment_time || "00:00"}`;
        return ka < kb ? -1 : ka > kb ? 1 : Number(a.id) - Number(b.id);
      });
  }, [bookings]);
  const agenda = focusedBooking ? upcoming.filter((b) => String(b.id) !== String(focusedBooking.id)) : upcoming;

  const acting = bookingAction.isPending;

  // `isPending` only disables the buttons on the NEXT render, so a quick double tap on Confirm sent
  // two PATCHes and the second (a 409) showed "Couldn't update" over a booking that had succeeded.
  const inFlight = useRef(false);
  const runAction = useCallback(
    (appointmentId, action) => {
      if (inFlight.current) return;
      inFlight.current = true;
      bookingAction.mutate(
        { appointmentId, action },
        {
          onError: (err) =>
            Alert.alert(t("business.bookings.actionError"), friendlyErrorMessage(err)),
          onSettled: () => {
            inFlight.current = false;
          },
        },
      );
    },
    [bookingAction, t],
  );

  const onConfirm = useCallback(
    (booking) => runAction(booking.id, "confirm"),
    [runAction],
  );

  const onDecline = useCallback(
    (booking) => {
      Alert.alert(
        t("business.bookings.declineTitle"),
        t("business.bookings.declineBody"),
        [
          { text: t("business.bookings.cancel"), style: "cancel" },
          {
            text: t("business.bookings.decline"),
            style: "destructive",
            onPress: () => runAction(booking.id, "decline"),
          },
        ],
      );
    },
    [runAction, t],
  );

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <BusinessHeader
        businessName={activeProvider?.name || t("business.home.fallbackName")}
        logoUri={activeProvider?.logo_url}
        title={t("business.bookings.title")}
        subtitle={t("business.bookings.subtitle")}
      />

      {isLoading ? (
        <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
          <ActivityIndicator color={COLORS.coral} />
        </View>
      ) : isError && bookingsData === undefined ? (
        // Only when there is nothing to show. The list is polled (20 s): one failed poll on a flaky connection used to
        // swap the bookings already on screen for this error. Cached rows stay; the next poll brings them up to date.
        <View style={{ alignItems: "center", paddingVertical: SPACING.huge }}>
          <Text style={[TYPE.callout, { color: COLORS.mutedBrown, marginBottom: SPACING.md }]}>
            {t("business.bookings.loadError")}
          </Text>
          <PressableScale
            onPress={() => refetch()}
            accessibilityRole="button"
            testID="business-bookings-retry"
            style={{
              backgroundColor: COLORS.coral,
              borderRadius: RADIUS.chip,
              paddingHorizontal: SPACING.xl,
              paddingVertical: SPACING.sm,
            }}
          >
            <Text style={[TYPE.callout, { color: "#FFF", fontWeight: "700" }]}>
              {t("business.bookings.retry")}
            </Text>
          </PressableScale>
        </View>
      ) : (
        <RefreshableScrollView
          refetch={refetch}
          contentContainerStyle={{ padding: SPACING.xl, paddingBottom: insets.bottom + 90 }}
        >
          {focusedBooking ? (
            <BookingCard
              key={`focus-${focusedBooking.id}`}
              booking={focusedBooking}
              t={t}
              acting={acting}
              highlighted
              onConfirm={onConfirm}
              onDecline={onDecline}
              onStartWalk={() => router.push("/walker-walks")}
            />
          ) : null}
          {agenda.length === 0 && !focusedBooking ? (
            <View style={{ alignItems: "center", paddingVertical: SPACING.huge }}>
              <CalendarClock size={40} color={COLORS.mutedBrown} />
              <Text style={[TYPE.headline, { color: COLORS.warmBrown, marginTop: SPACING.md }]}>
                {t("business.bookings.emptyTitle")}
              </Text>
              <Text
                style={[
                  TYPE.callout,
                  { color: COLORS.mutedBrown, marginTop: SPACING.sm, textAlign: "center" },
                ]}
              >
                {t("business.bookings.emptyBody")}
              </Text>
            </View>
          ) : (
            agenda.map((booking) => (
              <BookingCard
                key={booking.id}
                booking={booking}
                t={t}
                acting={acting}
                onConfirm={onConfirm}
                onDecline={onDecline}
                onStartWalk={() => router.push("/walker-walks")}
              />
            ))
          )}

          {/* Manage-on-web note: reschedule/assign/history + everything else lives on the extranet. */}
          <View
            style={{
              marginTop: SPACING.lg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: SPACING.sm,
            }}
          >
            <Globe size={16} color={COLORS.sageDark} />
            <Text style={[TYPE.footnote, { flexShrink: 1, color: COLORS.mutedBrown }]}>
              {t("business.bookings.manageOnWeb")}
            </Text>
          </View>
        </RefreshableScrollView>
      )}
    </View>
  );
}
