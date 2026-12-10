import React, { useState, useEffect } from "react";
import { COLORS } from "@/constants/theme";
import { getLocalPostDateString } from "@/utils/dateUtils";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Alert,
} from "react-native";
import { Switch } from "@/components/ui/Switch";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import useFormBaseline from "@/hooks/useFormBaseline";
import { Lock, X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { ROUTINE_TYPES, ROUTINE_FREQUENCY } from "@/data/routinesData";
import DateField from "@/components/DateField";
import TimeField from "@/components/TimeField";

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

export default function MedicationRoutineModal({
  visible,
  onClose,
  onSave,
  editingRoutine,
  petName,
}) {
  const { t } = useTranslation();
  const petLabel = petName || t("healthDataUi.yourPetLower");
  const [medicationName, setMedicationName] = useState("");
  const [dose, setDose] = useState("");
  const [frequency, setFrequency] = useState(ROUTINE_FREQUENCY.DAILY);
  const [times, setTimes] = useState(["21:00"]);
  const [startDate, setStartDate] = useState(
    getLocalPostDateString(),
  );
  const [endDate, setEndDate] = useState("");
  const [prescribedBy, setPrescribedBy] = useState("");
  // Created by accepting a vet's treatment: "Prescribed by" is the vet's and stays locked.
  const fromVet = editingRoutine?.carePlanId != null && !!editingRoutine?.prescribedBy;
  const [instructions, setInstructions] = useState("");
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [timeSensitive, setTimeSensitive] = useState(true);
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (editingRoutine) {
      setMedicationName(editingRoutine.medicationName || "");
      setDose(editingRoutine.dose || "");
      // "Every 12 hours" was a second button for the same thing as "Twice daily" (same two times, same reminders):
      // stored rows with it open as "Twice daily".
      setFrequency(
        editingRoutine.frequency === "every_12_hours" ? "twice_daily" : editingRoutine.frequency || ROUTINE_FREQUENCY.DAILY,
      );
      setTimes(editingRoutine.times || ["21:00"]);
      setStartDate(
        editingRoutine.startDate || getLocalPostDateString(),
      );
      setEndDate(editingRoutine.endDate || "");
      setPrescribedBy(editingRoutine.prescribedBy || "");
      setInstructions(editingRoutine.instructions || "");
      setReminderEnabled(editingRoutine.notificationEnabled ?? true);
      setTimeSensitive(editingRoutine.timeSensitive ?? true);
      setNotes(editingRoutine.notes || "");
    } else {
      setMedicationName("");
      setDose("");
      setFrequency(ROUTINE_FREQUENCY.DAILY);
      setTimes(["21:00"]);
      setStartDate(getLocalPostDateString());
      setEndDate("");
      setPrescribedBy("");
      setInstructions("");
      setReminderEnabled(true);
      setTimeSensitive(true);
      setNotes("");
    }
  }, [editingRoutine, visible]);
  // Android Back / X on a filled form asks before throwing it away (R2-F-11).
  const isDirty = useFormBaseline(
    { medicationName, dose, frequency, times, startDate, endDate, prescribedBy, instructions, reminderEnabled, timeSensitive, notes },
    { visible, resetKeys: [editingRoutine] },
  );

  const handleSave = () => {
    // An end date before the start date saved fine and then silently never reminded.
    if (endDate && startDate && endDate < startDate) {
      Alert.alert(t("routinesUi.medication.endDate"), t("routinesUi.medication.endBeforeStart"));
      return;
    }
    const routine = {
      type: ROUTINE_TYPES.MEDICATION,
      petId: editingRoutine?.petId ?? null,
      // Editing keeps the routine's current state: a PAUSED routine must not silently resume on save.
      isActive: editingRoutine?.isActive ?? true,
      medicationName,
      dose,
      frequency,
      times,
      startDate,
      endDate,
      prescribedBy,
      instructions,
      notificationEnabled: reminderEnabled,
      timeSensitive,
      notes,
      title: medicationName || "Medication",
      description: dose || "Daily medication",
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
                  ? t("routinesUi.medication.titleEdit")
                  : t("routinesUi.medication.titleCreate")}
              </Text>
              <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                {t("routinesUi.medication.trackSchedule", { name: petLabel })}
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
                backgroundColor: C.terracotta,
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
      <View
        style={{
          backgroundColor: "#FEF3C7",
          borderRadius: 12,
          padding: 14,
          marginBottom: 20,
          borderWidth: 1,
          borderColor: "#FDE68A",
        }}
      >
        <Text style={{ fontSize: 13, color: "#92400E", lineHeight: 19 }}>
          {t("routinesUi.medication.followYourVeterinarianSInstructions")}
        </Text>
      </View>

      {fromVet ? (
        // Tats, Dec 2026: a treatment the vet sent is accepted or declined, never edited by the owner (so a vet never gets a
        // complaint about a change they did not make). Everything is shown as sent; only the phone's alerts stay the owner's.
        // The server keeps the vet's values too (PUT /api/routines).
        <View testID="medication-vet-locked" style={{ marginBottom: 20 }}>
          <View
            testID="medication-prescribed-by-locked"
            accessible
            accessibilityLabel={`${t("routinesUi.medication.prescribedBy")}: ${prescribedBy}. ${t("carePlans.vetLockedAll")}`}
            style={{ backgroundColor: C.sand, borderRadius: 12, padding: 12, marginBottom: 12, flexDirection: "row", alignItems: "center", gap: 8 }}
          >
            <Lock size={16} color={C.mutedBrown} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: "700", color: C.warmBrown }}>
                {t("carePlans.prescribedByVet", { vet: prescribedBy })}
              </Text>
              <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }}>{t("carePlans.vetLockedAll")}</Text>
            </View>
          </View>
          {[
            [t("routinesUi.medication.medicationName"), medicationName],
            [t("routinesUi.medication.dose"), dose],
            [
              t("routinesUi.medication.frequency"),
              frequency === "twice_daily" ? t("routinesUi.medication.twiceDaily") : t("routinesUi.medication.onceDaily"),
            ],
            [t("routinesUi.medication.timeS"), (times || []).join(" · ")],
            [t("routinesUi.medication.startDate"), startDate],
            [t("routinesUi.medication.endDate"), endDate || t("routinesUi.medication.noEndDate")],
            [t("routinesUi.medication.instructions"), instructions],
            // At acceptance the routine's notes are a copy of the vet's instructions: shown once.
            [t("routinesUi.medication.notesOptional"), notes && notes.trim() !== (instructions || "").trim() ? notes : ""],
          ]
            .filter(([, value]) => value != null && String(value).trim() !== "")
            .map(([label, value]) => (
              <View key={label} style={{ backgroundColor: C.card, borderRadius: 12, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: C.peach }}>
                <Text style={{ fontSize: 12, fontWeight: "700", color: C.mutedBrown }}>{label}</Text>
                <Text style={{ fontSize: 15, color: C.warmBrown, marginTop: 2 }}>{value}</Text>
              </View>
            ))}
        </View>
      ) : (<>
      <Text
        style={{
          fontSize: 15,
          fontWeight: "700",
          color: C.warmBrown,
          marginBottom: 12,
        }}
      >
        {t("routinesUi.medication.medicationName")}
      </Text>
      <TextInput
        accessibilityLabel={t("routinesUi.medication.medicationName")}
        value={medicationName}
        onChangeText={setMedicationName}
        placeholder={t("routinesUi.medication.exampleApoquel")}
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

      <Text
        style={{
          fontSize: 15,
          fontWeight: "700",
          color: C.warmBrown,
          marginBottom: 12,
        }}
      >
        {t("routinesUi.medication.dose")}
      </Text>
      <TextInput
        accessibilityLabel={t("routinesUi.medication.dose")}
        value={dose}
        onChangeText={setDose}
        placeholder={t("routinesUi.medication.example1Tablet")}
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

      <Text
        style={{
          fontSize: 15,
          fontWeight: "700",
          color: C.warmBrown,
          marginBottom: 12,
        }}
      >
        {t("routinesUi.medication.frequency")}
      </Text>
      <View style={{ gap: 8, marginBottom: 20 }}>
        {[
          { value: ROUTINE_FREQUENCY.DAILY, label: t("routinesUi.medication.onceDaily") },
          { value: "twice_daily", label: t("routinesUi.medication.twiceDaily") },
        ].map((option) => (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ selected: frequency === option.value }}
            key={option.value}
            onPress={() => {
              // Tapping the choice already selected keeps the times the person set.
              if (option.value === frequency) return;
              setFrequency(option.value);
              setTimes(option.value === "twice_daily" ? ["09:00", "21:00"] : ["21:00"]);
            }}
            style={{
              backgroundColor:
                frequency === option.value ? C.terracotta + "20" : C.card,
              borderRadius: 12,
              padding: 14,
              borderWidth: 1.5,
              borderColor:
                frequency === option.value ? C.terracotta : C.peach,
            }}
          >
            <Text
              style={{
                fontSize: 15,
                fontWeight: frequency === option.value ? "700" : "600",
                color:
                  frequency === option.value ? C.terracotta : C.warmBrown,
              }}
            >
              {option.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text
        style={{
          fontSize: 15,
          fontWeight: "700",
          color: C.warmBrown,
          marginBottom: 12,
        }}
      >
        {t("routinesUi.medication.timeS")}
      </Text>
      {times.map((time, index) => (
        <View key={index} style={{ marginBottom: 10 }}>
          <TimeField
            value={time}
            onChange={(next) => {
              const updated = [...times];
              updated[index] = next;
              setTimes(updated);
            }}
          />
        </View>
      ))}

      {/* Stacked (not side-by-side) so the inline calendar has full width */}
      <View style={{ gap: 12, marginBottom: 20, marginTop: 10 }}>
        <View>
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: C.mutedBrown,
              marginBottom: 8,
            }}
          >
            {t("routinesUi.medication.startDate")}
          </Text>
          <DateField value={startDate} onChange={setStartDate} />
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
            {t("routinesUi.medication.endDate")}
          </Text>
          <DateField value={endDate} onChange={setEndDate} />
          {/* Once an end date was picked there was no way back to an ongoing medicine. */}
          {!!endDate && (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => setEndDate("")}
              style={{ alignSelf: "flex-start", paddingVertical: 10 }}
            >
              <Text style={{ fontSize: 14, fontWeight: "600", color: C.terracotta }}>
                {t("routinesUi.medication.noEndDate")}
              </Text>
            </TouchableOpacity>
          )}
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
        {t("routinesUi.medication.prescribedBy")}
      </Text>
      <TextInput
        accessibilityLabel={t("routinesUi.medication.prescribedBy")}
        value={prescribedBy}
        onChangeText={setPrescribedBy}
        placeholder={t("health.reminders.medication.vetPlaceholder")}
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

      <Text
        style={{
          fontSize: 15,
          fontWeight: "700",
          color: C.warmBrown,
          marginBottom: 12,
        }}
      >
        {t("routinesUi.medication.instructions")}
      </Text>
      <TextInput
        accessibilityLabel={t("routinesUi.medication.instructions")}
        value={instructions}
        onChangeText={setInstructions}
        placeholder={t("routinesUi.medication.exampleGiveWithFood")}
        placeholderTextColor={C.mutedBrown}
        multiline
        numberOfLines={2}
        style={{
          backgroundColor: C.card,
          borderRadius: 12,
          padding: 12,
          fontSize: 14,
          color: C.warmBrown,
          borderWidth: 1,
          borderColor: C.peach,
          textAlignVertical: "top",
          marginBottom: 20,
        }}
      />

      </>)}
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
            {t("routinesUi.medication.reminderEnabled")}
          </Text>
          <Switch
            accessibilityLabel={t("routinesUi.medication.reminderEnabled")}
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
            {t("routinesUi.medication.timeSensitive")}
          </Text>
          <Switch
            accessibilityLabel={t("routinesUi.medication.timeSensitive")}
            value={timeSensitive}
            onValueChange={setTimeSensitive}
            trackColor={{ false: C.sand, true: C.coral + "60" }}
            thumbColor={timeSensitive ? C.coral : C.peach}
          />
        </View>
      </View>

      {!fromVet && (
        <>
        <Text
          style={{
            fontSize: 15,
            fontWeight: "700",
            color: C.warmBrown,
            marginBottom: 12,
          }}
        >
          {t("routinesUi.medication.notesOptional")}
        </Text>
        <TextInput
          accessibilityLabel={t("routinesUi.medication.notesOptional")}
          value={notes}
          onChangeText={setNotes}
          placeholder={t("health.reminders.medication.notesPlaceholder")}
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
        </>
      )}
    </KeyboardSafeSheet>
  );
}
