import React, { useState, useEffect } from "react";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
} from "react-native";
import { Switch } from "@/components/ui/Switch";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import useFormBaseline from "@/hooks/useFormBaseline";
import { X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { ROUTINE_TYPES } from "@/data/routinesData";
import DateField from "@/components/DateField";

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

export default function VaccineRoutineModal({
  visible,
  onClose,
  onSave,
  editingRoutine,
}) {
  const { t } = useTranslation();
  const [vaccineName, setVaccineName] = useState("");
  const [lastGiven, setLastGiven] = useState("");
  const [nextDue, setNextDue] = useState("");
  const [vetClinic, setVetClinic] = useState("");
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [timeSensitive, setTimeSensitive] = useState(true);
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (editingRoutine) {
      setVaccineName(editingRoutine.vaccineName || "");
      setLastGiven(editingRoutine.lastGiven || "");
      setNextDue(editingRoutine.nextDue || "");
      setVetClinic(editingRoutine.vetClinic || "");
      setReminderEnabled(editingRoutine.notificationEnabled ?? true);
      setTimeSensitive(editingRoutine.timeSensitive ?? true);
      setNotes(editingRoutine.notes || "");
    } else {
      setVaccineName("");
      setLastGiven("");
      setNextDue("");
      setVetClinic("");
      setReminderEnabled(true);
      setTimeSensitive(true);
      setNotes("");
    }
  }, [editingRoutine, visible]);
  // Android Back / X on a filled form asks before throwing it away (R2-F-11).
  const isDirty = useFormBaseline(
    { vaccineName, lastGiven, nextDue, vetClinic, reminderEnabled, timeSensitive, notes },
    { visible, resetKeys: [editingRoutine] },
  );

  const handleSave = () => {
    const routine = {
      type: ROUTINE_TYPES.VACCINE,
      petId: editingRoutine?.petId ?? null,
      // Editing keeps the routine's current state: a PAUSED routine must not silently resume on save.
      isActive: editingRoutine?.isActive ?? true,
      vaccineName,
      lastGiven,
      nextDue,
      vetClinic,
      times: ["10:00"],
      notificationEnabled: reminderEnabled,
      timeSensitive,
      notes,
      title: vaccineName || "Vaccine",
      description: "Vaccination schedule",
    };

    if (editingRoutine) routine.id = editingRoutine.id;
    // The routines screen closes this sheet once the routine is stored. A failed save leaves it open with
    // everything as typed (closing first threw the person's input away behind the error message).
    onSave(routine);
  };

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onClose}
      isDirty={isDirty}
      variant="screen"
      backgroundColor={C.cream}
      contentContainerStyle={{ padding: 20, paddingBottom: 24 }}
      header={({ requestClose }) => (
        <>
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
                {editingRoutine
                  ? t("routinesUi.vaccine.titleEdit")
                  : t("routinesUi.vaccine.titleCreate")}
              </Text>
              <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                {t("routinesUi.vaccine.trackVaccinationSchedule")}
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
      footer={(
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
              onPress={handleSave}
              style={{
                backgroundColor: C.coral,
                borderRadius: 14,
                paddingVertical: 16,
                alignItems: "center",
              }}
            >
              <Text style={{ fontSize: 16, fontWeight: "700", color: "#FFF" }}>
                {editingRoutine
                ? t("routinesUi.shared.saveChanges")
                : t("routinesUi.shared.createRoutine")}
              </Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    >
      <Text
        style={{
          fontSize: 15,
          fontWeight: "700",
          color: C.warmBrown,
          marginBottom: 12,
        }}
      >
        {t("routinesUi.vaccine.vaccineName")}
      </Text>
      <TextInput
        accessibilityLabel={t("routinesUi.vaccine.vaccineName")}
        value={vaccineName}
        onChangeText={setVaccineName}
        placeholder={t("health.reminders.vaccine.namePlaceholder")}
        placeholderTextColor={C.mutedBrown}
        style={{
          backgroundColor: C.card,
          borderRadius: 12,
          padding: 12,
          fontSize: 15,
          color: C.warmBrown,
          borderWidth: 1,
          borderColor: C.peach,
          marginBottom: 20,
        }}
      />

      {/* Stacked (not side-by-side) so the inline calendar has full width */}
      <View style={{ gap: 12, marginBottom: 20 }}>
        <View>
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: C.mutedBrown,
              marginBottom: 8,
            }}
          >
            {t("routinesUi.vaccine.lastGiven")}
          </Text>
          <DateField value={lastGiven} onChange={setLastGiven} maximumDate={new Date()} />
        </View>
        <View>
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: C.mutedBrown,
              marginBottom: 8,
            }}
          >
            {t("routinesUi.vaccine.nextDue")}
          </Text>
          <DateField value={nextDue} onChange={setNextDue} />
        </View>
      </View>

      <Text
        style={{
          fontSize: 15,
          fontWeight: "700",
          color: C.warmBrown,
          marginBottom: 12,
        }}
      >
        {t("routinesUi.vaccine.vetClinic")}
      </Text>
      <TextInput
        accessibilityLabel={t("routinesUi.vaccine.vetClinic")}
        value={vetClinic}
        onChangeText={setVetClinic}
        placeholder={t("health.reminders.vaccine.clinicPlaceholder")}
        placeholderTextColor={C.mutedBrown}
        style={{
          backgroundColor: C.card,
          borderRadius: 12,
          padding: 12,
          fontSize: 15,
          color: C.warmBrown,
          borderWidth: 1,
          borderColor: C.peach,
          marginBottom: 20,
        }}
      />

      <View
        style={{
          backgroundColor: C.card,
          borderRadius: 16,
          padding: 16,
          borderWidth: 1,
          borderColor: C.peach,
          marginBottom: 16,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 14,
          }}
        >
          <Text
            style={{
              flexShrink: 1,
              fontSize: 15,
              fontWeight: "600",
              color: C.warmBrown,
            }}
          >
            {t("routinesUi.vaccine.reminderEnabled")}
          </Text>
          <Switch
            accessibilityLabel={t("routinesUi.vaccine.reminderEnabled")}
            value={reminderEnabled}
            onValueChange={setReminderEnabled}
            trackColor={{ false: C.sand, true: C.sage + "60" }}
            thumbColor={reminderEnabled ? C.sage : C.peach}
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
              fontSize: 15,
              fontWeight: "600",
              color: C.warmBrown,
            }}
          >
            {t("routinesUi.vaccine.timeSensitive")}
          </Text>
          <Switch
            accessibilityLabel={t("routinesUi.vaccine.timeSensitive")}
            value={timeSensitive}
            onValueChange={setTimeSensitive}
            trackColor={{ false: C.sand, true: C.coral + "60" }}
            thumbColor={timeSensitive ? C.coral : C.peach}
          />
        </View>
      </View>

      <Text
        style={{
          fontSize: 15,
          fontWeight: "700",
          color: C.warmBrown,
          marginBottom: 12,
        }}
      >
        {t("routinesUi.vaccine.notesOptional")}
      </Text>
      <TextInput
        accessibilityLabel={t("routinesUi.vaccine.notesOptional")}
        value={notes}
        onChangeText={setNotes}
        placeholder={t("health.reminders.vaccine.notesPlaceholder")}
        placeholderTextColor={C.mutedBrown}
        multiline
        numberOfLines={3}
        style={{
          backgroundColor: C.card,
          borderRadius: 12,
          padding: 12,
          fontSize: 14,
          color: C.warmBrown,
          borderWidth: 1,
          borderColor: C.peach,
          textAlignVertical: "top",
          marginBottom: 24,
        }}
      />
    </KeyboardSafeSheet>
  );
}
