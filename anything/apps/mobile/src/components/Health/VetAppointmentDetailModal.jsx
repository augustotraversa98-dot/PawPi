import React, { useState } from "react";
import {
  View,
  Text,
  Alert,
  TextInput,
  ActivityIndicator,
} from "react-native";
import { useTranslation } from "react-i18next";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import { X, CheckCircle, Edit, Trash2, FileText, Star } from "lucide-react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import WriteReviewModal from "@/components/Providers/WriteReviewModal";
import { useMyVisitReview } from "@/hooks/useProviders";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { formatDisplayTime } from "@/utils/canonicalDateTime";
import { combineDateAndTime } from "@/utils/calendarFormat";
import { Card, PressableScale } from "@/components/ui";
import { formatLocalDateTime } from "@/utils/localeDateTime";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { deleteVetAppointmentFromCalendar } from "@/utils/calendarIntegration";

export default function VetAppointmentDetailModal({
  visible,
  onClose,
  appointment,
  onComplete,
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [visitNotes, setVisitNotes] = useState("");
  const [showNotesInput, setShowNotesInput] = useState(false);
  const [showReview, setShowReview] = useState(false);

  // A review can only be written after a COMPLETED appointment that was booked with a
  // provider (provider_id set). The backend re-checks (completed booking + one-per-booking),
  // so this is just the entry point — shown only when both conditions hold.
  const canReview =
    appointment?.status === "completed" && appointment?.provider_id != null;
  // One review per visit: once written, the button opens it (stars + words) to update instead of writing another.
  const myReview = useMyVisitReview(appointment?.provider_id, appointment?.id, { enabled: !!visible && canReview });
  const reviewed = !!myReview.data?.id;

  // Mark as completed mutation
  const completeMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/vet-appointments", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: appointment.id,
          status: "completed",
          notes: visitNotes
            ? `${appointment.notes || ""}\n\n${t("health.vetAppt.visitNotesLabel")}: ${visitNotes}`.trim()
            : appointment.notes,
        }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to complete appointment");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vet-appointments"] });
      queryClient.invalidateQueries({
        queryKey: ["vet-appointment-reminders"],
      });
      // Vet Record's Visits count/badge reads the summary.
      queryClient.invalidateQueries({ queryKey: ["vet-record-summary"] });
      Alert.alert(
        `✅ ${t("health.vetAppt.completedTitle")}`,
        t("health.vetAppt.completedBody"),
      );
      setVisitNotes("");
      setShowNotesInput(false);
      onComplete?.();
      onClose();
    },
    onError: (error) => {
      console.error("[VetApptDetail] Complete error:", error);
      Alert.alert(t("health.vetAppt.errorTitle"), friendlyErrorMessage(error, "health.vetAppt.couldNotComplete"));
    },
  });

  // Delete mutation
  const deleteMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(
        `/api/vet-appointments?id=${appointment.id}`,
        {
          method: "DELETE",
        },
      );
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to delete appointment");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vet-appointments"] });
      queryClient.invalidateQueries({
        queryKey: ["vet-appointment-reminders"],
      });
      queryClient.invalidateQueries({ queryKey: ["vet-record-summary"] });
      // The appointment is gone, so its phone-calendar event must not stay behind (best effort:
      // deleteVetAppointmentFromCalendar never throws and a denied permission just skips it).
      if (appointment?.calendar_event_id) {
        deleteVetAppointmentFromCalendar(appointment.calendar_event_id);
      }
      Alert.alert(t("health.vetAppt.deletedTitle"), t("health.vetAppt.deletedBody"));
      onComplete?.();
      onClose();
    },
    onError: (error) => {
      console.error("[VetApptDetail] Delete error:", error);
      Alert.alert(t("health.vetAppt.errorTitle"), friendlyErrorMessage(error, "health.vetAppt.couldNotDelete"));
    },
  });

  const handleMarkCompleted = () => {
    if (!showNotesInput) {
      setShowNotesInput(true);
    } else {
      completeMutation.mutate();
    }
  };

  const handleDelete = () => {
    Alert.alert(
      t("health.vetAppt.deleteConfirmTitle"),
      t("health.vetAppt.deleteConfirmBody"),
      [
        { text: t("health.vetAppt.cancel"), style: "cancel" },
        {
          text: t("health.vetAppt.deleteAction"),
          style: "destructive",
          onPress: () => deleteMutation.mutate(),
        },
      ],
    );
  };

  const formatDateTime = () => {
    try {
      const date = combineDateAndTime(
        appointment.appointment_date,
        appointment.appointment_time,
      );
      if (Number.isNaN(date.getTime())) return "";
      return formatLocalDateTime(date, {
        weekday: "long",
        month: "long",
        day: "numeric",
      });
    } catch {
      return t("health.vetAppt.dateAt", {
        date: appointment.appointment_date,
        time: formatDisplayTime(appointment.appointment_time),
      });
    }
  };

  const isPending = completeMutation.isPending || deleteMutation.isPending;

  // After every hook: returning before useMutation broke the hook order when `appointment`
  // went from null to set while mounted.
  if (!appointment) return null;

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onClose}
      // R7-2-05: Android Back mid complete/delete is ignored like the disabled X, and typed visit
      // notes ask before they are thrown away.
      busy={isPending}
      isDirty={() => showNotesInput && visitNotes.trim().length > 0}
      variant="screen"
      backgroundColor={COLORS.cream}
      contentContainerStyle={{ padding: 20, paddingBottom: 24 }}
      header={({ requestClose }) => (
        <>
          {/* Header */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              padding: 20,
              paddingTop: 12,
              borderBottomWidth: 1,
              borderBottomColor: MATERIALS.hairline,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text
                style={[TYPE.title2, { color: COLORS.warmBrown, marginBottom: SPACING.xs }]}
              >
                🩺 {t("health.vetAppt.detailTitle")}
              </Text>
              <Text style={[TYPE.callout, { color: COLORS.mutedBrown }]}>
                {t("health.vetAppt.detailSubtitle")}
              </Text>
            </View>
            <PressableScale accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              onPress={requestClose}
              disabled={isPending}
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: MATERIALS.surfaceSunken,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <X size={20} color={COLORS.warmBrown} />
            </PressableScale>
          </View>
        </>
      )}
      footer={(
        <>
          <View
            style={{
              padding: 20,
              paddingBottom: 0,
              borderTopWidth: 1,
              borderTopColor: MATERIALS.hairline,
              backgroundColor: COLORS.cream,
            }}
          >
            {/* Write a review — shown ONLY after a completed provider appointment */}
            {canReview && !showNotesInput && (
              <PressableScale
                accessibilityRole="button"
                onPress={() => setShowReview(true)}
                disabled={isPending}
                style={{
                  backgroundColor: COLORS.coral,
                  borderRadius: RADIUS.control,
                  paddingVertical: SPACING.lg,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: SPACING.sm,
                  marginBottom: SPACING.md - 2,
                }}
              >
                <Star size={18} color="#FFF" fill="#FFF" />
                <Text testID="visit-review-button" style={[TYPE.headline, { fontWeight: "700", color: "#FFF" }]}>
                  {reviewed
                    ? t("health.vetAppt.seeYourReview", { count: Number(myReview.data.rating) || 0 })
                    : t("health.vetAppt.writeReview")}
                </Text>
              </PressableScale>
            )}

            {/* Mark Completed — hidden once already completed */}
            {/* A booking made with a business is completed BY the business (that is what unlocks the review),
                so the owner can only self-complete personal vet appointments (flow audit F3-04). */}
            {appointment.status !== "completed" && appointment.provider_id == null && (
              <PressableScale
                accessibilityRole="button"
                onPress={handleMarkCompleted}
                disabled={isPending}
                style={{
                  backgroundColor: isPending ? COLORS.mutedBrown : COLORS.sage,
                  borderRadius: RADIUS.control,
                  paddingVertical: SPACING.lg,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: SPACING.sm,
                  marginBottom: SPACING.md - 2,
                }}
              >
                {completeMutation.isPending ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <>
                    <CheckCircle size={18} color="#FFF" />
                    <Text style={[TYPE.headline, { fontWeight: "700", color: "#FFF" }]}>
                      {showNotesInput
                        ? t("health.vetAppt.confirmMarkCompleted")
                        : t("health.vetAppt.markCompleted")}
                    </Text>
                  </>
                )}
              </PressableScale>
            )}

            {/* Delete */}
            {!showNotesInput && (
              <PressableScale
                accessibilityRole="button"
                testID="vet-appt-delete"
                onPress={handleDelete}
                disabled={isPending}
                style={{
                  backgroundColor: MATERIALS.surfaceSunken,
                  borderRadius: RADIUS.control,
                  paddingVertical: SPACING.lg - 2,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: SPACING.sm,
                  borderWidth: 1,
                  borderColor: COLORS.coral,
                }}
              >
                {deleteMutation.isPending ? (
                  <ActivityIndicator color={COLORS.coral} />
                ) : (
                  <>
                    <Trash2 size={16} color={COLORS.coral} />
                    <Text style={[TYPE.callout, { fontWeight: "700", color: COLORS.coral }]}>
                      {t("health.vetAppt.deleteAction")}
                    </Text>
                  </>
                )}
              </PressableScale>
            )}

            {/* Cancel (when showing notes input) */}
            {showNotesInput && (
              <PressableScale
                accessibilityRole="button"
                onPress={() => {
                  setShowNotesInput(false);
                  setVisitNotes("");
                }}
                disabled={isPending}
                style={{
                  backgroundColor: MATERIALS.surfaceSunken,
                  borderRadius: RADIUS.control,
                  paddingVertical: SPACING.lg - 2,
                  alignItems: "center",
                  borderWidth: 1,
                  borderColor: MATERIALS.hairline,
                }}
              >
                <Text style={[TYPE.callout, { fontWeight: "700", color: COLORS.mutedBrown }]}>
                  {t("health.vetAppt.cancel")}
                </Text>
              </PressableScale>
            )}
          </View>
        </>
      )}
      overlay={(
        <>

          <WriteReviewModal
            visible={showReview}
            onClose={() => setShowReview(false)}
            providerId={appointment.provider_id}
            providerName={appointment.title}
            petId={appointment.pet_id}
            appointmentId={appointment.id}
          />
        </>
      )}
    >
      {/* Appointment Title */}
      <View
        style={{
          backgroundColor: "#4DB8E8" + "10",
          borderRadius: 16,
          padding: 16,
          marginBottom: 16,
          borderWidth: 1.5,
          borderColor: "#4DB8E8" + "40",
        }}
      >
        <Text
          style={{
            fontSize: 18,
            fontWeight: "700",
            color: COLORS.warmBrown,
            marginBottom: 8,
          }}
        >
          {appointment.title}
        </Text>
        <Text
          style={{
            fontSize: 14,
            color: COLORS.mutedBrown,
            fontWeight: "600",
          }}
        >
          📅 {formatDateTime()}
        </Text>
      </View>

      {/* Appointment Info */}
      <Card level="sm" style={{ padding: SPACING.lg, marginBottom: SPACING.lg }}>
        {appointment.clinic && (
          <InfoRow label={t("health.vetAppt.clinic")} value={appointment.clinic} />
        )}
        {appointment.veterinarian && (
          <InfoRow label={t("health.vetAppt.veterinarian")} value={appointment.veterinarian} />
        )}
        {appointment.reason_for_visit && (
          <InfoRow label={t("health.vetAppt.reason")} value={appointment.reason_for_visit} />
        )}
        {appointment.notes && (
          <InfoRow label={t("health.vetAppt.notes")} value={appointment.notes} multiline />
        )}
      </Card>

      {/* Visit Notes Input (shown when preparing to complete) */}
      {showNotesInput && (
        <View
          style={{
            backgroundColor: MATERIALS.surfaceSunken,
            borderRadius: 16,
            padding: 16,
            marginBottom: 16,
            borderWidth: 1,
            borderColor: MATERIALS.hairline,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              marginBottom: 12,
            }}
          >
            <FileText size={18} color={COLORS.sage} />
            <Text
              style={{
                flexShrink: 1,
                fontSize: 15,
                fontWeight: "700",
                color: COLORS.warmBrown,
                marginLeft: 8,
              }}
            >
              {t("health.vetAppt.addNotes")}
            </Text>
          </View>
          <TextInput
            accessibilityLabel={t("health.vetAppt.addNotes")}
            value={visitNotes}
            onChangeText={setVisitNotes}
            placeholder={t("health.vetAppt.notesPlaceholder")}
            placeholderTextColor={COLORS.mutedBrown}
            multiline
            numberOfLines={4}
            style={{
              backgroundColor: MATERIALS.surface,
              borderRadius: 12,
              padding: 12,
              fontSize: 14,
              color: COLORS.warmBrown,
              textAlignVertical: "top",
              minHeight: 90,
            }}
          />
        </View>
      )}
    </KeyboardSafeSheet>
  );
}

// Helper component
function InfoRow({ label, value, multiline }) {
  return (
    <View
      style={{
        paddingVertical: SPACING.sm + 2,
        borderBottomWidth: 1,
        borderBottomColor: MATERIALS.hairline,
      }}
    >
      <Text
        style={[TYPE.footnote, { color: COLORS.mutedBrown, marginBottom: SPACING.xs, fontWeight: "600" }]}
      >
        {label}
      </Text>
      <Text
        style={[
          TYPE.callout,
          {
            fontWeight: "600",
            color: COLORS.warmBrown,
            lineHeight: multiline ? 20 : undefined,
          },
        ]}
      >
        {value}
      </Text>
    </View>
  );
}
