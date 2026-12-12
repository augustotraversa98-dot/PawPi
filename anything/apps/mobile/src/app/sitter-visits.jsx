import React, { useRef, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Modal,
  Alert,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft, Heart, PlusCircle, X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { isWorkableBooking } from "@/utils/workableBooking";
import { COLORS } from "@/constants/colors";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import { ErrorState } from "@/components/ui";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import {
  useMyProviders,
  useProviderBookings,
  useMySittingVisits,
  useLogSittingVisit,
} from "@/hooks/useProviders";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { usePageSheetTopInset, useSafeInsetsOrZero } from "@/hooks/useSheetInsets";
import { keyboardFirstBack } from "@/utils/keyboardFirstBack";

// SITTER workspace (ticket 2.9) — a provider's active sitter-staff log per-visit UPDATES
// for booked sitting jobs (notes + photos the owner reads). MIRRORS the walker workspace
// (walker-walks.jsx): list the sitter's bookings + their already-logged visits, and post a
// new visit via a lightweight modal. The backend gates capability('sitter') +
// assertCareAccess('health_logs_write') and assigns each visit to the calling sitter
// (sitting_visits RLS — participant-scoped). No fake data; empty → empty states.
export default function SitterVisitsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();

  const {
    data: providers,
    isLoading,
    isError: providersError,
    refetch: refetchProviders,
  } = useMyProviders();
  // The first provider the sitter works for (most sitters are staff of one business).
  const provider = (providers ?? [])[0] ?? null;
  const {
    data: bookings,
    isLoading: bookingsLoading,
    isError: bookingsError,
    refetch,
  } = useProviderBookings(provider?.id);
  // Only work that can still happen: CONFIRMED bookings dated today or later. Every booking ever made
  // (requested, declined, completed, and past days') used to show a Start / Log button, so a walk
  // done last week could be started again.
  const sitterBookings = (bookings ?? []).filter((b) => b.capability === "sitter" && isWorkableBooking(b));
  const { data: visits, refetch: refetchVisits } = useMySittingVisits(provider?.id);

  const [logFor, setLogFor] = useState(null); // the booking being logged against

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <View
        style={{
          paddingTop: insets.top,
          paddingHorizontal: 20,
          paddingBottom: 14,
          backgroundColor: COLORS.card,
          flexDirection: "row",
          alignItems: "center",
          borderBottomWidth: 1,
          borderBottomColor: COLORS.peach,
        }}
      >
        <TouchableOpacity accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => router.back()} style={{ marginRight: 14 }}>
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 22, fontWeight: "800", color: COLORS.warmBrown }}>
            {t("sitterVisits.headerTitle")}
          </Text>
          <Text style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 1 }}>
            {provider ? provider.name : t("sitterVisits.headerSubtitleDefault")}
          </Text>
        </View>
      </View>

      <RefreshableScrollView
        refetch={[refetchProviders, provider && refetch, provider && refetchVisits]}
        contentContainerStyle={{ padding: 16, paddingBottom: 80 }}
      >
        {/* Loading/failed reads never read as "no workspace" / "no jobs" (R4-4-08). */}
        {isLoading || (provider && bookingsLoading) ? (
          <View testID="sitter-visits-loading" style={{ paddingVertical: 48, alignItems: "center" }}>
            <ActivityIndicator color={COLORS.coral} />
          </View>
        ) : (providersError && !providers) || (provider && bookingsError && !bookings) ? (
          <ErrorState
            testID="sitter-visits-error"
            onRetry={() => (providersError && !providers ? refetchProviders() : refetch())}
          />
        ) : !provider ? (
          <EmptyState
            title={t("sitterVisits.noWorkspaceTitle")}
            body={t("sitterVisits.noWorkspaceBody")}
          />
        ) : sitterBookings.length === 0 ? (
          <EmptyState
            title={t("sitterVisits.noJobsTitle")}
            body={t("sitterVisits.noJobsBody")}
          />
        ) : (
          sitterBookings.map((b) => (
            <BookingCard
              key={b.id}
              booking={b}
              visitCount={
                (visits ?? []).filter((v) => v.booking_id === b.id).length
              }
              onLog={() => setLogFor(b)}
            />
          ))
        )}
      </RefreshableScrollView>

      <LogVisitModal
        booking={logFor}
        providerId={provider?.id}
        onClose={() => setLogFor(null)}
        onLogged={() => {
          refetchVisits();
        }}
      />
    </View>
  );
}

function BookingCard({ booking, visitCount, onLog }) {
  const { t } = useTranslation();
  return (
    <View
      style={{
        backgroundColor: COLORS.card,
        borderRadius: 18,
        padding: 16,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: COLORS.peach,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 16, fontWeight: "800", color: COLORS.warmBrown }}>
            {booking.pet_name || t("sitterVisits.dog")}
          </Text>
          <Text style={{ fontSize: 13, color: COLORS.mutedBrown, marginTop: 2 }}>
            {booking.owner_name ? `${booking.owner_name} · ` : ""}
            {booking.title}
          </Text>
          {visitCount > 0 ? (
            <Text style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 4 }}>
              {t("sitterVisits.visitCount", { count: visitCount })}
            </Text>
          ) : null}
          {booking.meet_and_greet ? (
            <Text style={{ fontSize: 12, color: COLORS.coral, fontWeight: "700", marginTop: 4 }}>
              {t("sitterVisits.meetGreet")}
            </Text>
          ) : null}
        </View>
        <TouchableOpacity
          testID={`sitter-log-${booking.id}`}
          onPress={onLog}
          accessibilityRole="button"
          style={{
            backgroundColor: COLORS.coral,
            borderRadius: 14,
            paddingVertical: 10,
            paddingHorizontal: 14,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          }}
        >
          <PlusCircle size={16} color="#FFF" />
          <Text style={{ fontSize: 14, fontWeight: "800", color: "#FFF" }}>
            {t("sitterVisits.logVisit")}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

// Log a per-visit update for a booking: a note (+ a photo URL field reusing the existing
// upload path is added in the real upload flow; here we accept already-uploaded URLs). The
// backend assigns the visit to the calling sitter + owner-derives from the pet.
function LogVisitModal({ booking, providerId, onClose, onLogged }) {
  const { t } = useTranslation();
  const [notes, setNotes] = useState("");
  const log = useLogSittingVisit();
  const sheetTop = usePageSheetTopInset();
  const { bottom: bottomInset } = useSafeInsetsOrZero();
  // A second tap before the re-render that disables the button must not post the update twice.
  const submitting = useRef(false);

  const reset = () => setNotes("");

  // Android Back / the X with a typed update asks before throwing it away.
  const requestClose = () => {
    if (log.isPending) return;
    if (!notes.trim()) {
      onClose();
      return;
    }
    Alert.alert(t("booking.discardTitle"), t("sitterVisits.discardBody"), [
      { text: t("booking.keepEditing"), style: "cancel" },
      {
        text: t("booking.discardConfirm"),
        style: "destructive",
        onPress: () => {
          reset();
          onClose();
        },
      },
    ]);
  };

  const submit = async () => {
    if (submitting.current || log.isPending) return;
    if (!notes.trim()) {
      Alert.alert(t("sitterVisits.addNoteTitle"), t("sitterVisits.addNoteBody"));
      return;
    }
    submitting.current = true;
    try {
      await log.mutateAsync({
        providerId,
        pet_id: booking.pet_id,
        booking_id: booking.id,
        status: "completed",
        notes: notes.trim(),
      });
      Alert.alert(t("sitterVisits.visitLoggedTitle"), t("sitterVisits.visitLoggedBody"));
      reset();
      onClose();
      onLogged?.();
    } catch (e) {
      Alert.alert(t("sitterVisits.couldNotLog"), friendlyErrorMessage(e, "common.pleaseTryAgain"));
    } finally {
      submitting.current = false;
    }
  };

  return (
    <Modal
      visible={!!booking}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={keyboardFirstBack(requestClose)}
    >
      <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            padding: 16,
            paddingTop: 16 + sheetTop,
            borderBottomWidth: 1,
            borderBottomColor: COLORS.peach,
            backgroundColor: COLORS.card,
          }}
        >
          <Text style={{ flexShrink: 1, fontSize: 18, fontWeight: "800", color: COLORS.warmBrown }}>
            {t("sitterVisits.logVisitTitle")}
          </Text>
          <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={requestClose}>
            <X size={22} color={COLORS.warmBrown} />
          </TouchableOpacity>
        </View>

        <KeyboardAwareScrollView
          inPageSheet
          contentContainerStyle={{ padding: 16, paddingBottom: 24 + bottomInset }}
        >
          {booking ? (
            <Text style={{ fontSize: 14, color: COLORS.mutedBrown, marginBottom: 16 }}>
              {booking.pet_name || t("sitterVisits.dog")}
              {booking.owner_name ? ` · ${booking.owner_name}` : ""}
            </Text>
          ) : null}

          <FieldLabel>{t("sitterVisits.updateForOwner")}</FieldLabel>
          <TextInput
            accessibilityLabel={t("sitterVisits.updateForOwner")}
            value={notes}
            onChangeText={setNotes}
            placeholder={t("sitterVisits.notesPlaceholder")}
            placeholderTextColor={COLORS.mutedBrown}
            multiline
            style={inputStyle}
          />

          <TouchableOpacity
            testID="sitter-visit-post"
            onPress={submit}
            disabled={log.isPending}
            accessibilityRole="button"
            accessibilityState={{ disabled: log.isPending, busy: log.isPending }}
            activeOpacity={0.9}
            style={{
              marginTop: 24,
              backgroundColor: COLORS.coral,
              borderRadius: 16,
              paddingVertical: 15,
              alignItems: "center",
              opacity: log.isPending ? 0.6 : 1,
            }}
          >
            <Text style={{ color: "#FFF", fontWeight: "800", fontSize: 16 }}>
              {log.isPending ? t("sitterVisits.logging") : t("sitterVisits.postUpdate")}
            </Text>
          </TouchableOpacity>
        </KeyboardAwareScrollView>
      </View>
    </Modal>
  );
}

const inputStyle = {
  backgroundColor: COLORS.card,
  borderRadius: 12,
  borderWidth: 1,
  borderColor: COLORS.peach,
  padding: 12,
  fontSize: 14,
  color: COLORS.warmBrown,
  minHeight: 80,
  textAlignVertical: "top",
};

function FieldLabel({ children, style }) {
  return (
    <Text
      style={[
        { fontSize: 13, fontWeight: "700", color: COLORS.warmBrown, marginBottom: 6 },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

function EmptyState({ title, body }) {
  return (
    <View
      style={{
        backgroundColor: COLORS.card,
        borderRadius: 22,
        padding: 28,
        alignItems: "center",
        borderWidth: 1,
        borderColor: COLORS.peach,
      }}
    >
      <Heart size={32} color={COLORS.mutedBrown} />
      <Text
        style={{ fontSize: 16, fontWeight: "800", color: COLORS.warmBrown, marginTop: 12 }}
      >
        {title}
      </Text>
      <Text
        style={{
          fontSize: 13,
          color: COLORS.mutedBrown,
          marginTop: 6,
          textAlign: "center",
        }}
      >
        {body}
      </Text>
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
