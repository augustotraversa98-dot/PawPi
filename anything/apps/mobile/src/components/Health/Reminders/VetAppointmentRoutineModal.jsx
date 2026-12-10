import { formatDisplayTime } from "@/utils/canonicalDateTime";
import { COLORS } from "@/constants/theme";
import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
} from "react-native";
import { Switch } from "@/components/ui/Switch";
import { X, Plus, ChevronDown, ChevronUp, Calendar } from "lucide-react-native";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import DateField from "@/components/DateField";
import TimeField from "@/components/TimeField";
import { useCurrentPet } from "@/hooks/usePetProfile";
import {
  canonicalizeDateValue,
  formatDisplayDate,
  parseDateValue,
  parseTimeValue,
  toCanonicalDate,
  toCanonicalTime,
} from "@/utils/canonicalDateTime";

// The API sends appointment_date as a timestamp ("2026-12-20T00:00:00.000Z") and appointment_time as "HH:MM:SS".
// The form (and its validation) works in canonical "YYYY-MM-DD" / "HH:MM": seeding it with the raw values made every
// edit fail with "Choose a valid date" (QA night 2026-12-05, N-20).
export function appointmentToForm(appointment) {
  const time = parseTimeValue(appointment.appointment_time);
  return {
    title: appointment.title || "",
    appointmentDate: canonicalizeDateValue(appointment.appointment_date),
    appointmentTime: time ? toCanonicalTime(time) : "10:00",
    clinic: appointment.clinic || "",
    veterinarian: appointment.veterinarian || "",
    reasonForVisit: appointment.reason_for_visit || "",
    notes: appointment.notes || "",
    reminderEnabled: appointment.reminder_enabled ?? true,
    timeSensitive: appointment.time_sensitive ?? true,
    reminderTiming: appointment.reminder_timing || "1_day_before",
    addToCalendar: appointment.add_to_calendar ?? false,
  };
}

// "Upcoming appointments" lists today and later only; past visits live in the Vet Record history (N-18).
export function upcomingAppointments(appointments, now = new Date()) {
  const today = toCanonicalDate(now);
  return (appointments || []).filter((a) => {
    const day = canonicalizeDateValue(a?.appointment_date);
    return day !== "" && day >= today;
  });
}
import {
  addVetAppointmentToCalendar,
  updateVetAppointmentInCalendar,
  deleteVetAppointmentFromCalendar,
  alertCalendarPermissionNeeded,
} from "@/utils/calendarIntegration";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import useFormBaseline from "@/hooks/useFormBaseline";
import { friendlyErrorMessage } from "@/utils/appAlert";
import useSingleFlight from "@/hooks/useSingleFlight";
import { petT } from "@/utils/speciesCopy";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  peach: COLORS.peach,
  terracotta: COLORS.terracotta,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
  sage: COLORS.sage,
  sand: COLORS.sand,
};

const REMINDER_TIMING_OPTIONS = [
  { value: "at_time" },
  { value: "1_hour_before" },
  { value: "1_day_before" },
  { value: "2_days_before" },
  { value: "1_week_before" },
  { value: "custom" },
];

export default function VetAppointmentRoutineModal({
  visible,
  onClose,
  onSave,
  editingRoutine, // Not used - kept for backward compatibility
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data: currentPet } = useCurrentPet();
  const REMINDER_TIMING_LABELS = {
    at_time: t("health.reminders.vetAppt.timing.atTime"),
    "1_hour_before": t("health.reminders.vetAppt.timing.hourBefore"),
    "1_day_before": t("health.reminders.vetAppt.timing.dayBefore"),
    "2_days_before": t("health.reminders.vetAppt.timing.twoDaysBefore"),
    "1_week_before": t("health.reminders.vetAppt.timing.weekBefore"),
    custom: t("health.reminders.vetAppt.timing.custom"),
  };

  const [appointments, setAppointments] = useState([]);
  const [expandedAppointmentId, setExpandedAppointmentId] = useState(null);
  const [editingAppointmentId, setEditingAppointmentId] = useState(null);

  // Form state for creating/editing
  const [formData, setFormData] = useState({
    title: "",
    appointmentDate: "",
    appointmentTime: "10:00",
    clinic: "",
    veterinarian: "",
    reasonForVisit: "",
    notes: "",
    reminderEnabled: true,
    timeSensitive: true,
    reminderTiming: "1_day_before",
    addToCalendar: false,
  });

  // Fetch appointments
  const { data: appointmentsData, isLoading } = useQuery({
    queryKey: ["vet-appointments", currentPet?.id],
    queryFn: async () => {
      if (!currentPet?.id) return { appointments: [] };
      const response = await fetch(
        `/api/vet-appointments?petId=${currentPet.id}`,
      );
      if (!response.ok) throw new Error("Failed to fetch appointments");
      return response.json();
    },
    enabled: visible && !!currentPet?.id,
  });

  // Update local appointments when data changes
  useEffect(() => {
    if (appointmentsData?.appointments) {
      setAppointments(appointmentsData.appointments);
    }
  }, [appointmentsData]);

  // Create appointment mutation
  const createMutation = useMutation({
    mutationFn: async (appointmentData) => {
      let calendarEventId = null;

      // Try to add to calendar if requested
      if (appointmentData.addToCalendar) {
        const calendarResult = await addVetAppointmentToCalendar(
          appointmentData,
          currentPet?.name || t("routineCard.yourPet"),
        );

        if (calendarResult.success) {
          calendarEventId = calendarResult.eventId;
        } else if (calendarResult.declined) {
          // They chose "Not now" on the calendar prompt: save without the event, no second alert (QA night N-12).
        } else if (calendarResult.error === "permission_denied" && calendarResult.blocked) {
          // The OS will not ask again: offer the phone's settings (round-1 E-08). Saving goes on.
          alertCalendarPermissionNeeded("blocked");
        } else if (calendarResult.error === "permission_denied") {
          Alert.alert(
            t("health.reminders.vetAppt.calendarPermTitle"),
            t("health.reminders.vetAppt.calendarPermBody"),
          );
        } else {
          Alert.alert(
            t("health.reminders.vetAppt.calendarUnavailableTitle"),
            t("health.reminders.vetAppt.calendarUnavailableBody"),
          );
        }
      }

      const response = await fetch("/api/vet-appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...appointmentData,
          calendarEventId,
        }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to create appointment");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vet-appointments"] });
      queryClient.invalidateQueries({
        queryKey: ["vet-appointment-reminders"],
      });
      Alert.alert(t("health.reminders.vetAppt.successTitle"), t("health.reminders.vetAppt.createdBody"));
      resetForm();
      // Back to the list, where the new appointment shows (the sheet used to stay on a blank "New appointment"
      // form, even after closing and reopening it, which invited a duplicate).
      setEditingAppointmentId(null);
    },
    onError: (error) => {
      console.error("[VetAppt] Create error:", error);
      Alert.alert(t("common.error"), friendlyErrorMessage(error, "health.reminders.vetAppt.createErrorBody"));
    },
  });

  // Update appointment mutation
  const updateMutation = useMutation({
    mutationFn: async ({ id, ...appointmentData }) => {
      // Get the existing appointment to check for calendar_event_id
      const existingAppointment = appointments.find((a) => a.id === id);

      let calendarEventId = existingAppointment?.calendar_event_id || null;

      // Calendar handling
      if (appointmentData.addToCalendar) {
        if (calendarEventId) {
          // Update existing calendar event
          const updateResult = await updateVetAppointmentInCalendar(
            calendarEventId,
            appointmentData,
            currentPet?.name || t("routineCard.yourPet"),
          );

          if (!updateResult.success) {
            Alert.alert(
              t("health.reminders.vetAppt.calendarUpdateFailedTitle"),
              t("health.reminders.vetAppt.calendarUpdateFailedBody"),
            );
          }
        } else {
          // Create new calendar event
          const createResult = await addVetAppointmentToCalendar(
            appointmentData,
            currentPet?.name || t("routineCard.yourPet"),
          );

          if (createResult.success) {
            calendarEventId = createResult.eventId;
          } else if (createResult.error !== "permission_denied") {
            Alert.alert(
              t("health.reminders.vetAppt.calendarUnavailableTitle"),
              t("health.reminders.vetAppt.calendarUnavailableBody"),
            );
          }
        }
      } else if (calendarEventId) {
        // User disabled calendar sync - remove from calendar
        await deleteVetAppointmentFromCalendar(calendarEventId);
        calendarEventId = null;
      }

      const response = await fetch("/api/vet-appointments", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...appointmentData, calendarEventId }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to update appointment");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vet-appointments"] });
      queryClient.invalidateQueries({
        queryKey: ["vet-appointment-reminders"],
      });
      Alert.alert(t("health.reminders.vetAppt.successTitle"), t("health.reminders.vetAppt.updatedBody"));
      resetForm();
      setEditingAppointmentId(null);
    },
    onError: (error) => {
      console.error("[VetAppt] Update error:", error);
      Alert.alert(t("common.error"), friendlyErrorMessage(error, "health.reminders.vetAppt.updateErrorBody"));
    },
  });

  // Delete appointment mutation
  const deleteMutation = useMutation({
    mutationFn: async ({ appointmentId, deleteFromCalendar }) => {
      const appointment = appointments.find((a) => a.id === appointmentId);

      // Delete from calendar if requested and calendar_event_id exists
      if (deleteFromCalendar && appointment?.calendar_event_id) {
        await deleteVetAppointmentFromCalendar(appointment.calendar_event_id);
      }

      const response = await fetch(
        `/api/vet-appointments?id=${appointmentId}`,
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
      Alert.alert(t("health.reminders.vetAppt.deletedTitle"), t("health.reminders.vetAppt.deletedBody"));
    },
    onError: (error) => {
      console.error("[VetAppt] Delete error:", error);
      Alert.alert(t("common.error"), friendlyErrorMessage(error, "health.reminders.vetAppt.deleteErrorBody"));
    },
  });

  const resetForm = () => {
    setFormData({
      title: "",
      appointmentDate: "",
      appointmentTime: "10:00",
      clinic: "",
      veterinarian: "",
      reasonForVisit: "",
      notes: "",
      reminderEnabled: true,
      timeSensitive: true,
      reminderTiming: "1_day_before",
      addToCalendar: false,
    });
    setExpandedAppointmentId(null);
  };

  const handleAddAppointment = () => {
    resetForm();
    const newId = `new_${Date.now()}`;
    setEditingAppointmentId(newId);
    setExpandedAppointmentId(newId);
  };

  const handleEditAppointment = (appointment) => {
    setFormData(appointmentToForm(appointment));
    setEditingAppointmentId(appointment.id);
    setExpandedAppointmentId(appointment.id);
  };

  const validateDate = (dateStr) => {
    const regex = /^\d{4}-\d{2}-\d{2}$/;
    if (!regex.test(dateStr)) return false;
    return parseDateValue(dateStr) !== null;
  };

  const validateTime = (timeStr) => {
    const regex = /^([01]\d|2[0-3]):([0-5]\d)$/;
    return regex.test(timeStr);
  };

  // One save at a time: `disabled={isSaving}` lands a render after the first tap, so a quick double tap created the
  // appointment (and its calendar event) twice. The mutation's own onError still shows the alert.
  const singleFlight = useSingleFlight();
  const handleSaveAppointment = () => {
    // Validate required fields
    if (!formData.title.trim()) {
      Alert.alert(t("health.reminders.vetAppt.validationTitle"), t("health.reminders.vetAppt.titleRequired"));
      return;
    }
    if (!formData.appointmentDate.trim()) {
      Alert.alert(t("health.reminders.vetAppt.validationTitle"), t("health.reminders.vetAppt.dateRequired"));
      return;
    }
    if (!validateDate(formData.appointmentDate)) {
      Alert.alert(t("health.reminders.vetAppt.validationTitle"), t("health.reminders.vetAppt.dateInvalid"));
      return;
    }
    if (!validateTime(formData.appointmentTime)) {
      Alert.alert(t("health.reminders.vetAppt.validationTitle"), t("health.reminders.vetAppt.timeRequired"));
      return;
    }

    // Trimmed: a clinic or note of only spaces was saved and shown as an empty line.
    const text = (value) => String(value ?? "").trim() || null;
    const appointmentData = {
      petId: currentPet.id,
      title: formData.title.trim(),
      appointmentDate: formData.appointmentDate,
      appointmentTime: formData.appointmentTime,
      clinic: text(formData.clinic),
      veterinarian: text(formData.veterinarian),
      reasonForVisit: text(formData.reasonForVisit),
      notes: text(formData.notes),
      reminderEnabled: formData.reminderEnabled,
      timeSensitive: formData.timeSensitive,
      reminderTiming: formData.reminderTiming,
      addToCalendar: formData.addToCalendar,
    };

    singleFlight(() =>
      (typeof editingAppointmentId === "number"
        ? updateMutation.mutateAsync({ id: editingAppointmentId, ...appointmentData })
        : createMutation.mutateAsync(appointmentData)
      ).catch(() => {}),
    );
  };

  const handleDeleteAppointment = (appointmentId) => {
    const appointment = appointments.find((a) => a.id === appointmentId);

    if (appointment?.calendar_event_id) {
      // Show options if appointment has calendar event
      Alert.alert(
        t("health.reminders.vetAppt.deleteTitle"),
        t("health.reminders.vetAppt.deleteAlsoCalendarBody"),
        [
          { text: t("common.cancel"), style: "cancel" },
          {
            text: t("health.reminders.vetAppt.deleteApptOnly"),
            onPress: () =>
              deleteMutation.mutate({
                appointmentId,
                deleteFromCalendar: false,
              }),
          },
          {
            text: t("health.reminders.vetAppt.deleteApptAndCalendar"),
            style: "destructive",
            onPress: () =>
              deleteMutation.mutate({
                appointmentId,
                deleteFromCalendar: true,
              }),
          },
        ],
      );
    } else {
      // No calendar event, simple delete
      Alert.alert(
        t("health.reminders.vetAppt.deleteTitle"),
        t("health.reminders.vetAppt.deleteBody"),
        [
          { text: t("common.cancel"), style: "cancel" },
          {
            text: t("health.reminders.vetAppt.deleteAppt"),
            style: "destructive",
            onPress: () =>
              deleteMutation.mutate({
                appointmentId,
                deleteFromCalendar: false,
              }),
          },
        ],
      );
    }
  };

  const handleCancel = () => {
    resetForm();
    setEditingAppointmentId(null);
  };

  const formatTime = (timeStr) => {
    if (!timeStr) return "";
    return formatDisplayTime(timeStr) || timeStr;
  };

  const isEditing = editingAppointmentId !== null;
  const upcoming = upcomingAppointments(appointments);
  const isSaving = createMutation.isPending || updateMutation.isPending;
  // Android Back / X / Done with a half-filled appointment asks before throwing it away (R2-F-11).
  // Baseline re-taken whenever a different appointment is opened in the form.
  const isDirty = useFormBaseline(editingAppointmentId !== null ? formData : null, {
    visible,
    resetKeys: [editingAppointmentId],
  });

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onClose}
      isDirty={isDirty}
      busy={isSaving}
      variant="screen"
      backgroundColor={C.cream}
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
              borderBottomColor: C.peach,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 20,
                  fontWeight: "800",
                  color: C.warmBrown,
                  marginBottom: 4,
                }}
              >
                {t("routinesUi.vetAppointment.vetAppointments")}
              </Text>
              <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                {t("routinesUi.vetAppointment.manageUpcomingVetVisits")}
              </Text>
            </View>
            <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              onPress={requestClose}
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: C.sand,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <X size={20} color={C.warmBrown} />
            </TouchableOpacity>
          </View>
        </>
      )}
      footer={({ requestClose }) => (
        <>
          <View
            style={{
              padding: 20,
              paddingBottom: 0,
              borderTopWidth: 1,
              borderTopColor: C.peach,
              backgroundColor: C.cream,
            }}
          >
            <TouchableOpacity
              accessibilityRole="button"
              onPress={requestClose}
              style={{
                backgroundColor: C.warmBrown,
                borderRadius: 14,
                paddingVertical: 16,
                alignItems: "center",
              }}
            >
              <Text style={{ fontSize: 16, fontWeight: "700", color: "#FFF" }}>
                {t("routinesUi.vetAppointment.close")}
              </Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    >
      {isLoading ? (
        <View style={{ padding: 40, alignItems: "center" }}>
          <ActivityIndicator size="large" color={C.sage} />
        </View>
      ) : (
        <>
          {/* Editing/Creating Form */}
          {isEditing && (
            <View
              style={{
                backgroundColor: C.card,
                borderRadius: 16,
                padding: 16,
                borderWidth: 2,
                borderColor: C.sage,
                marginBottom: 20,
              }}
            >
              <Text
                style={{
                  fontSize: 16,
                  fontWeight: "800",
                  color: C.warmBrown,
                  marginBottom: 16,
                }}
              >
                {typeof editingAppointmentId === "number"
                  ? t("routinesUi.vetAppointment.editAppointment")
                  : t("routinesUi.vetAppointment.newAppointment")}
              </Text>

              {/* Title */}
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: C.mutedBrown,
                  marginBottom: 6,
                }}
              >
                {t("routinesUi.vetAppointment.appointmentTitle")}
              </Text>
              <TextInput
                accessibilityLabel={t("routinesUi.vetAppointment.appointmentTitle")}
                value={formData.title}
                onChangeText={(text) =>
                  setFormData((prev) => ({ ...prev, title: text }))
                }
                placeholder={t("routinesUi.vetAppointment.exampleAnnualCheckup")}
                placeholderTextColor={C.mutedBrown}
                style={{
                  backgroundColor: C.sand,
                  borderRadius: 12,
                  padding: 12,
                  fontSize: 15,
                  color: C.warmBrown,
                  marginBottom: 12,
                }}
              />

              {/* Date and Time — stacked so the inline pickers have full width */}
              <View style={{ gap: 12, marginBottom: 12 }}>
                <View>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: "600",
                      color: C.mutedBrown,
                      marginBottom: 6,
                    }}
                  >
                    {t("routinesUi.vetAppointment.date")}
                  </Text>
                  <DateField
                    value={formData.appointmentDate}
                    onChange={(date) =>
                      setFormData((prev) => ({
                        ...prev,
                        appointmentDate: date,
                      }))
                    }
                    fieldStyle={{
                      backgroundColor: C.sand,
                      borderWidth: 0,
                    }}
                  />
                </View>
                <View>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: "600",
                      color: C.mutedBrown,
                      marginBottom: 6,
                    }}
                  >
                    {t("routinesUi.vetAppointment.time")}
                  </Text>
                  <TimeField
                    value={formData.appointmentTime}
                    onChange={(time) =>
                      setFormData((prev) => ({
                        ...prev,
                        appointmentTime: time,
                      }))
                    }
                    fieldStyle={{
                      backgroundColor: C.sand,
                      borderWidth: 0,
                    }}
                  />
                </View>
              </View>

              {/* Clinic */}
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: C.mutedBrown,
                  marginBottom: 6,
                }}
              >
                {t("routinesUi.vetAppointment.clinicOptional")}
              </Text>
              <TextInput
                accessibilityLabel={t("routinesUi.vetAppointment.clinicOptional")}
                value={formData.clinic}
                onChangeText={(text) =>
                  setFormData((prev) => ({ ...prev, clinic: text }))
                }
                placeholder={t("health.reminders.vetAppt.clinicPlaceholder")}
                placeholderTextColor={C.mutedBrown}
                style={{
                  backgroundColor: C.sand,
                  borderRadius: 12,
                  padding: 12,
                  fontSize: 15,
                  color: C.warmBrown,
                  marginBottom: 12,
                }}
              />

              {/* Veterinarian */}
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: C.mutedBrown,
                  marginBottom: 6,
                }}
              >
                {t("routinesUi.vetAppointment.veterinarianOptional")}
              </Text>
              <TextInput
                accessibilityLabel={t("routinesUi.vetAppointment.veterinarianOptional")}
                value={formData.veterinarian}
                onChangeText={(text) =>
                  setFormData((prev) => ({ ...prev, veterinarian: text }))
                }
                placeholder={t("health.reminders.vetAppt.vetPlaceholder")}
                placeholderTextColor={C.mutedBrown}
                style={{
                  backgroundColor: C.sand,
                  borderRadius: 12,
                  padding: 12,
                  fontSize: 15,
                  color: C.warmBrown,
                  marginBottom: 12,
                }}
              />

              {/* Reason for Visit */}
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: C.mutedBrown,
                  marginBottom: 6,
                }}
              >
                {t("routinesUi.vetAppointment.reasonForVisitOptional")}
              </Text>
              <TextInput
                accessibilityLabel={t("routinesUi.vetAppointment.reasonForVisitOptional")}
                value={formData.reasonForVisit}
                onChangeText={(text) =>
                  setFormData((prev) => ({ ...prev, reasonForVisit: text }))
                }
                placeholder={t("routinesUi.vetAppointment.exampleAnnualCheckup2")}
                placeholderTextColor={C.mutedBrown}
                multiline
                numberOfLines={2}
                style={{
                  backgroundColor: C.sand,
                  borderRadius: 12,
                  padding: 12,
                  fontSize: 14,
                  color: C.warmBrown,
                  textAlignVertical: "top",
                  minHeight: 60,
                  marginBottom: 12,
                }}
              />

              {/* Notes */}
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: C.mutedBrown,
                  marginBottom: 6,
                }}
              >
                {t("routinesUi.vetAppointment.notesOptional")}
              </Text>
              <TextInput
                accessibilityLabel={t("routinesUi.vetAppointment.notesOptional")}
                value={formData.notes}
                onChangeText={(text) =>
                  setFormData((prev) => ({ ...prev, notes: text }))
                }
                placeholder={t("health.reminders.vetAppt.notesPlaceholder")}
                placeholderTextColor={C.mutedBrown}
                multiline
                numberOfLines={3}
                style={{
                  backgroundColor: C.sand,
                  borderRadius: 12,
                  padding: 12,
                  fontSize: 14,
                  color: C.warmBrown,
                  textAlignVertical: "top",
                  minHeight: 70,
                  marginBottom: 12,
                }}
              />

              {/* Reminder Timing */}
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: C.mutedBrown,
                  marginBottom: 6,
                }}
              >
                {t("routinesUi.vetAppointment.reminderTiming")}
              </Text>
              <View style={{ gap: 6, marginBottom: 12 }}>
                {REMINDER_TIMING_OPTIONS.map((option) => (
                  <TouchableOpacity
                    accessibilityRole="button"
                    key={option.value}
                    onPress={() =>
                      setFormData((prev) => ({
                        ...prev,
                        reminderTiming: option.value,
                      }))
                    }
                    style={{
                      backgroundColor:
                        formData.reminderTiming === option.value
                          ? C.sage + "20"
                          : C.sand,
                      borderRadius: 10,
                      padding: 12,
                      borderWidth: 1,
                      borderColor:
                        formData.reminderTiming === option.value
                          ? C.sage
                          : C.peach,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 14,
                        fontWeight:
                          formData.reminderTiming === option.value
                            ? "700"
                            : "600",
                        color:
                          formData.reminderTiming === option.value
                            ? C.sage
                            : C.warmBrown,
                      }}
                    >
                      {REMINDER_TIMING_LABELS[option.value] || option.value}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Settings */}
              <View
                style={{
                  backgroundColor: C.sand,
                  borderRadius: 12,
                  padding: 12,
                  marginBottom: 12,
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: 10,
                  }}
                >
                  <Text
                    style={{
                      flexShrink: 1,
                      fontSize: 14,
                      fontWeight: "600",
                      color: C.warmBrown,
                    }}
                  >
                    {t("routinesUi.vetAppointment.reminderEnabled")}
                  </Text>
                  <Switch
                    accessibilityLabel={t("routinesUi.vetAppointment.reminderEnabled")}
                    value={formData.reminderEnabled}
                    onValueChange={(value) =>
                      setFormData((prev) => ({
                        ...prev,
                        reminderEnabled: value,
                      }))
                    }
                    trackColor={{ false: C.peach, true: C.sage + "60" }}
                    thumbColor={formData.reminderEnabled ? C.sage : C.peach}
                  />
                </View>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: 10,
                  }}
                >
                  <Text
                    style={{
                      flexShrink: 1,
                      fontSize: 14,
                      fontWeight: "600",
                      color: C.warmBrown,
                    }}
                  >
                    {t("routinesUi.vetAppointment.timeSensitive")}
                  </Text>
                  <Switch
                    accessibilityLabel={t("routinesUi.vetAppointment.timeSensitive")}
                    value={formData.timeSensitive}
                    onValueChange={(value) =>
                      setFormData((prev) => ({
                        ...prev,
                        timeSensitive: value,
                      }))
                    }
                    trackColor={{ false: C.peach, true: C.coral + "60" }}
                    thumbColor={formData.timeSensitive ? C.coral : C.peach}
                  />
                </View>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <Text
                    style={{
                      flexShrink: 1,
                      fontSize: 14,
                      fontWeight: "600",
                      color: C.warmBrown,
                    }}
                  >
                    {t("routinesUi.vetAppointment.addToPhoneCalendar")}
                  </Text>
                  <Switch
                    accessibilityLabel={t("routinesUi.vetAppointment.addToPhoneCalendar")}
                    value={formData.addToCalendar}
                    onValueChange={(value) =>
                      setFormData((prev) => ({
                        ...prev,
                        addToCalendar: value,
                      }))
                    }
                    trackColor={{ false: C.peach, true: "#4DB8E8" + "60" }}
                    thumbColor={
                      formData.addToCalendar ? "#4DB8E8" : C.peach
                    }
                  />
                </View>
              </View>

              {/* Action Buttons */}
              <View style={{ flexDirection: "row", gap: 10 }}>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={handleCancel}
                  disabled={isSaving}
                  style={{
                    flex: 1,
                    backgroundColor: C.sand,
                    borderRadius: 12,
                    paddingVertical: 14,
                    alignItems: "center",
                    borderWidth: 1,
                    borderColor: C.peach,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: "700",
                      color: C.mutedBrown,
                    }}
                  >
                    {t("routinesUi.vetAppointment.cancel")}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={handleSaveAppointment}
                  disabled={isSaving}
                  style={{
                    flex: 1,
                    backgroundColor: isSaving ? C.mutedBrown : C.sage,
                    borderRadius: 12,
                    paddingVertical: 14,
                    alignItems: "center",
                  }}
                >
                  {isSaving ? (
                    <ActivityIndicator color="#FFF" />
                  ) : (
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: "700",
                        color: "#FFF",
                      }}
                    >
                      {typeof editingAppointmentId === "number"
                        ? t("routinesUi.vetAppointment.update")
                        : t("routinesUi.vetAppointment.create")}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Appointments List */}
          {!isEditing && (
            <>
              {upcoming.length === 0 ? (
                // Empty State
                <View
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 16,
                    padding: 24,
                    borderWidth: 1.5,
                    borderColor: C.peach,
                    alignItems: "center",
                    marginBottom: 20,
                  }}
                >
                  <Text style={{ fontSize: 48, marginBottom: 12 }}>🩺</Text>
                  <Text
                    style={{
                      fontSize: 18,
                      fontWeight: "700",
                      color: C.warmBrown,
                      marginBottom: 8,
                      textAlign: "center",
                    }}
                  >
                    {t("routinesUi.vetAppointment.noVetAppointmentsYet")}
                  </Text>
                  <Text
                    style={{
                      fontSize: 14,
                      color: C.mutedBrown,
                      textAlign: "center",
                      lineHeight: 20,
                    }}
                  >
                    {petT(t, currentPet?.species, "routinesUi.vetAppointment.addUpcomingVisitsSoPawpi")}
                  </Text>
                </View>
              ) : (
                <>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: 12,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: "700",
                        color: C.warmBrown,
                      }}
                    >
                      {t("routinesUi.vetAppointment.upcomingAppointments")}
                    </Text>
                  </View>

                  {/* Appointment Cards */}
                  {upcoming.map((appt) => {
                    const isExpanded = expandedAppointmentId === appt.id;
                    return (
                      <View
                        key={appt.id}
                        style={{
                          backgroundColor: C.card,
                          borderRadius: 16,
                          padding: 16,
                          borderWidth: 1.5,
                          borderColor: isExpanded ? C.sage : C.peach,
                          marginBottom: 12,
                        }}
                      >
                        {/* Appointment Header */}
                        <TouchableOpacity
                          accessibilityRole="button"
                          onPress={() =>
                            setExpandedAppointmentId(
                              isExpanded ? null : appt.id,
                            )
                          }
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                          }}
                        >
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              flex: 1,
                            }}
                          >
                            <View
                              style={{
                                width: 42,
                                height: 42,
                                borderRadius: 21,
                                backgroundColor: C.sage + "20",
                                justifyContent: "center",
                                alignItems: "center",
                                marginRight: 12,
                              }}
                            >
                              <Calendar size={20} color={C.sage} />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text
                                style={{
                                  fontSize: 16,
                                  fontWeight: "700",
                                  color: C.warmBrown,
                                  marginBottom: 2,
                                }}
                              >
                                {appt.title}
                              </Text>
                              <Text
                                style={{
                                  fontSize: 13,
                                  color: C.mutedBrown,
                                }}
                              >
                                {formatDisplayDate(appt.appointment_date)} •{" "}
                                {formatTime(appt.appointment_time)}
                              </Text>
                              {appt.clinic && (
                                <Text
                                  style={{
                                    fontSize: 12,
                                    color: C.mutedBrown,
                                    marginTop: 2,
                                  }}
                                >
                                  📍 {appt.clinic}
                                </Text>
                              )}
                            </View>
                          </View>
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 8,
                            }}
                          >
                            {isExpanded ? (
                              <ChevronUp size={20} color={C.mutedBrown} />
                            ) : (
                              <ChevronDown size={20} color={C.mutedBrown} />
                            )}
                          </View>
                        </TouchableOpacity>

                        {/* Expanded Content */}
                        {isExpanded && (
                          <View style={{ marginTop: 16 }}>
                            {appt.veterinarian && (
                              <View style={{ marginBottom: 8 }}>
                                <Text
                                  style={{
                                    fontSize: 12,
                                    color: C.mutedBrown,
                                    marginBottom: 2,
                                  }}
                                >
                                  {t("routinesUi.vetAppointment.veterinarian")}
                                </Text>
                                <Text
                                  style={{
                                    fontSize: 14,
                                    fontWeight: "600",
                                    color: C.warmBrown,
                                  }}
                                >
                                  {appt.veterinarian}
                                </Text>
                              </View>
                            )}
                            {appt.reason_for_visit && (
                              <View style={{ marginBottom: 8 }}>
                                <Text
                                  style={{
                                    fontSize: 12,
                                    color: C.mutedBrown,
                                    marginBottom: 2,
                                  }}
                                >
                                  {t("routinesUi.vetAppointment.reason")}
                                </Text>
                                <Text
                                  style={{
                                    fontSize: 14,
                                    color: C.warmBrown,
                                  }}
                                >
                                  {appt.reason_for_visit}
                                </Text>
                              </View>
                            )}
                            {appt.notes && (
                              <View style={{ marginBottom: 8 }}>
                                <Text
                                  style={{
                                    fontSize: 12,
                                    color: C.mutedBrown,
                                    marginBottom: 2,
                                  }}
                                >
                                  {t("routinesUi.vetAppointment.notes")}
                                </Text>
                                <Text
                                  style={{
                                    fontSize: 14,
                                    color: C.warmBrown,
                                  }}
                                >
                                  {appt.notes}
                                </Text>
                              </View>
                            )}
                            <View style={{ marginBottom: 8 }}>
                              <Text
                                style={{
                                  fontSize: 12,
                                  color: C.mutedBrown,
                                  marginBottom: 2,
                                }}
                              >
                                {t("routinesUi.vetAppointment.reminder")}
                              </Text>
                              <Text
                                style={{
                                  fontSize: 14,
                                  fontWeight: "600",
                                  color: C.warmBrown,
                                }}
                              >
                                {appt.reminder_enabled
                                  ? REMINDER_TIMING_LABELS[appt.reminder_timing] || t("health.reminders.vetAppt.enabled")
                                  : t("health.reminders.vetAppt.disabled")}
                              </Text>
                            </View>

                            {/* Action Buttons */}
                            <View
                              style={{
                                flexDirection: "row",
                                gap: 10,
                                marginTop: 12,
                              }}
                            >
                              <TouchableOpacity
                                accessibilityRole="button"
                                onPress={() => handleEditAppointment(appt)}
                                style={{
                                  flex: 1,
                                  backgroundColor: C.sage,
                                  borderRadius: 12,
                                  paddingVertical: 12,
                                  alignItems: "center",
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: 14,
                                    fontWeight: "700",
                                    color: "#FFF",
                                  }}
                                >
                                  {t("routinesUi.vetAppointment.edit")}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                accessibilityRole="button"
                                onPress={() =>
                                  handleDeleteAppointment(appt.id)
                                }
                                disabled={deleteMutation.isPending}
                                style={{
                                  flex: 1,
                                  backgroundColor: C.coral,
                                  borderRadius: 12,
                                  paddingVertical: 12,
                                  alignItems: "center",
                                  opacity: deleteMutation.isPending
                                    ? 0.6
                                    : 1,
                                }}
                              >
                                {deleteMutation.isPending ? (
                                  <ActivityIndicator
                                    color="#FFF"
                                    size="small"
                                  />
                                ) : (
                                  <Text
                                    style={{
                                      fontSize: 14,
                                      fontWeight: "700",
                                      color: "#FFF",
                                    }}
                                  >
                                    {t("routinesUi.vetAppointment.delete")}
                                  </Text>
                                )}
                              </TouchableOpacity>
                            </View>
                          </View>
                        )}
                      </View>
                    );
                  })}
                </>
              )}

              {/* Add Appointment Button */}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={handleAddAppointment}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: C.card,
                  borderRadius: 14,
                  padding: 16,
                  borderWidth: 1.5,
                  borderColor: C.peach,
                  borderStyle: "dashed",
                }}
              >
                <Plus size={20} color={C.sage} strokeWidth={2.5} />
                <Text
                  style={{
                    fontSize: 15,
                    fontWeight: "700",
                    color: C.sage,
                    marginLeft: 8,
                  }}
                >
                  {t("routinesUi.vetAppointment.addAppointment")}
                </Text>
              </TouchableOpacity>
            </>
          )}
        </>
      )}
    </KeyboardSafeSheet>
  );
}
