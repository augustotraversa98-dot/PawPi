import React, { useRef, useState } from "react";
import { View, Text, ActivityIndicator, Alert, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  Star,
  ChevronRight,
  Store,
  MapPin,
  Navigation,
  MessageSquare,
  ShieldCheck,
  Check,
} from "lucide-react-native";
import { COLORS } from "@/constants/colors";
import { TYPE, RADIUS, SPACING, MATERIALS, BLUR } from "@/constants/theme";
import { Card, PressableScale, GlassSurface, RetryButton } from "@/components/ui";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import { useBookingDetail, useStartThread, useCancelBooking } from "@/hooks/useProviders";
import RescheduleBookingModal from "@/components/Providers/RescheduleBookingModal";
import { useCareAccessGrants, useUpdateGrant } from "@/hooks/useCareAccessGrants";
import { useSharingLive } from "@/hooks/useSharingLive";
import { usePetProfile } from "@/hooks/usePetProfile";
import ShareWithVetSheet from "@/components/Health/VetShare/ShareWithVetSheet";
import GrantAccess from "@/components/Health/VetShare/GrantAccess";
import { isGrantActive, isGrantEnded, providerGrants } from "@/utils/vetShare";
import WriteReviewModal from "@/components/Providers/WriteReviewModal";
import BookingStatusChip, {
  BOOKING_STATUSES,
} from "@/components/Providers/BookingStatusChip";
import { formatDisplayDate, formatDisplayTime } from "@/utils/canonicalDateTime";
import { deriveOpenNow } from "@/utils/providerHours";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { formatMoney as money } from "@/utils/money";
import { goBackOr } from "@/utils/navigationBack";
import { openUrlOrAlert } from "@/utils/openExternalUrl";

// BOOKING DETAIL (My Activity → a booking, upcoming OR past). Shows WHAT service, WHAT was done
// (notes), status, when, provider, pet, the LOCATION (with directions + message provider), and
// WHAT WAS PAID — or a clean "Not recorded" state, never a fabricated number (real charges are
// parked; a sandbox order never settles). UPCOMING bookings add owner-initiated sharing of the
// medical record (the shared sheet: chosen parts and length; revoke here). COMPLETED bookings add "Leave a review" (reusing
// the existing WriteReviewModal; the backend re-checks the completed + one-per-booking gate).
// Links out to existing screens; rebuilds no management UI. No Book CTA.

export default function BookingSummaryScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const { id } = useLocalSearchParams();

  const { data: booking, isLoading, isError, refetch } = useBookingDetail(id);
  const [showReview, setShowReview] = useState(false);

  const providerId = booking?.provider_id ?? null;
  const petId = booking?.pet_id ?? null;
  const location = booking?.location ?? null;

  // Mirror VetAppointmentDetailModal's review gate exactly: a completed booking with a
  // provider. The backend re-checks; this only decides whether to OFFER the action.
  const canReview = booking?.status === "completed" && providerId != null;
  // Upcoming = not completed. Only upcoming bookings offer to share the medical record.
  const canShare = booking != null && booking.status !== "completed" && providerId != null && petId != null;

  // Current sharing state for THIS provider + pet (real data; empty until loaded).
  const { data: grants } = useCareAccessGrants(petId);
  useSharingLive();
  const providerAccess = providerGrants(grants, providerId);
  const activeGrant = providerAccess.find((g) => isGrantActive(g));
  const pendingGrant = providerAccess.find((g) => g.status === "pending");
  const endedGrant = activeGrant ? null : providerAccess.find((g) => isGrantEnded(g));
  const [showShare, setShowShare] = useState(false);
  const { data: pets } = usePetProfile();
  const isSharedPet = !!pets?.find((p) => String(p.id) === String(petId))?.is_shared;
  const updateGrant = useUpdateGrant(petId);
  const { mutate: startThread, isPending: startingThread } = useStartThread();

  const statusKey = [booking?.booking_status, booking?.status].find((s) =>
    BOOKING_STATUSES.includes(s),
  );

  // One sentence on where a paid booking stands (null for free / pay-in-person bookings and settled ones).
  const holdDate = booking?.hold_expires_at ? new Date(booking.hold_expires_at) : null;
  const holdUntil =
    holdDate && !Number.isNaN(holdDate.getTime())
      ? formatDisplayTime(
          `${String(holdDate.getHours()).padStart(2, "0")}:${String(holdDate.getMinutes()).padStart(2, "0")}`,
        )
      : null;
  // Pay-at-the-visit bookings say plainly they are not paid online (and are never released) while still upcoming.
  const inPersonNote =
    booking?.payment_state === "in_person" &&
    (booking?.booking_status === "requested" || booking?.booking_status === "confirmed")
      ? t("bookingSummary.payment.in_person", { provider: booking.provider_name || t("dataAccess.provider") })
      : null;
  // After a cancellation: a booking paid online waits for the business to refund it, then reads refunded.
  const refundNote =
    booking?.refund_pending === true
      ? t("bookingSummary.payment.refund_pending", { provider: booking.provider_name || t("dataAccess.provider") })
      : booking?.payment_state === "refunded"
        ? t("bookingSummary.payment.refunded")
        : null;
  const paymentNote =
    refundNote ??
    inPersonNote ??
    (booking?.booking_status !== "requested"
      ? null
      : booking?.payment_state === "awaiting"
        ? t("bookingSummary.payment.awaiting", { time: holdUntil ?? "" })
        : booking?.payment_state === "paid"
          ? t("bookingSummary.payment.paid", { provider: booking.provider_name || t("dataAccess.provider") })
          : booking?.payment_state === "expired"
            ? t("bookingSummary.payment.expired")
            : booking?.payment_state === "failed"
              ? t("bookingSummary.payment.failed")
              : null);

  const paidLabel = booking
    ? money(booking.paid?.amount_cents, booking.paid?.currency)
    : null;

  const when = booking
    ? [formatDisplayDate(booking.appointment_date), formatDisplayTime(booking.appointment_time)]
        .filter(Boolean)
        .join(" · ")
    : "";

  // Open-now from the location's free-form hours (true/false/null — unknown shows nothing).
  const openNow = location?.hours_json ? deriveOpenNow(location.hours_json) : null;

  const openDirections = () => {
    const query =
      location?.lat != null && location?.lng != null
        ? `${location.lat},${location.lng}`
        : location?.address;
    if (!query) return;
    // iPhone → Apple Maps (it ships on every iPhone); everywhere else → Google Maps.
    openUrlOrAlert(
      Platform.OS === "ios"
        ? `https://maps.apple.com/?q=${encodeURIComponent(query)}`
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
    );
  };

  const messageProvider = () => {
    if (startingThread || providerId == null) return;
    startThread(
      { providerId },
      {
        onSuccess: (res) => {
          const thread = res?.thread;
          if (!thread?.id) {
            Alert.alert(t("adoption.listing.chatErrorTitle"), friendlyErrorMessage(null));
            return;
          }
          router.push({
            pathname: "/provider-chat",
            params: {
              threadId: String(thread.id),
              providerName: booking.provider_name || t("dataAccess.provider"),
              ownerUserId: String(thread.owner_user_id),
            },
          });
        },
        // A failed start used to just stop the spinner: the button looked dead.
        onError: (e) => Alert.alert(t("adoption.listing.chatErrorTitle"), friendlyErrorMessage(e)),
      },
    );
  };

  // What the owner may change is the business's call, per service (0201): the server answers can_cancel /
  // can_reschedule. An older server without them keeps the earlier rule (upcoming and not paid online).
  const cancelBooking = useCancelBooking();
  const cancelling = useRef(false);
  const [showReschedule, setShowReschedule] = useState(false);
  const upcoming =
    booking != null && (booking.booking_status === "requested" || booking.booking_status === "confirmed");
  const canCancel =
    booking != null &&
    (typeof booking.can_cancel === "boolean"
      ? booking.can_cancel
      : upcoming &&
        booking.payment_state !== "paid" &&
        booking.payment_state !== "expired" &&
        booking.payment_state !== "failed");
  const canReschedule = booking?.can_reschedule === true;
  // Upcoming, but the business keeps changes to itself: say so, so the owner knows to message them.
  const changesLocked =
    upcoming &&
    !canCancel &&
    !canReschedule &&
    typeof booking?.can_cancel === "boolean" &&
    booking.payment_state !== "expired" &&
    booking.payment_state !== "failed";
  const confirmCancel = () => {
    if (!canCancel || cancelBooking.isPending) return;
    Alert.alert(
      t("bookingSummary.cancelTitle"),
      t(booking.payment_state === "paid" ? "bookingSummary.cancelBodyPaid" : "bookingSummary.cancelBody", {
        provider: booking.provider_name || t("dataAccess.provider"),
      }),
      [
        { text: t("bookingSummary.cancelKeep"), style: "cancel" },
        {
          text: t("bookingSummary.cancelConfirm"),
          style: "destructive",
          onPress: () => {
            if (cancelling.current) return;
            cancelling.current = true;
            cancelBooking.mutate(
              { bookingId: booking.id },
              {
                onSuccess: () => refetch(),
                onError: (e) => Alert.alert(t("bookingSummary.cancelErrorTitle"), friendlyErrorMessage(e)),
                onSettled: () => {
                  cancelling.current = false;
                },
              },
            );
          },
        },
      ],
    );
  };

  // A second confirmation in the same moment must not send a second change.
  const revoking = useRef(false);
  const revokeAccess = () => {
    if (!activeGrant || updateGrant.isPending) return;
    Alert.alert(t("bookingSummary.revokeTitle"), t("bookingSummary.revokeBody"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("bookingSummary.revoke"),
        style: "destructive",
        onPress: () => {
          if (revoking.current) return;
          revoking.current = true;
          updateGrant.mutate(
            { grantId: activeGrant.id, action: "revoke" },
            {
              onError: (e) =>
                Alert.alert(t("dataAccess.errorTitle"), friendlyErrorMessage(e, "dataAccess.tryAgain")),
              onSettled: () => {
                revoking.current = false;
              },
            },
          );
        },
      },
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <GlassSurface
        intensity={BLUR.thick}
        style={{ borderBottomWidth: 1, borderColor: MATERIALS.glassBorder }}
        contentStyle={{
          paddingTop: insets.top,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md + 2,
          flexDirection: "row",
          alignItems: "center",
        }}
      >
        <PressableScale
          onPress={() => goBackOr(router, "/(tabs)/services")}
          accessibilityRole="button"
          accessibilityLabel={t("common.back")}
          hitSlop={12}
          style={{ marginRight: SPACING.md + 2 }}
        >
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </PressableScale>
        <View style={{ flex: 1 }}>
          <Text style={[TYPE.title, { color: COLORS.warmBrown }]}>
            {t("bookingSummary.title")}
          </Text>
        </View>
      </GlassSurface>

      {isLoading ? (
        <View
          testID="booking-summary-loading"
          style={{ flex: 1, justifyContent: "center", alignItems: "center" }}
        >
          <ActivityIndicator color={COLORS.coral} />
        </View>
      ) : !booking ? (
        <View
          testID="booking-summary-error"
          style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: SPACING.xl }}
        >
          <Store size={32} color={COLORS.mutedBrown} />
          <Text
            style={[
              TYPE.headline,
              { color: COLORS.warmBrown, fontWeight: "800", marginTop: SPACING.md },
            ]}
          >
            {t("bookingSummary.errorTitle")}
          </Text>
          <Text
            style={[
              TYPE.subhead,
              { color: COLORS.mutedBrown, fontWeight: "500", marginTop: SPACING.xs, textAlign: "center" },
            ]}
          >
            {t("bookingSummary.errorBody")}
          </Text>
          {isError ? <RetryButton testID="booking-summary-retry" onPress={() => refetch()} /> : null}
        </View>
      ) : (
        <RefreshableScrollView
          refetch={refetch}
          contentContainerStyle={{ padding: SPACING.lg, paddingBottom: insets.bottom + 40 }}
        >
          <Card level="sm" borderColor={COLORS.peach} style={{ padding: SPACING.lg }}>
            <SummaryRow label={t("bookingSummary.service")} value={booking.service_name} />
            <SummaryRow label={t("bookingSummary.whatWasDone")} value={booking.notes} />
            {/* A recognized booking_status (or a legacy status with the same name) renders the
                styled, translated status chip. An unknown value is never shown raw (it would be an
                untranslated database word) — the row then reads "None". */}
            <SummaryRow
              label={t("bookingSummary.status")}
              value={null}
              emptyText={t("bookingSummary.none")}
              valueNode={
                statusKey ? (
                  <BookingStatusChip
                    status={statusKey}
                    paymentState={booking.payment_state}
                    testID="booking-summary-status-chip"
                  />
                ) : undefined
              }
            />
            <SummaryRow label={t("bookingSummary.when")} value={when} />
            <SummaryRow label={t("bookingSummary.provider")} value={booking.provider_name} />
            <SummaryRow label={t("bookingSummary.pet")} value={booking.pet_name} />
            {/* Paid — the settled amount, or a clean empty state (never a fake number). */}
            <SummaryRow
              testID="booking-summary-paid"
              label={t("bookingSummary.paid")}
              value={paidLabel}
              emptyText={t("bookingSummary.notRecorded")}
             
              last
            />
          </Card>

          {/* Payment — a paid booking says plainly where it stands: slot held while paying (with "Complete payment"),
              paid and waiting for the business, or released because nothing was paid (bookingPayment.js). */}
          {paymentNote ? (
            <Card
              testID="booking-summary-payment"
              level="sm"
              borderColor={booking.payment_state === "awaiting" ? COLORS.coral : COLORS.peach}
              style={{ padding: SPACING.lg, marginTop: SPACING.md }}
            >
              <Text style={[TYPE.body, { color: COLORS.warmBrown }]}>{paymentNote}</Text>
              {booking.payment_state === "awaiting" && booking.pay_url ? (
                <PressableScale
                  accessibilityRole="button"
                  testID="booking-summary-complete-payment"
                  onPress={() => openUrlOrAlert(booking.pay_url)}
                  style={{
                    marginTop: SPACING.md,
                    backgroundColor: COLORS.coral,
                    borderRadius: RADIUS.control,
                    paddingVertical: SPACING.md,
                    alignItems: "center",
                  }}
                >
                  <Text style={[TYPE.headline, { fontWeight: "700", color: "#FFF" }]}>
                    {t("bookingSummary.completePayment")}
                  </Text>
                </PressableScale>
              ) : null}
            </Card>
          ) : null}

          {/* Location — where it was booked, with directions + message provider. */}
          {location || providerId != null ? (
            <Card
              testID="booking-summary-location"
              level="sm"
              borderColor={COLORS.peach}
              style={{ padding: SPACING.lg, marginTop: SPACING.md }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
                <MapPin size={18} color={COLORS.coral} />
                <Text style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800", flex: 1 }]}>
                  {location?.name || booking.provider_name || t("bookingSummary.location")}
                </Text>
                {openNow === true ? (
                  <Text style={[TYPE.caption, { color: COLORS.sageDark, fontWeight: "800" }]}>
                    {t("discover.openNow")}
                  </Text>
                ) : openNow === false ? (
                  <Text style={[TYPE.caption, { color: COLORS.mutedBrown, fontWeight: "800" }]}>
                    {t("bookingSummary.closedNow")}
                  </Text>
                ) : null}
              </View>
              {location?.address ? (
                <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500", marginTop: SPACING.xs }]}>
                  {location.address}
                </Text>
              ) : null}

              <View style={{ flexDirection: "row", gap: SPACING.sm, marginTop: SPACING.md }}>
                {location && (location.address || (location.lat != null && location.lng != null)) ? (
                  <PressableScale
                    accessibilityRole="button"
                    testID="booking-summary-directions"
                    onPress={openDirections}
                    style={{
                      flex: 1,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                      paddingVertical: SPACING.md,
                      borderRadius: RADIUS.control,
                      borderWidth: 1,
                      borderColor: COLORS.peach,
                      backgroundColor: COLORS.card,
                    }}
                  >
                    <Navigation size={16} color={COLORS.coral} />
                    <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "800" }]}>
                      {t("bookingSummary.getDirections")}
                    </Text>
                  </PressableScale>
                ) : null}
                {providerId != null ? (
                  <PressableScale
                    accessibilityRole="button"
                    testID="booking-summary-message"
                    onPress={messageProvider}
                    style={{
                      flex: 1,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                      paddingVertical: SPACING.md,
                      borderRadius: RADIUS.control,
                      borderWidth: 1,
                      borderColor: COLORS.peach,
                      backgroundColor: COLORS.card,
                    }}
                  >
                    {startingThread ? (
                      <ActivityIndicator size="small" color={COLORS.coral} />
                    ) : (
                      <MessageSquare size={16} color={COLORS.coral} />
                    )}
                    <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "800" }]}>
                      {t("bookingSummary.messageProvider")}
                    </Text>
                  </PressableScale>
                ) : null}
              </View>
            </Card>
          ) : null}

          {/* Share the medical record — UPCOMING bookings with a provider only. */}
          {canShare ? (
            <Card
              testID="booking-summary-share"
              level="sm"
              borderColor={activeGrant ? COLORS.sageDark : COLORS.peach}
              style={{ padding: SPACING.lg, marginTop: SPACING.md }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
                <ShieldCheck size={18} color={COLORS.coral} />
                <Text style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800", flex: 1 }]}>
                  {t("bookingSummary.shareTitle")}
                </Text>
              </View>
              <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500", marginTop: SPACING.xs }]}>
                {t("bookingSummary.shareBody", {
                  provider: booking.provider_name || t("dataAccess.thisProvider"),
                })}
              </Text>

              {activeGrant ? (
                <View style={{ marginTop: SPACING.md }}>
                  <View
                    testID="booking-summary-shared"
                    style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
                  >
                    <Check size={16} color={COLORS.sageDark} />
                    <Text style={[TYPE.subhead, { color: COLORS.sageDark, fontWeight: "800" }]}>
                      {t("bookingSummary.shared")}
                    </Text>
                  </View>
                  <GrantAccess grant={activeGrant} petName={booking.pet_name || t("dataAccess.yourPet")} />
                  <View style={{ flexDirection: "row", gap: SPACING.md, marginTop: SPACING.sm }}>
                    <PressableScale
                      accessibilityRole="button"
                      testID="booking-summary-change"
                      onPress={() => setShowShare(true)}
                      style={{ paddingVertical: SPACING.sm, paddingRight: SPACING.md }}
                    >
                      <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "800" }]}>
                        {t("bookingSummary.change")}
                      </Text>
                    </PressableScale>
                    <PressableScale
                      accessibilityRole="button"
                      testID="booking-summary-revoke"
                      onPress={revokeAccess}
                      style={{ paddingVertical: SPACING.sm, paddingHorizontal: SPACING.md }}
                    >
                      <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "800" }]}>
                        {t("bookingSummary.revoke")}
                      </Text>
                    </PressableScale>
                  </View>
                </View>
              ) : (
                <>
                  {pendingGrant ? (
                    <Text
                      testID="booking-summary-requested"
                      style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "700", marginTop: SPACING.sm }]}
                    >
                      {t("bookingSummary.requested")}
                    </Text>
                  ) : null}
                  {endedGrant ? (
                    <GrantAccess grant={endedGrant} petName={booking.pet_name || t("dataAccess.yourPet")} />
                  ) : null}
                  <PressableScale
                    accessibilityRole="button"
                    testID="booking-summary-share-cta"
                    onPress={() => setShowShare(true)}
                    style={{
                      marginTop: SPACING.md,
                      backgroundColor: COLORS.coral,
                      borderRadius: RADIUS.control,
                      paddingVertical: SPACING.md + 2,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: SPACING.sm,
                    }}
                  >
                    <ShieldCheck size={16} color="#FFF" />
                    <Text style={[TYPE.subhead, { flexShrink: 1, color: "#FFF", fontWeight: "800" }]}>
                      {t("bookingSummary.shareRecords")}
                    </Text>
                  </PressableScale>
                </>
              )}
            </Card>
          ) : null}

          {/* Leave a review — completed booking with a provider only. */}
          {canReview ? (
            <PressableScale
              accessibilityRole="button"
              testID="booking-summary-review"
              onPress={() => setShowReview(true)}
              style={{
                marginTop: SPACING.lg,
                backgroundColor: COLORS.coral,
                borderRadius: RADIUS.control,
                paddingVertical: SPACING.lg,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: SPACING.sm,
              }}
            >
              <Star size={18} color="#FFF" fill="#FFF" />
              <Text style={[TYPE.headline, { fontWeight: "700", color: "#FFF" }]}>
                {t("bookingSummary.leaveReview")}
              </Text>
            </PressableScale>
          ) : null}

          {/* Change time — when the business lets clients move this service. */}
          {canReschedule ? (
            <PressableScale
              accessibilityRole="button"
              testID="booking-summary-reschedule"
              onPress={() => setShowReschedule(true)}
              style={{
                marginTop: SPACING.md,
                borderRadius: RADIUS.card,
                borderWidth: 1,
                borderColor: COLORS.coral,
                paddingVertical: SPACING.md,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={[TYPE.headline, { fontWeight: "700", color: COLORS.coral }]}>
                {t("bookingSummary.reschedule")}
              </Text>
            </PressableScale>
          ) : null}

          {/* Cancel — when the business lets clients cancel this service. */}
          {canCancel ? (
            <PressableScale
              accessibilityRole="button"
              testID="booking-summary-cancel"
              onPress={confirmCancel}
              disabled={cancelBooking.isPending}
              style={{
                marginTop: SPACING.md,
                borderRadius: RADIUS.card,
                borderWidth: 1,
                borderColor: COLORS.terracotta,
                paddingVertical: SPACING.md,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={[TYPE.headline, { fontWeight: "700", color: COLORS.terracotta }]}>
                {cancelBooking.isPending ? t("bookingSummary.cancelling") : t("bookingSummary.cancel")}
              </Text>
            </PressableScale>
          ) : null}

          {changesLocked ? (
            <Text
              testID="booking-summary-changes-locked"
              style={[TYPE.footnote, { color: COLORS.mutedBrown, textAlign: "center", marginTop: SPACING.md }]}
            >
              {t("bookingSummary.changesLocked", { provider: booking.provider_name || t("dataAccess.provider") })}
            </Text>
          ) : null}

          {/* View provider — links out to the storefront. */}
          {booking.provider_slug ? (
            <PressableScale
              accessibilityRole="button"
              testID="booking-summary-view-provider"
              onPress={() =>
                router.push({
                  pathname: "/service/provider",
                  params: { slug: booking.provider_slug },
                })
              }
              style={{
                marginTop: SPACING.md,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 4,
                paddingVertical: SPACING.md,
              }}
            >
              <Text style={[TYPE.subhead, { flexShrink: 1, fontWeight: "800", color: COLORS.coral }]}>
                {t("bookingSummary.viewProvider")}
              </Text>
              <ChevronRight size={16} color={COLORS.coral} />
            </PressableScale>
          ) : null}
        </RefreshableScrollView>
      )}

      {booking ? (
        <WriteReviewModal
          visible={showReview}
          onClose={() => setShowReview(false)}
          providerId={booking.provider_id}
          providerName={booking.provider_name}
          petId={booking.pet_id}
        />
      ) : null}

      {booking && canReschedule ? (
        <RescheduleBookingModal
          visible={showReschedule}
          onClose={() => setShowReschedule(false)}
          booking={booking}
          petName={booking.pet_name || t("dataAccess.yourPet")}
          onDone={() => refetch()}
        />
      ) : null}

      {showShare && canShare ? (
        <ShareWithVetSheet
          pet={{ id: petId, name: booking.pet_name, is_shared: isSharedPet }}
          provider={{ providerId, name: booking.provider_name }}
          onClose={() => setShowShare(false)}
          onOpenRequests={() => {
            setShowShare(false);
            router.push("/(tabs)/more/data-access");
          }}
        />
      ) : null}
    </View>
  );
}

function SummaryRow({ label, value, valueNode, emptyText, testID, last }) {
  const shown = value != null && value !== "";
  return (
    <View
      testID={testID}
      style={{
        paddingVertical: SPACING.sm + 2,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: COLORS.cream,
      }}
    >
      <Text
        style={[
          TYPE.caption,
          {
            color: COLORS.mutedBrown,
            fontWeight: "800",
            textTransform: "uppercase",
            letterSpacing: 0.4,
          },
        ]}
      >
        {label}
      </Text>
      {/* A `valueNode` (e.g. a status chip) renders in place of the plain-text value. */}
      {valueNode != null ? (
        <View style={{ flexDirection: "row", marginTop: 4 }}>{valueNode}</View>
      ) : (
        <Text
          style={[
            TYPE.subhead,
            { color: shown ? COLORS.warmBrown : COLORS.mutedBrown, fontWeight: "600", marginTop: 2 },
          ]}
        >
          {shown ? value : emptyText || "—"}
        </Text>
      )}
    </View>
  );
}
