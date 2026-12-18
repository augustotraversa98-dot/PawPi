// Registrar > Historial > an entry > "Editar registro" (Tats, Dec 2026, build 50: "Now we can only add a note, but it would
// be good if we can just go in there and actually change it. In case people make mistakes, we should make sure we write
// down in there last edit at this day at X date and time").
//
// The entry's day and time, its note, and the fields its logging form asked (meal, food, amount; minutes and km; the
// weight; how many times and what it looked like; size, shape, colour…), filled with what was saved. Only what changed
// is sent. "Última edición" is stamped by the database and shown on the entry.
//
// Then (Tats, Dec 2026: "en vez de editar/eliminar nota, editar registro, eliminar este registro, que sea editar
// registro"): the note moved in here too, so there is one place to correct an entry instead of three.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, Alert } from "react-native";
import { X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import DateField from "@/components/DateField";
import TimeField from "@/components/TimeField";
import useFormBaseline from "@/hooks/useFormBaseline";
import { COLORS } from "@/constants/theme";
import { decimalToInput, parseDistance, parseWeight, parseWholeNumber, WALK_MINUTES_MAX } from "@/utils/decimal";
import { trackerOptionLabel } from "@/utils/trackerOptionLabel";
import { EDIT_OPTIONS, historyEditFields, whenParts, whenPartsToIso } from "@/utils/logHistory";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  peach: COLORS.peach,
  terracotta: COLORS.terracotta,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
  sand: COLORS.sand,
};

const MAX_EPISODES = 50;
const TEXT_MAX = 120;

// The form's starting values, from the saved entry.
function initialForm(entry) {
  const d = entry?.data || {};
  return {
    when: whenParts(entry?.at),
    meal_type: d.meal_type ?? null,
    food_name: d.food_name ?? "",
    amount: d.amount ?? (entry?.type === "poo" ? null : ""),
    duration_minutes: d.duration_minutes != null ? String(d.duration_minutes) : "",
    distance: decimalToInput(d.distance),
    weight: decimalToInput(d.weight),
    number_of_episodes: d.number_of_episodes != null ? String(d.number_of_episodes) : "",
    appearance: d.appearance ?? null,
    shape: d.shape ?? null,
    color: d.color ?? null,
    volume: d.volume ?? null,
    blood: d.blood === true,
    mucus: d.mucus === true,
    notes: entry?.notes ?? "",
  };
}

function Label({ children }) {
  return <Text style={{ fontSize: 14, fontWeight: "700", color: C.warmBrown, marginBottom: 8 }}>{children}</Text>;
}

function Chips({ testID, options, value, label, onChange }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {options.map((o) => {
        const selected = value === o;
        return (
          <TouchableOpacity
            key={String(o)}
            testID={`${testID}-${o}`}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(o)}
            style={{
              paddingVertical: 10,
              paddingHorizontal: 14,
              borderRadius: 12,
              backgroundColor: selected ? C.terracotta : C.card,
              borderWidth: 1.5,
              borderColor: selected ? C.terracotta : C.peach,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: selected ? "700" : "600", color: selected ? "#FFF" : C.warmBrown }}>
              {label(o)}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const inputStyle = {
  backgroundColor: C.card,
  borderRadius: 12,
  paddingHorizontal: 12,
  minHeight: 48,
  fontSize: 15,
  color: C.warmBrown,
  borderWidth: 1,
  borderColor: C.peach,
};

export default function EditLogSheet({ visible, entry, title, weightUnit = null, onSave, onClose }) {
  const { t, i18n } = useTranslation();
  const [form, setForm] = useState(() => initialForm(entry));
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const start = useMemo(() => initialForm(entry), [entry]);

  useEffect(() => {
    if (visible) setForm(initialForm(entry));
  }, [visible, entry]);

  const isDirty = useFormBaseline(form, { visible, resetKeys: [entry ? `${entry.type}:${entry.id}` : null] });

  if (!entry) return null;
  const fields = historyEditFields(entry);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const unit = entry.data?.weight_unit || weightUnit || "kg";

  // Only what changed, in the shape the server reads (numbers parsed in the app language). An error key when invalid.
  // The note is a separate PATCH (server utils/logNote), so it is kept out of `fields`.
  const buildChanges = () => {
    const notes = form.notes.trim() !== (start.notes || "").trim() ? form.notes.trim() || null : undefined;
    const out = {};
    if (form.when.date !== start.when.date || form.when.time !== start.when.time) {
      const iso = whenPartsToIso(form.when);
      if (!iso || Date.parse(iso) > Date.now() + 5 * 60 * 1000) return { error: t("health.logEdit.futureTime") };
      out.at = iso;
    }
    for (const k of fields) {
      if (form[k] === start[k]) continue;
      switch (k) {
        case "food_name":
        case "amount":
          out[k] = typeof form[k] === "string" ? form[k].trim() || null : form[k];
          break;
        case "duration_minutes": {
          const r = parseWholeNumber(form[k], { min: 1, max: WALK_MINUTES_MAX });
          if (r.invalid || r.value === undefined) return { error: t("health.logEdit.invalidWhole") };
          out[k] = r.value;
          break;
        }
        case "number_of_episodes": {
          const r = parseWholeNumber(form[k], { min: 1, max: MAX_EPISODES });
          if (r.invalid || r.value === undefined) return { error: t("health.logEdit.invalidWhole") };
          out[k] = r.value;
          break;
        }
        case "distance": {
          const r = parseDistance(form[k], i18n?.language);
          if (r.invalid) return { error: t("common.invalidDistance", { max: 100 }) };
          out[k] = r.value ?? null;
          break;
        }
        case "weight": {
          const r = parseWeight(form[k], unit, i18n?.language);
          if (r.invalid || r.value === undefined) return { error: t("common.invalidWeight", { max: r.max, unit: r.unit }) };
          out[k] = r.value;
          break;
        }
        default:
          out[k] = form[k];
      }
    }
    return { changes: out, notes };
  };

  const handleSave = async () => {
    if (inFlight.current) return;
    const built = buildChanges();
    if (built.error) {
      Alert.alert(t("common.error"), built.error);
      return;
    }
    const hasFields = Object.keys(built.changes).length > 0;
    if (!hasFields && built.notes === undefined) {
      onClose();
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      await onSave(entry, hasFields ? built.changes : null, built.notes);
    } catch {
      // LogHistoryModal reports the failure; the sheet stays open to retry.
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  const optionLabel = (group) => (v) => trackerOptionLabel(t, group, v);
  const yesNo = (k) => (
    <Chips
      testID={`edit-log-${k}`}
      options={[true, false]}
      value={form[k]}
      label={(v) => t(v ? "trackers.shared.yes" : "trackers.shared.no")}
      onChange={set(k)}
    />
  );

  const renderField = (k) => {
    const type = entry.type;
    switch (k) {
      case "meal_type":
        return (
          <>
            <Label>{t("trackers.foodWater.mealType")}</Label>
            <Chips
              testID="edit-log-meal"
              options={EDIT_OPTIONS.food.meal_type}
              value={String(form.meal_type ?? "").toLowerCase()}
              label={(v) => t(`trackers.foodWater.mealTypes.${v}`)}
              onChange={set("meal_type")}
            />
          </>
        );
      case "food_name":
        return (
          <>
            <Label>{t("trackers.foodWater.foodNameLabel")}</Label>
            <TextInput
              testID="edit-log-food-name"
              accessibilityLabel={t("trackers.foodWater.foodNameLabel")}
              value={form.food_name}
              onChangeText={set("food_name")}
              maxLength={TEXT_MAX}
              placeholder={t("trackers.foodWater.foodNamePlaceholder")}
              placeholderTextColor={C.mutedBrown}
              style={inputStyle}
            />
          </>
        );
      case "amount":
        if (type === "poo") {
          return (
            <>
              <Label>{t("trackers.poo.amount")}</Label>
              <Chips
                testID="edit-log-amount"
                options={EDIT_OPTIONS.poo.amount}
                value={form.amount}
                label={(v) => t(`trackers.poo.size.${v}`)}
                onChange={set("amount")}
              />
            </>
          );
        }
        return (
          <>
            <Label>{t("trackers.foodWater.amount")}</Label>
            <TextInput
              testID="edit-log-amount"
              accessibilityLabel={t("trackers.foodWater.amount")}
              value={form.amount ?? ""}
              onChangeText={set("amount")}
              maxLength={TEXT_MAX}
              placeholder={t("trackers.foodWater.amountPlaceholder")}
              placeholderTextColor={C.mutedBrown}
              style={inputStyle}
            />
          </>
        );
      case "duration_minutes":
        return (
          <>
            <Label>{t("trackers.walk.durationLabel")}</Label>
            <TextInput
              testID="edit-log-duration"
              accessibilityLabel={t("trackers.walk.durationLabel")}
              value={form.duration_minutes}
              onChangeText={set("duration_minutes")}
              keyboardType="number-pad"
              style={inputStyle}
            />
          </>
        );
      case "distance":
        return (
          <>
            <Label>{t("trackers.walk.distanceLabel")}</Label>
            <TextInput
              testID="edit-log-distance"
              accessibilityLabel={t("trackers.walk.distanceLabel")}
              value={form.distance}
              onChangeText={set("distance")}
              keyboardType="decimal-pad"
              style={inputStyle}
            />
          </>
        );
      case "weight":
        return (
          <>
            <Label>{t("health.logEdit.weightLabel", { unit })}</Label>
            <TextInput
              testID="edit-log-weight"
              accessibilityLabel={t("health.logEdit.weightLabel", { unit })}
              value={form.weight}
              onChangeText={set("weight")}
              keyboardType="decimal-pad"
              style={inputStyle}
            />
          </>
        );
      case "number_of_episodes":
        return (
          <>
            <Label>{t("trackers.vomit.episodesLabel")}</Label>
            <TextInput
              testID="edit-log-episodes"
              accessibilityLabel={t("trackers.vomit.episodesLabel")}
              value={form.number_of_episodes}
              onChangeText={set("number_of_episodes")}
              keyboardType="number-pad"
              style={inputStyle}
            />
          </>
        );
      case "appearance":
        return (
          <>
            <Label>{t("trackers.vomit.appearanceLabel")}</Label>
            <Chips
              testID="edit-log-appearance"
              options={EDIT_OPTIONS.vomit.appearance}
              value={form.appearance}
              label={optionLabel("vomit.appearanceOptions")}
              onChange={set("appearance")}
            />
          </>
        );
      case "shape":
        return (
          <>
            <Label>{t("trackers.poo.shapeLabel")}</Label>
            <Chips
              testID="edit-log-shape"
              options={EDIT_OPTIONS.poo.shape}
              value={form.shape}
              label={optionLabel("poo.consistencyOptions")}
              onChange={set("shape")}
            />
          </>
        );
      case "color":
        return (
          <>
            <Label>{t(type === "pee" ? "trackers.pee.colorLabel" : "trackers.poo.colorLabel")}</Label>
            <Chips
              testID="edit-log-color"
              options={type === "pee" ? EDIT_OPTIONS.pee.color : EDIT_OPTIONS.poo.color}
              value={form.color}
              label={optionLabel(type === "pee" ? "pee.colorOptions" : "poo.colorOptions")}
              onChange={set("color")}
            />
          </>
        );
      case "volume":
        return (
          <>
            <Label>{t("trackers.pee.volume")}</Label>
            <Chips
              testID="edit-log-volume"
              options={EDIT_OPTIONS.pee.volume}
              value={form.volume}
              label={optionLabel("pee.volumeOptions")}
              onChange={set("volume")}
            />
          </>
        );
      case "blood":
        return (
          <>
            <Label>{t("trackers.poo.bloodLabel")}</Label>
            {yesNo("blood")}
          </>
        );
      case "mucus":
        return (
          <>
            <Label>{t("trackers.poo.mucusLabel")}</Label>
            {yesNo("mucus")}
          </>
        );
      default:
        return null;
    }
  };

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onClose}
      isDirty={isDirty}
      variant="sheet"
      backgroundColor={C.cream}
      contentContainerStyle={{ padding: 20, paddingBottom: 40 }}
      header={({ requestClose }) => (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            padding: 20,
            borderBottomWidth: 1,
            borderBottomColor: C.peach,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: "800", color: C.warmBrown, marginBottom: 4 }}>
              {t("health.logEdit.title")}
            </Text>
            <Text style={{ fontSize: 13, color: C.mutedBrown }}>{title}</Text>
          </View>
          <TouchableOpacity
            accessibilityLabel={t("common.close")}
            accessibilityRole="button"
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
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
      )}
    >
      <View style={{ marginBottom: 20 }}>
        <Label>{t("health.logEdit.whenLabel")}</Label>
        <View style={{ gap: 8 }}>
          <DateField
            testID="edit-log-date"
            value={form.when.date}
            maximumDate={new Date()}
            onChange={(date) => setForm((f) => ({ ...f, when: { ...f.when, date } }))}
          />
          <TimeField
            testID="edit-log-time"
            value={form.when.time}
            onChange={(time) => setForm((f) => ({ ...f, when: { ...f.when, time } }))}
          />
        </View>
      </View>

      <View style={{ marginBottom: 20 }}>
        <Label>{t("health.careNote.label")}</Label>
        <TextInput
          testID="edit-log-notes"
          accessibilityLabel={t("health.careNote.label")}
          value={form.notes}
          onChangeText={set("notes")}
          placeholder={t("health.careNote.placeholder")}
          placeholderTextColor={C.mutedBrown}
          multiline
          maxLength={2000}
          style={{ ...inputStyle, minHeight: 80, paddingVertical: 12, textAlignVertical: "top" }}
        />
      </View>

      {fields.map((k) => (
        <View key={k} style={{ marginBottom: 20 }}>
          {renderField(k)}
        </View>
      ))}

      <TouchableOpacity
        testID="edit-log-save"
        onPress={handleSave}
        disabled={saving}
        accessibilityRole="button"
        accessibilityState={{ disabled: saving, busy: saving }}
        style={{
          opacity: saving ? 0.6 : 1,
          backgroundColor: C.terracotta,
          borderRadius: 14,
          paddingVertical: 16,
          alignItems: "center",
          marginTop: 4,
        }}
      >
        <Text style={{ fontSize: 16, fontWeight: "700", color: "#FFF" }}>{t("health.logEdit.save")}</Text>
      </TouchableOpacity>
    </KeyboardSafeSheet>
  );
}
