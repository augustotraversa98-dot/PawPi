import React from "react";
import { View, Text, TextInput, TouchableOpacity } from "react-native";
import { useTranslation } from "react-i18next";
import { Check, Plus, X } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import DateField from "@/components/DateField";
import { formatDisplayDate } from "@/utils/canonicalDateTime";
import TimeField from "@/components/TimeField";
import {
  CHOICES,
  datedTodayInstead,
  fieldsFor,
  firstRingDay,
  isSupported,
  missingFields,
  periodDays,
  reminderDateProblem,
} from "@/utils/smartEntry/review";

// One proposed item on the Quick add review screen: tick, the owner's own words, and every field editable in place (native
// date and time pickers, never typed dates). Nothing here saves anything.

const inputStyle = [
  TYPE.body,
  {
    backgroundColor: MATERIALS.surface,
    borderRadius: RADIUS.control,
    borderWidth: 1,
    borderColor: MATERIALS.hairline,
    padding: SPACING.md,
    color: COLORS.warmBrown,
  },
];

function Chips({ id, field, value, options, onChange, disabled }) {
  const { t } = useTranslation();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm }}>
      {options.map((option) => {
        const selected = value === option;
        return (
          <TouchableOpacity
            key={option}
            testID={`${id}-${field}-${option}`}
            disabled={disabled}
            onPress={() => onChange(option)}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: SPACING.md,
              paddingVertical: SPACING.sm,
              borderRadius: RADIUS.chip,
              borderWidth: 1.5,
              borderColor: selected ? COLORS.coral : MATERIALS.hairline,
              backgroundColor: MATERIALS.surface,
            }}
          >
            {/* A tick as well as the colour. */}
            {selected && <Check size={14} color={COLORS.coral} />}
            <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: selected ? "800" : "600" }]}>
              {t(`smartEntry.choice.${field}.${option}`)}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// Which pet an item is about, when the owner talked about several. Names are the owner's own, so no translation.
function PetChips({ draft, pets, onChange, disabled }) {
  const { t } = useTranslation();
  return (
    <View style={{ gap: 4 }}>
      <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]}>{t("smartEntry.field.pet")}</Text>
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm }}>
        {pets.map((pet) => {
          const selected = draft.petId === pet.id;
          return (
            <TouchableOpacity
              key={pet.id}
              testID={`${draft.id}-pet-${pet.id}`}
              disabled={disabled}
              onPress={() => onChange(pet.id)}
              accessibilityRole="radio"
              accessibilityState={{ selected, disabled }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                minHeight: 44,
                paddingHorizontal: SPACING.md,
                borderRadius: RADIUS.chip,
                borderWidth: 1.5,
                borderColor: selected ? COLORS.coral : MATERIALS.hairline,
                backgroundColor: MATERIALS.surface,
              }}
            >
              {selected && <Check size={14} color={COLORS.coral} />}
              <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: selected ? "800" : "600" }]}>{pet.name}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

function Times({ id, value, onChange, disabled }) {
  const { t } = useTranslation();
  const times = Array.isArray(value) && value.length ? value : [""];
  return (
    <View style={{ gap: SPACING.sm }}>
      {times.map((time, index) => (
        <View key={index} style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
          <View style={{ flex: 1 }} pointerEvents={disabled ? "none" : "auto"}>
            <TimeField
              testID={`${id}-times-${index}`}
              value={time}
              onChange={(next) => onChange(times.map((v, i) => (i === index ? next : v)))}
              placeholder={t("smartEntry.field.times")}
            />
          </View>
          {times.length > 1 && !disabled && (
            <TouchableOpacity
              testID={`${id}-times-remove-${index}`}
              onPress={() => onChange(times.filter((_, i) => i !== index))}
              accessibilityRole="button"
              accessibilityLabel={t("smartEntry.removeTime")}
              hitSlop={10}
            >
              <X size={18} color={COLORS.mutedBrown} />
            </TouchableOpacity>
          )}
        </View>
      ))}
      {!disabled && times.length < 8 && (
        <TouchableOpacity
          testID={`${id}-times-add`}
          onPress={() => onChange([...times, ""])}
          accessibilityRole="button"
          style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
        >
          <Plus size={14} color={COLORS.coral} />
          <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "700" }]}>{t("smartEntry.addTime")}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

function Field({ draft, spec, onChange, disabled, today }) {
  const { t } = useTranslation();
  const [key, editor, extra = {}] = spec;
  const value = draft.fields[key];
  const label = t(`smartEntry.field.${key}`);
  const testID = `${draft.id}-${key}`;
  const asDate = (day) => {
    const [y, m, d] = day.split("-").map(Number);
    return new Date(y, m - 1, d);
  };
  // A dated reminder starts on a day it can still ring; a medication course may start today.
  const earliest = draft.type === "reminder" && draft.fields.care_type !== "medication" ? firstRingDay() : today;

  let control;
  if (editor === "date") {
    control = (
      <View pointerEvents={disabled ? "none" : "auto"}>
        <DateField
          testID={testID}
          value={value || ""}
          onChange={onChange}
          maximumDate={extra.past ? asDate(today) : undefined}
          minimumDate={extra.future ? asDate(earliest) : undefined}
        />
      </View>
    );
  } else if (editor === "time") {
    control = (
      <View pointerEvents={disabled ? "none" : "auto"}>
        <TimeField testID={testID} value={value || ""} onChange={onChange} />
      </View>
    );
  } else if (editor === "times") {
    control = <Times id={draft.id} value={value} onChange={onChange} disabled={disabled} />;
  } else if (editor === "choice") {
    control = (
      <Chips id={draft.id} field={key} value={value} options={extra.options || CHOICES[key]} onChange={onChange} disabled={disabled} />
    );
  } else {
    const numeric = editor === "weight" || editor === "decimal" ? "decimal-pad" : editor === "number" ? "number-pad" : "default";
    control = (
      <TextInput
        testID={testID}
        value={value === undefined || value === null ? "" : String(value)}
        onChangeText={onChange}
        editable={!disabled}
        keyboardType={numeric}
        multiline={editor === "long"}
        maxLength={editor === "long" ? 1000 : 120}
        accessibilityLabel={label}
        style={[inputStyle, editor === "long" && { minHeight: 56, textAlignVertical: "top" }]}
      />
    );
  }

  return (
    <View style={{ gap: 4 }}>
      <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]}>{label}</Text>
      {control}
    </View>
  );
}

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const weekdayKey = (day) => {
  const [y, m, d] = day.split("-").map(Number);
  return WEEKDAY_KEYS[new Date(y, m - 1, d).getDay()];
};

/** One field as a short line for the summary ("Fecha: 9 Dec 2026"), or null when it is empty. */
function summaryValue(t, key, editor, value) {
  if (value === undefined || value === null || String(value).trim() === "" || (Array.isArray(value) && value.length === 0)) return null;
  if (editor === "date") return formatDisplayDate(value);
  if (editor === "times") return value.filter(Boolean).join(", ");
  if (editor === "choice") return t(`smartEntry.choice.${key}.${value}`);
  return String(value);
}

export default function ReviewItemCard({
  draft,
  today,
  saved,
  failed,
  disabled,
  onToggle,
  onChangeField,
  pets = [],
  onChangePet,
  onSearch,
  onBookVet,
  compact = false,
}) {
  const { t } = useTranslation();
  const supported = isSupported(draft);
  const missing = supported ? missingFields(draft) : [];
  const dateProblem = supported ? reminderDateProblem(draft) : null;
  const locked = disabled || saved;
  const checked = saved || (draft.selected && missing.length === 0 && !draft.oneTime);
  const checkDisabled = locked || missing.length > 0 || !!draft.oneTime;
  const title = t(`smartEntry.type.${draft.type}`);
  const period = draft.type === "health_log" && !!draft.fields.end_date && !missing.includes("end_date") ? periodDays(draft.fields).length : 0;

  return (
    <View
      testID={`item-${draft.id}`}
      style={{
        backgroundColor: MATERIALS.surface,
        borderRadius: RADIUS.card,
        borderWidth: 1,
        borderColor: MATERIALS.hairline,
        borderStyle: draft.suggested ? "dashed" : "solid",
        padding: SPACING.lg,
        gap: SPACING.md,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md }}>
        {supported && (
          <TouchableOpacity
            testID={`check-${draft.id}`}
            onPress={() => onToggle(draft.id)}
            disabled={checkDisabled}
            accessibilityRole="checkbox"
            accessibilityState={{ checked, disabled: checkDisabled }}
            accessibilityLabel={t("smartEntry.include", { item: title })}
            hitSlop={10}
            style={{
              width: 26,
              height: 26,
              borderRadius: 8,
              borderWidth: 2,
              borderColor: checked ? COLORS.coral : COLORS.mutedBrown,
              backgroundColor: checked ? COLORS.coral : "transparent",
              alignItems: "center",
              justifyContent: "center",
              opacity: checkDisabled && !saved ? 0.4 : 1,
            }}
          >
            {checked && <Check size={16} color="#FFF" />}
          </TouchableOpacity>
        )}
        <Text style={[TYPE.headline, { flex: 1, color: COLORS.warmBrown, fontWeight: "800" }]}>{title}</Text>
        {saved && <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "800" }]}>{t("smartEntry.savedBadge")}</Text>}
        {failed && !saved && (
          <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "800" }]}>{t("smartEntry.failedBadge")}</Text>
        )}
      </View>

      {draft.suggested && (
        <Text testID={`suggested-${draft.id}`} style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "700" }]}>
          {t(draft.basis === "owner_said" ? "smartEntry.suggestedSaid" : "smartEntry.suggestedTypical")}
        </Text>
      )}
      {/* "Rabies vaccine in 6 months": the repeat is the typical one, not something the owner said. */}
      {!draft.suggested && draft.basis === "typical" && (
        <Text testID={`typical-${draft.id}`} style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "700" }]}>
          {t("smartEntry.typicalRepeat")}
        </Text>
      )}

      {!!draft.quote && <Text style={[TYPE.caption, { color: COLORS.mutedBrown, fontStyle: "italic" }]}>“{draft.quote}”</Text>}

      {!supported && draft.fields.reason !== "search" && (
        <Text style={[TYPE.body, { color: COLORS.warmBrown }]}>
          {t(draft.fields.reason === "one_time_reminder" ? "smartEntry.oneTimeReminder" : "smartEntry.unsupportedBody")}
        </Text>
      )}
      {/* Claude read a search here ("vets near me"): nothing to save, one tap runs it. */}
      {!supported && draft.fields.reason === "search" && (
        <View style={{ gap: SPACING.sm }}>
          <Text style={[TYPE.body, { color: COLORS.warmBrown }]}>{t("smartEntry.searchBody")}</Text>
          {!!onSearch && (
            <TouchableOpacity
              testID={`search-${draft.id}`}
              onPress={() => onSearch(draft.fields.query || draft.quote)}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={t("smartEntry.searchLabel", { query: draft.fields.query || draft.quote })}
              style={{
                alignSelf: "flex-start",
                minHeight: 44,
                justifyContent: "center",
                paddingHorizontal: SPACING.lg,
                borderRadius: RADIUS.chip,
                backgroundColor: COLORS.coral,
              }}
            >
              <Text style={[TYPE.subhead, { color: "#FFF", fontWeight: "800" }]}>{t("smartEntry.searchButton")}</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {supported && pets.length > 1 && (
        <PetChips draft={draft} pets={pets} disabled={locked} onChange={(petId) => onChangePet?.(draft.id, petId)} />
      )}

      {/* Talk mode: a short summary of what will be saved; the full form is one tap away. */}
      {supported && compact && (
        <Text testID={`summary-${draft.id}`} style={[TYPE.body, { color: COLORS.warmBrown }]}>
          {fieldsFor(draft.type, draft.fields)
            .map(([key, editor]) => {
              const shown = summaryValue(t, key, editor, draft.fields[key]);
              return shown ? `${t(`smartEntry.field.${key}`)}: ${shown}` : null;
            })
            .filter(Boolean)
            .join(" · ")}
        </Text>
      )}

      {/* The days picked in the follow-up ("el martes y el jueves"). */}
      {Array.isArray(draft.fields.days) && draft.fields.days.length > 1 && (
        <Text testID={`days-${draft.id}`} style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "700" }]}>
          {t("smartEntry.followUp.daysPicked", {
            days: draft.fields.days
              .map((day) => t("smartEntry.followUp.day", { weekday: t(`smartEntry.followUp.weekday.${weekdayKey(day)}`), day: Number(day.slice(8)) }))
              .join(", "),
          })}
        </Text>
      )}

      {supported &&
        !compact &&
        fieldsFor(draft.type, draft.fields).map((spec) => (
          <Field
            key={spec[0]}
            draft={draft}
            spec={spec}
            today={today}
            disabled={locked}
            onChange={(value) => onChangeField(draft.id, spec[0], value)}
          />
        ))}

      {draft.type === "reminder" && draft.fields.care_type === "vaccine" && (
        <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]}>{t("smartEntry.vaccineLead")}</Text>
      )}

      {!!draft.fields.timeframe?.from && !saved && (
        <Text testID={`timeframe-${draft.id}`} style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "700" }]}>
          {t("smartEntry.followUp.timeframeNote", {
            from: formatDisplayDate(draft.fields.timeframe.from),
            to: formatDisplayDate(draft.fields.timeframe.to),
          })}
        </Text>
      )}

      {draft.oneTime && !saved && (
        <Text testID={`one-time-${draft.id}`} style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
          {t("smartEntry.followUp.oneTimeNote")}
        </Text>
      )}

      {/* "Volver a dar dentro de 6 meses": offer to look for a vet visit (opens the search; nothing is booked). */}
      {draft.offer === "book_vet" && !!onBookVet && !saved && (
        <TouchableOpacity
          testID={`book-vet-${draft.id}`}
          onPress={onBookVet}
          disabled={disabled}
          accessibilityRole="button"
          style={{
            alignSelf: "flex-start",
            minHeight: 44,
            justifyContent: "center",
            paddingHorizontal: SPACING.lg,
            borderRadius: RADIUS.chip,
            borderWidth: 1.5,
            borderColor: COLORS.coral,
            backgroundColor: MATERIALS.surface,
          }}
        >
          <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "800" }]}>{t("smartEntry.followUp.bookVet")}</Text>
        </TouchableOpacity>
      )}

      {period > 1 && !saved && (
        <Text testID={`period-${draft.id}`} style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
          {t("smartEntry.periodNote", { count: period })}
        </Text>
      )}

      {supported && datedTodayInstead(draft, today) && !saved && (
        <Text testID={`today-notice-${draft.id}`} style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
          {t("smartEntry.datedToday")}
        </Text>
      )}

      {!!dateProblem && !saved && (
        <Text testID={`date-problem-${draft.id}`} style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
          {t(dateProblem === "too_soon" ? "smartEntry.reminderTooSoon" : "smartEntry.reminderTooFar")}
        </Text>
      )}

      {missing.length > 0 && !saved && (
        <Text testID={`missing-${draft.id}`} style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "700" }]}>
          {t("smartEntry.fillIn", { fields: missing.map((key) => t(`smartEntry.field.${key}`)).join(", ") })}
        </Text>
      )}
    </View>
  );
}
