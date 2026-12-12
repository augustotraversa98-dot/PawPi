// Onboarding, after the dog exists: "What's your focus?" → (Tracking) → (Health) → Recap.
// Activation-first: every quick-setup step creates REAL routines / records through the existing creation paths
// (utils/onboardingQuickSetup.js), every step and category can be skipped, and the recap only reports rows read back
// from the server. Social / Training are a signal only: no follow-up screen, nothing written.

import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Platform,
  KeyboardAvoidingView,
  ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import useKeyboardMetrics from "@/hooks/useKeyboardMetrics";
import DateField from "@/components/DateField";
import TimeField from "@/components/TimeField";
import { PressableScale } from "@/components/ui";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS, ELEVATION } from "@/constants/theme";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { getCadenceLabel } from "@/data/routinesData";
import { HEALTH_CHECKLIST, VACCINE_ITEM_IDS, checklistIdsFor } from "@/data/onboardingHealthChecklist";
import { speciesCan } from "@/constants/species";
import { speciesT } from "@/utils/speciesCopy";
import {
  FOCUS,
  FOCUS_OPTIONS,
  setupStepsFor,
  isPuppy,
  runTrackingSetup,
  runHealthChecklist,
  runClinicHistory,
  emptyCreated,
  mergeCreated,
  createdAnything,
  loadRecap,
  saveOnboardingFocus,
  interviewTopicsFor,
} from "@/utils/onboardingQuickSetup";

const FOCUS_ICONS = { health: "📋", tracking: "⏰", social: "📸", training: "🎾" };
const TRACKING_CATEGORIES = ["vet", "checks", "vaccines", "walks", "food"];
const TRACKING_ICONS = { vet: "🩺", checks: "✅", vaccines: "💉", walks: "🚶", food: "🍽️" };

// ---------------------------------------------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------------------------------------------

function Screen({ children, footer }) {
  const insets = useSafeAreaInsets();
  const { keyboardVisible } = useKeyboardMetrics();
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: COLORS.cream }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <View style={{ flex: 1, paddingTop: insets.top + SPACING.lg }}>
        <KeyboardAwareScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: SPACING.xxl, paddingBottom: SPACING.xxl }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </KeyboardAwareScrollView>
        <View
          style={{
            backgroundColor: COLORS.cream,
            paddingHorizontal: SPACING.xxl,
            paddingTop: SPACING.md,
            // The keyboard covers the home indicator: no gap between Continue and the keyboard.
            paddingBottom: (keyboardVisible ? 0 : insets.bottom) + SPACING.md,
            borderTopWidth: 1,
            borderTopColor: MATERIALS.hairline,
          }}
        >
          {footer}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

function Title({ children, subtitle }) {
  return (
    <View style={{ marginBottom: SPACING.xl }}>
      <Text style={[TYPE.title, { fontSize: 24, lineHeight: 30, fontWeight: "800", color: COLORS.warmBrown }]}>
        {children}
      </Text>
      {subtitle ? (
        <Text style={[TYPE.callout, { color: COLORS.mutedBrown, marginTop: SPACING.sm, lineHeight: 21 }]}>{subtitle}</Text>
      ) : null}
    </View>
  );
}

function PrimaryButton({ label, onPress, disabled, busy, testID }) {
  return (
    <PressableScale
      accessibilityRole="button"
      testID={testID}
      onPress={onPress}
      disabled={disabled || busy}
      style={{
        backgroundColor: disabled ? MATERIALS.surfaceSunken : COLORS.coral,
        borderRadius: RADIUS.control,
        height: 54,
        justifyContent: "center",
        alignItems: "center",
        shadowColor: COLORS.coral,
        ...(disabled ? ELEVATION.none : ELEVATION.sm),
      }}
    >
      {busy ? (
        <ActivityIndicator color="#FFF" />
      ) : (
        <Text style={[TYPE.headline, { color: disabled ? COLORS.mutedBrown : "#FFF" }]}>{label}</Text>
      )}
    </PressableScale>
  );
}

function LinkButton({ label, onPress, testID }) {
  return (
    <TouchableOpacity accessibilityRole="button" testID={testID} onPress={onPress} style={{ paddingVertical: 12, alignItems: "center" }}>
      <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "700", textDecorationLine: "underline" }]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function Chip({ label, selected, onPress, testID }) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityState={{ selected }}
      testID={testID}
      onPress={onPress}
      style={{
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderRadius: RADIUS.chip,
        borderWidth: 1.5,
        borderColor: selected ? COLORS.coral : MATERIALS.hairline,
        backgroundColor: selected ? COLORS.peach : MATERIALS.surface,
        marginRight: SPACING.sm,
        marginBottom: SPACING.sm,
      }}
    >
      <Text style={[TYPE.subhead, { color: selected ? COLORS.warmBrown : COLORS.mutedBrown, fontWeight: "700" }]}>{label}</Text>
    </TouchableOpacity>
  );
}

function Label({ children }) {
  return (
    <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, fontWeight: "700", marginTop: SPACING.md, marginBottom: 6 }]}>
      {children}
    </Text>
  );
}

const inputStyle = {
  backgroundColor: MATERIALS.surface,
  borderRadius: RADIUS.md,
  borderWidth: 1,
  borderColor: MATERIALS.hairline,
  paddingHorizontal: SPACING.md,
  paddingVertical: 12,
  color: COLORS.warmBrown,
  fontSize: 16,
};

function Field({ value, onChangeText, placeholder, testID, multiline, label }) {
  return (
    <TextInput
      testID={testID}
      accessibilityLabel={label}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={COLORS.mutedBrown}
      multiline={multiline}
      style={[inputStyle, multiline ? { minHeight: 60, textAlignVertical: "top" } : null]}
    />
  );
}

function CardBox({ children, highlighted, testID }) {
  return (
    <View
      testID={testID}
      style={{
        backgroundColor: MATERIALS.surface,
        borderRadius: RADIUS.card,
        borderWidth: 1.5,
        borderColor: highlighted ? COLORS.coral : MATERIALS.hairline,
        padding: SPACING.lg,
        marginBottom: SPACING.md,
      }}
    >
      {children}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Part 1 — focus
// ---------------------------------------------------------------------------------------------------------------

export function StepFocus({ dogName, onContinue, onSkip, species }) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState([]);
  const toggle = (key) => setSelected((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key]));
  return (
    <Screen
      footer={
        <>
          <PrimaryButton
            testID="focus-continue"
            label={t("onboardingSetup.continue")}
            disabled={selected.length === 0}
            onPress={() => onContinue(selected)}
          />
          <LinkButton testID="focus-skip" label={t("onboardingSetup.focus.skip")} onPress={onSkip} />
        </>
      }
    >
      <Title subtitle={t("onboardingSetup.focus.subtitle", { name: dogName })}>{t("onboardingSetup.focus.title")}</Title>
      {FOCUS_OPTIONS.filter((key) => key !== "training" || speciesCan(species, "training")).map((key) => {
        const on = selected.includes(key);
        return (
          <TouchableOpacity
            key={key}
            testID={`focus-${key}`}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            onPress={() => toggle(key)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: on ? COLORS.peach : MATERIALS.surface,
              borderRadius: RADIUS.card,
              borderWidth: 2,
              borderColor: on ? COLORS.coral : MATERIALS.hairline,
              padding: SPACING.lg,
              marginBottom: SPACING.md,
            }}
          >
            <Text style={{ fontSize: 28, marginRight: SPACING.md }}>{FOCUS_ICONS[key]}</Text>
            <View style={{ flex: 1 }}>
              <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>{speciesT(t, species, `onboardingSetup.focus.${key}.title`)}</Text>
              <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: 2, lineHeight: 18 }]}>
                {speciesT(t, species, `onboardingSetup.focus.${key}.subtitle`)}
              </Text>
            </View>
          </TouchableOpacity>
        );
      })}
    </Screen>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Vaccine & check checklist (Part 3b; also Tracking → Vaccines when Health was not picked)
// ---------------------------------------------------------------------------------------------------------------

export function HealthChecklist({ ids, entries, setEntries, puppy, species }) {
  const { t } = useTranslation();
  const today = getLocalPostDateString();
  const setEntry = (id, patch) => setEntries((e) => ({ ...e, [id]: { ...(e[id] || { state: "skip" }), ...patch } }));
  return (
    <View>
      {HEALTH_CHECKLIST.filter((d) => ids.includes(d.id)).map((def) => {
        const entry = entries[def.id] || { state: "skip" };
        const states = [
          ["skip", t("onboardingSetup.health.state.skip")],
          ["done", t("onboardingSetup.health.state.done")],
          ["todo", t("onboardingSetup.health.state.todo")],
        ];
        return (
          <CardBox key={def.id} highlighted={entry.state !== "skip"} testID={`checklist-${def.id}`}>
            <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" }}>
              <Text style={[TYPE.headline, { color: COLORS.warmBrown, flex: 1, marginRight: SPACING.sm }]}>
                {speciesT(t, species, `onboardingSetup.health.items.${def.id}.title`)}
              </Text>
              <View
                style={{
                  borderRadius: RADIUS.chip,
                  paddingHorizontal: 10,
                  paddingVertical: 3,
                  backgroundColor: def.legal ? COLORS.coral : COLORS.sand,
                }}
              >
                <Text
                  testID={`checklist-${def.id}-tag`}
                  style={[TYPE.caption, { fontWeight: "800", color: def.legal ? "#FFF" : COLORS.warmBrown }]}
                >
                  {def.legal ? t("onboardingSetup.health.tagLegal") : t("onboardingSetup.health.tagRecommended")}
                </Text>
              </View>
            </View>
            <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: 4, lineHeight: 18 }]}>
              {speciesT(t, species, `onboardingSetup.health.items.${def.id}.detail`)}
            </Text>
            {puppy && def.puppyNote ? (
              <Text testID={`checklist-${def.id}-puppy`} style={[TYPE.footnote, { color: COLORS.terracotta, marginTop: 6, lineHeight: 18 }]}>
                {speciesT(t, species, "onboardingSetup.health.puppyNote")}
              </Text>
            ) : null}
            <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: SPACING.md }}>
              {states.map(([state, label]) => (
                <Chip
                  key={state}
                  testID={`checklist-${def.id}-${state}`}
                  label={label}
                  selected={entry.state === state}
                  onPress={() => setEntry(def.id, { state })}
                />
              ))}
            </View>
            {entry.state === "done" ? (
              <View>
                <Label>{t("onboardingSetup.health.whenLabel")}</Label>
                <DateField
                  testID={`checklist-${def.id}-date`}
                  value={entry.date || ""}
                  onChange={(date) => setEntry(def.id, { date })}
                  maximumDate={today}
                  placeholder={t("onboardingSetup.health.pickDate")}
                />
              </View>
            ) : null}
            {entry.state === "todo" ? (
              <Text style={[TYPE.footnote, { color: COLORS.sageDark, marginTop: 4 }]}>{t("onboardingSetup.health.todoHint")}</Text>
            ) : null}
          </CardBox>
        );
      })}
    </View>
  );
}

const missingDates = (entries, ids) => ids.some((id) => entries[id]?.state === "done" && !entries[id]?.date);

// ---------------------------------------------------------------------------------------------------------------
// Part 2 — Tracking
// ---------------------------------------------------------------------------------------------------------------

function defaultTracking(t) {
  return {
    vet: { on: false, date: "", time: "10:00", clinic: "", reason: "" },
    checks: { on: false, frequency: "weekly", time: "09:00" },
    vaccines: { on: false },
    walks: {
      on: false,
      frequency: "daily",
      walks: [
        { name: t("walkRoutine.morningWalk"), time: "07:30" },
        { name: t("walkRoutine.eveningWalk"), time: "18:30" },
      ],
    },
    food: {
      on: false,
      meals: [
        { name: t("walkRoutine.breakfast"), time: "08:00" },
        { name: t("walkRoutine.dinner"), time: "19:00" },
      ],
    },
  };
}

export function StepTracking({ dogName, pet, healthNext, run, onDone }) {
  const { t } = useTranslation();
  const [tracking, setTracking] = useState(() => defaultTracking(t));
  const [vaccineEntries, setVaccineEntries] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const puppy = useMemo(() => isPuppy(pet), [pet]);
  // Species (0178): no walk routine for a pet without walks; vaccines only where the checklist has some.
  const vaccineIds = checklistIdsFor(pet?.species, VACCINE_ITEM_IDS);
  const categories = TRACKING_CATEGORIES.filter(
    (c) => (c !== "walks" || speciesCan(pet?.species, "walks")) && (c !== "vaccines" || vaccineIds.length > 0),
  );
  const set = (cat, patch) => setTracking((s) => ({ ...s, [cat]: { ...s[cat], ...patch } }));

  const anyOn = categories.some((c) => tracking[c].on);
  const vaccinesInline = tracking.vaccines.on && !healthNext;
  const vetMissingDate = tracking.vet.on && !tracking.vet.date;
  const vaccineMissingDate = vaccinesInline && missingDates(vaccineEntries, vaccineIds);
  const validation = vetMissingDate
    ? t("onboardingSetup.tracking.vet.dateRequired")
    : vaccineMissingDate
      ? t("onboardingSetup.health.dateRequired")
      : "";

  const save = async () => {
    if (validation) return;
    setBusy(true);
    setError("");
    try {
      const created = await run(tracking, vaccinesInline ? vaccineEntries : null);
      if (created.failed > 0 && !createdAnything(created)) {
        setError(t("onboardingSetup.saveFailed"));
        return;
      }
      onDone(created, { vaccinesChosen: tracking.vaccines.on });
    } finally {
      setBusy(false);
    }
  };

  const walkCount = tracking.walks.walks.length;
  const setWalkCount = (n) => {
    const presets = {
      1: [{ name: t("walkRoutine.walkName"), time: "12:00" }],
      2: [
        { name: t("walkRoutine.morningWalk"), time: "07:30" },
        { name: t("walkRoutine.eveningWalk"), time: "18:30" },
      ],
      3: [
        { name: t("walkRoutine.morningWalk"), time: "07:30" },
        { name: t("walkRoutine.walkName"), time: "13:00" },
        { name: t("walkRoutine.eveningWalk"), time: "19:00" },
      ],
    };
    set("walks", { walks: presets[n] });
  };

  const renderForm = (cat) => {
    switch (cat) {
      case "vet":
        return (
          <View>
            <Label>{t("onboardingSetup.tracking.vet.date")}</Label>
            <DateField
              testID="tracking-vet-date"
              value={tracking.vet.date}
              onChange={(date) => set("vet", { date })}
              minimumDate={getLocalPostDateString()}
              placeholder={t("onboardingSetup.health.pickDate")}
            />
            <Label>{t("onboardingSetup.tracking.vet.time")}</Label>
            <TimeField value={tracking.vet.time} onChange={(time) => set("vet", { time })} />
            <Label>{t("onboardingSetup.tracking.vet.clinic")}</Label>
            <Field
              testID="tracking-vet-clinic" label={t("onboardingSetup.tracking.vet.clinic")}
              value={tracking.vet.clinic}
              onChangeText={(clinic) => set("vet", { clinic })}
              placeholder={t("onboardingSetup.tracking.vet.clinicPlaceholder")}
            />
            <Label>{t("onboardingSetup.tracking.vet.reason")}</Label>
            <Field
              testID="tracking-vet-reason" label={t("onboardingSetup.tracking.vet.reason")}
              value={tracking.vet.reason}
              onChangeText={(reason) => set("vet", { reason })}
              placeholder={t("onboardingSetup.tracking.vet.reasonPlaceholder")}
            />
          </View>
        );
      case "checks":
        return (
          <View>
            <Label>{t("onboardingSetup.tracking.checks.howOften")}</Label>
            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
              {["weekly", "monthly"].map((f) => (
                <Chip key={f} label={t(`onboardingSetup.tracking.checks.${f}`)} selected={tracking.checks.frequency === f} onPress={() => set("checks", { frequency: f })} />
              ))}
            </View>
            <Label>{t("onboardingSetup.tracking.time")}</Label>
            <TimeField value={tracking.checks.time} onChange={(time) => set("checks", { time })} />
          </View>
        );
      case "vaccines":
        return healthNext ? (
          <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: SPACING.sm, lineHeight: 18 }]}>
            {t("onboardingSetup.tracking.vaccines.handoff", { name: dogName })}
          </Text>
        ) : (
          <View style={{ marginTop: SPACING.md }}>
            <HealthChecklist ids={vaccineIds} entries={vaccineEntries} setEntries={setVaccineEntries} puppy={puppy} species={pet?.species} />
          </View>
        );
      case "walks":
        return (
          <View>
            <Label>{t("onboardingSetup.tracking.walks.perDay")}</Label>
            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
              {[1, 2, 3].map((n) => (
                <Chip key={n} testID={`tracking-walks-${n}`} label={String(n)} selected={walkCount === n} onPress={() => setWalkCount(n)} />
              ))}
            </View>
            <Label>{t("onboardingSetup.tracking.walks.howOften")}</Label>
            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
              {["daily", "weekdays", "weekends"].map((f) => (
                <Chip key={f} label={t(`onboardingSetup.tracking.walks.${f}`)} selected={tracking.walks.frequency === f} onPress={() => set("walks", { frequency: f })} />
              ))}
            </View>
            {tracking.walks.walks.map((w, i) => (
              <View key={i}>
                <Label>{w.name}</Label>
                <TimeField
                  value={w.time}
                  onChange={(time) => set("walks", { walks: tracking.walks.walks.map((x, j) => (j === i ? { ...x, time } : x)) })}
                />
              </View>
            ))}
          </View>
        );
      case "food":
        return (
          <View>
            {tracking.food.meals.map((m, i) => (
              <View key={i} style={{ marginTop: SPACING.sm }}>
                <Label>{t("onboardingSetup.tracking.food.meal", { n: i + 1 })}</Label>
                <Field
                  testID={`tracking-food-name-${i}`} label={t("onboardingSetup.tracking.food.meal", { n: i + 1 })}
                  value={m.name}
                  onChangeText={(name) => set("food", { meals: tracking.food.meals.map((x, j) => (j === i ? { ...x, name } : x)) })}
                  placeholder={t("onboardingSetup.tracking.food.namePlaceholder")}
                />
                <View style={{ height: SPACING.sm }} />
                <TimeField
                  value={m.time}
                  onChange={(time) => set("food", { meals: tracking.food.meals.map((x, j) => (j === i ? { ...x, time } : x)) })}
                />
                {tracking.food.meals.length > 1 ? (
                  <LinkButton
                    label={t("onboardingSetup.tracking.food.remove")}
                    onPress={() => set("food", { meals: tracking.food.meals.filter((_, j) => j !== i) })}
                  />
                ) : null}
              </View>
            ))}
            {tracking.food.meals.length < 3 ? (
              <LinkButton
                label={t("onboardingSetup.tracking.food.add")}
                onPress={() => set("food", { meals: [...tracking.food.meals, { name: t("walkRoutine.mealName"), time: "13:00" }] })}
              />
            ) : null}
          </View>
        );
      default:
        return null;
    }
  };

  return (
    <Screen
      footer={
        <>
          {validation ? (
            <Text style={[TYPE.callout, { color: COLORS.coral, fontWeight: "700", textAlign: "center", marginBottom: SPACING.sm }]}>
              {validation}
            </Text>
          ) : error ? (
            <Text style={[TYPE.callout, { color: COLORS.coral, fontWeight: "700", textAlign: "center", marginBottom: SPACING.sm }]}>
              {error}
            </Text>
          ) : null}
          <PrimaryButton
            testID="tracking-save"
            label={anyOn ? t("onboardingSetup.saveContinue") : t("onboardingSetup.continue")}
            disabled={!!validation}
            busy={busy}
            onPress={anyOn ? save : () => onDone(emptyCreated(), { vaccinesChosen: false })}
          />
          <LinkButton testID="tracking-skip" label={t("onboardingSetup.tracking.skipAll")} onPress={() => onDone(emptyCreated(), { vaccinesChosen: false })} />
        </>
      }
    >
      <Title subtitle={t("onboardingSetup.tracking.subtitle", { name: dogName })}>{t("onboardingSetup.tracking.title")}</Title>
      {categories.map((cat) => {
        const on = tracking[cat].on;
        return (
          <CardBox key={cat} highlighted={on} testID={`tracking-${cat}`}>
            <TouchableOpacity
              testID={`tracking-${cat}-toggle`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              onPress={() => set(cat, { on: !on })}
              style={{ flexDirection: "row", alignItems: "center" }}
            >
              <Text style={{ fontSize: 24, marginRight: SPACING.md }}>{TRACKING_ICONS[cat]}</Text>
              <View style={{ flex: 1 }}>
                <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>{t(`onboardingSetup.tracking.${cat}.title`)}</Text>
                <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: 2 }]}>{t(`onboardingSetup.tracking.${cat}.subtitle`)}</Text>
              </View>
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  borderWidth: 2,
                  borderColor: on ? COLORS.coral : MATERIALS.hairline,
                  backgroundColor: on ? COLORS.coral : "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {on ? <Text style={{ color: "#FFF", fontWeight: "900" }}>✓</Text> : null}
              </View>
            </TouchableOpacity>
            {on ? (
              <View>
                {renderForm(cat)}
                <LinkButton
                  testID={`tracking-${cat}-skip`}
                  label={t("onboardingSetup.tracking.skipOne")}
                  onPress={() => set(cat, { on: false })}
                />
              </View>
            ) : null}
          </CardBox>
        );
      })}
    </Screen>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Part 3 — Health
// ---------------------------------------------------------------------------------------------------------------

export function StepHealth({ dogName, pet, run, onDone }) {
  const { t } = useTranslation();
  const [clinicOpen, setClinicOpen] = useState(false);
  const [clinic, setClinic] = useState({ conditions: "", allergies: "", medications: "" });
  const [entries, setEntries] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const puppy = useMemo(() => isPuppy(pet), [pet]);
  const ids = checklistIdsFor(pet?.species, HEALTH_CHECKLIST.map((d) => d.id));

  const clinicFilled = clinicOpen && Object.values(clinic).some((v) => v.trim());
  const anyItem = ids.some((id) => ["done", "todo"].includes(entries[id]?.state));
  const validation = missingDates(entries, ids) ? t("onboardingSetup.health.dateRequired") : "";

  const save = async () => {
    if (validation) return;
    setBusy(true);
    setError("");
    try {
      const created = await run(clinicFilled ? clinic : null, entries);
      if (created.failed > 0 && !createdAnything(created)) {
        setError(t("onboardingSetup.saveFailed"));
        return;
      }
      onDone(created);
    } finally {
      setBusy(false);
    }
  };

  const setField = (key) => (v) => setClinic((c) => ({ ...c, [key]: v }));

  return (
    <Screen
      footer={
        <>
          {validation || error ? (
            <Text style={[TYPE.callout, { color: COLORS.coral, fontWeight: "700", textAlign: "center", marginBottom: SPACING.sm }]}>
              {validation || error}
            </Text>
          ) : null}
          <PrimaryButton
            testID="health-save"
            label={anyItem || clinicFilled ? t("onboardingSetup.saveContinue") : t("onboardingSetup.continue")}
            disabled={!!validation}
            busy={busy}
            onPress={anyItem || clinicFilled ? save : () => onDone(emptyCreated())}
          />
          <LinkButton testID="health-skip" label={t("onboardingSetup.health.skipAll")} onPress={() => onDone(emptyCreated())} />
        </>
      }
    >
      <Title subtitle={t("onboardingSetup.health.intro", { name: dogName })}>{speciesT(t, pet?.species, "onboardingSetup.health.title")}</Title>

      {/* 3a — quick clinic history (optional) */}
      <CardBox highlighted={clinicOpen} testID="health-clinic">
        <TouchableOpacity testID="health-clinic-toggle" accessibilityRole="button" onPress={() => setClinicOpen((o) => !o)}>
          <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>{t("onboardingSetup.health.clinic.title")}</Text>
          <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: 2 }]}>{t("onboardingSetup.health.clinic.subtitle")}</Text>
        </TouchableOpacity>
        {clinicOpen ? (
          <View>
            <Label>{t("onboardingSetup.health.clinic.conditions")}</Label>
            <Field testID="health-conditions" label={t("onboardingSetup.health.clinic.conditions")} value={clinic.conditions} onChangeText={setField("conditions")} placeholder={t("onboardingSetup.health.clinic.conditionsPlaceholder")} />
            <Label>{t("onboardingSetup.health.clinic.allergies")}</Label>
            <Field testID="health-allergies" label={t("onboardingSetup.health.clinic.allergies")} value={clinic.allergies} onChangeText={setField("allergies")} placeholder={t("onboardingSetup.health.clinic.allergiesPlaceholder")} />
            <Label>{t("onboardingSetup.health.clinic.medications")}</Label>
            <Field testID="health-medications" label={t("onboardingSetup.health.clinic.medications")} value={clinic.medications} onChangeText={setField("medications")} placeholder={t("onboardingSetup.health.clinic.medicationsPlaceholder")} />
            <Text style={[TYPE.caption, { color: COLORS.mutedBrown, marginTop: 6 }]}>{t("onboardingSetup.health.clinic.hint")}</Text>
            <LinkButton
              testID="health-clinic-skip"
              label={t("onboardingSetup.health.clinic.skip")}
              onPress={() => {
                setClinic({ conditions: "", allergies: "", medications: "" });
                setClinicOpen(false);
              }}
            />
          </View>
        ) : null}
      </CardBox>

      {/* 3b — vaccine & check checklist */}
      <Text style={[TYPE.title2, { color: COLORS.warmBrown, fontWeight: "800", marginTop: SPACING.md }]}>
        {t("onboardingSetup.health.checklistTitle")}
      </Text>
      <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: 4, marginBottom: SPACING.md, lineHeight: 18 }]}>
        {t("onboardingSetup.health.checklistSubtitle")}
      </Text>
      <HealthChecklist ids={ids} entries={entries} setEntries={setEntries} puppy={puppy} species={pet?.species} />
    </Screen>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Part 4 — Recap
// ---------------------------------------------------------------------------------------------------------------

export function StepRecap({ dogName, created, petId, welcome, onSeeReminders, onGoToApp, fetchImpl }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const hasCreated = createdAnything(created);
  const [recap, setRecap] = useState(undefined); // undefined = loading, null = could not read back
  useEffect(() => {
    if (!hasCreated) return;
    let alive = true;
    loadRecap(created, { petId, fetchImpl }).then((r) => alive && setRecap(r));
    return () => {
      alive = false;
    };
  }, [hasCreated, created, petId, fetchImpl]);

  const groupLine = (g) => {
    const label = t(`onboardingSetup.recap.category.${g.category}`);
    if (g.category === "checks") {
      const cadences = g.cadences.map((c) => getCadenceLabel(c)).join(", ");
      return { label, detail: cadences };
    }
    return { label, detail: g.names.join(", ") };
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream, paddingTop: insets.top + SPACING.xxl, paddingBottom: insets.bottom + SPACING.lg }}>
      <KeyboardAwareScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: SPACING.xxl, paddingBottom: SPACING.xl }}>
        <Text style={{ fontSize: 72, textAlign: "center", marginBottom: SPACING.lg }}>🎉</Text>
        <Text
          testID="recap-title"
          style={[TYPE.largeTitle, { fontSize: 32, fontWeight: "900", color: COLORS.warmBrown, textAlign: "center", letterSpacing: -0.5 }]}
        >
          {hasCreated ? t("onboardingSetup.recap.title", { name: dogName }) : t("onboardingSetup.recap.zeroTitle", { name: dogName })}
        </Text>

        {welcome?.streak ? (
          <View style={{ backgroundColor: COLORS.peach, borderRadius: RADIUS.control, padding: SPACING.lg, marginTop: SPACING.lg, alignItems: "center" }}>
            <Text style={[TYPE.headline, { fontWeight: "800", color: COLORS.terracotta }]}>{t("onboarding.streakStarted", { name: dogName })}</Text>
            <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, textAlign: "center", marginTop: 4 }]}>{t("onboarding.welcomePaw", { name: dogName })}</Text>
          </View>
        ) : null}


        {!hasCreated ? (
          <Text testID="recap-zero" style={[TYPE.body, { color: COLORS.mutedBrown, textAlign: "center", marginTop: SPACING.lg, lineHeight: 24 }]}>
            {t("onboardingSetup.recap.zeroBody")}
          </Text>
        ) : recap === undefined ? (
          <ActivityIndicator style={{ marginTop: SPACING.xl }} color={COLORS.coral} />
        ) : recap === null ? (
          <Text testID="recap-unverified" style={[TYPE.body, { color: COLORS.mutedBrown, textAlign: "center", marginTop: SPACING.lg, lineHeight: 24 }]}>
            {t("onboardingSetup.recap.unverified")}
          </Text>
        ) : (
          <View testID="recap-summary" style={{ marginTop: SPACING.xl }}>
            {recap.groups.length > 0 ? (
              <CardBox>
                <Text testID="recap-reminders-count" style={[TYPE.headline, { color: COLORS.warmBrown, marginBottom: SPACING.sm }]}>
                  {t("onboardingSetup.recap.remindersCount", { count: recap.groups.reduce((n, g) => n + (g.cadences ? g.cadences.length : g.names.length), 0) })}
                </Text>
                {recap.groups.map((g, i) => {
                  const { label, detail } = groupLine(g);
                  return (
                    <Text key={i} testID={`recap-group-${g.category}`} style={[TYPE.callout, { color: COLORS.warmBrown, marginTop: 4, lineHeight: 21 }]}>
                      <Text style={{ fontWeight: "800" }}>{label}</Text>
                      {detail ? ` · ${detail}` : ""}
                    </Text>
                  );
                })}
              </CardBox>
            ) : null}
            {recap.doneCount > 0 ? (
              <CardBox>
                <Text testID="recap-done" style={[TYPE.callout, { color: COLORS.warmBrown }]}>
                  ✅ {t("onboardingSetup.recap.done", { count: recap.doneCount })}
                </Text>
              </CardBox>
            ) : null}
            {recap.awaitingCount > 0 ? (
              <CardBox>
                <Text testID="recap-awaiting" style={[TYPE.callout, { color: COLORS.warmBrown }]}>
                  ⏳ {t("onboardingSetup.recap.awaiting", { count: recap.awaitingCount })}
                </Text>
              </CardBox>
            ) : null}
            {recap.historyCount > 0 ? (
              <CardBox>
                <Text testID="recap-history" style={[TYPE.callout, { color: COLORS.warmBrown }]}>
                  📋 {t("onboardingSetup.recap.history", { count: recap.historyCount })}
                </Text>
              </CardBox>
            ) : null}
            {created.failed > 0 ? (
              <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, textAlign: "center", marginTop: SPACING.sm }]}>
                {t("onboardingSetup.recap.someFailed")}
              </Text>
            ) : null}
          </View>
        )}
      </KeyboardAwareScrollView>

      <View style={{ paddingHorizontal: SPACING.xxl }}>
        {hasCreated ? (
          <>
            <PrimaryButton testID="recap-see-reminders" label={t("onboardingSetup.recap.seeReminders", { name: dogName })} onPress={onSeeReminders} />
            <LinkButton testID="recap-go-app" label={t("onboardingSetup.recap.goToApp")} onPress={onGoToApp} />
          </>
        ) : (
          <PrimaryButton testID="recap-go-app" label={t("onboardingSetup.recap.goToApp")} onPress={onGoToApp} />
        )}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The flow
// ---------------------------------------------------------------------------------------------------------------

/**
 * pet: the dog just created ({ id, name, birthday, age_years, age_months, … }).
 * addRoutine: routinesStore.addRoutine. onSeeReminders / onGoToApp: navigation after the recap.
 */
// ---------------------------------------------------------------------------------------------------------------
// First interview by voice: offered right after the focus screen when the owner picked Health or Tracking (and Quick add
// is on for them). Says how it works before anything is recorded; "tap through it" keeps the manual steps.
// ---------------------------------------------------------------------------------------------------------------

export function StepInterview({ dogName, focus, species, onTalk, onByHand }) {
  const { t } = useTranslation();
  // Dogs and cats get the vaccine questions, so the owner hears up front which one the law requires.
  const vaccines = checklistIdsFor(species, VACCINE_ITEM_IDS).length > 0;
  const points = [
    t("onboardingSetup.interview.point1", { name: dogName }),
    ...(vaccines ? [t("onboardingSetup.interview.pointLaw")] : []),
    t("onboardingSetup.interview.point2"),
    t("onboardingSetup.interview.point3"),
  ];
  return (
    <Screen
      footer={
        <>
          <PrimaryButton testID="interview-start" label={t("onboardingSetup.interview.start")} onPress={onTalk} />
          <LinkButton testID="interview-by-hand" label={t("onboardingSetup.interview.byHand")} onPress={onByHand} />
        </>
      }
    >
      <Title subtitle={t(focus.includes(FOCUS.HEALTH) ? "onboardingSetup.interview.subtitleHealth" : "onboardingSetup.interview.subtitleTracking", { name: dogName })}>
        {t("onboardingSetup.interview.title", { name: dogName })}
      </Title>
      <CardBox testID="interview-how">
        <Text style={[TYPE.headline, { fontWeight: "800", color: COLORS.warmBrown, marginBottom: SPACING.sm }]}>
          {t("onboardingSetup.interview.howTitle")}
        </Text>
        {points.map((line, i) => (
          <Text key={i} style={[TYPE.callout, { color: COLORS.warmBrown, lineHeight: 22, marginTop: i ? SPACING.sm : 0 }]}>
            {`• ${line}`}
          </Text>
        ))}
      </CardBox>
    </Screen>
  );
}

export default function QuickSetupFlow({ pet, dogName, welcome, addRoutine, fetchImpl = fetch, onSeeReminders, onGoToApp, onTalkToLog }) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState("focus");
  const [steps, setSteps] = useState([]);
  const [focus, setFocus] = useState([]);
  const [created, setCreated] = useState(emptyCreated());
  const ctx = { petId: pet.id, species: pet.species, t, addRoutine, fetchImpl };

  const advance = (fromSteps, current) => {
    const i = fromSteps.indexOf(current);
    setPhase(fromSteps[i + 1] || "recap");
  };

  if (phase === "focus") {
    return (
      <StepFocus
        species={pet?.species}
        dogName={dogName}
        onSkip={() => setPhase("recap")}
        onContinue={(focus) => {
          // Remember the picks on the owner's profile (not awaited: onboarding never waits on it). Skip saves nothing.
          saveOnboardingFocus(focus, fetchImpl);
          const next = setupStepsFor(focus);
          setSteps(next);
          setFocus(focus);
          // Health or Tracking picked: offer the first interview by voice before the manual steps.
          setPhase(next.length > 0 && onTalkToLog ? "interview" : next[0] || "recap");
        }}
      />
    );
  }
  if (phase === "interview") {
    return (
      <StepInterview
        dogName={dogName}
        focus={focus}
        species={pet?.species}
        onTalk={() => onTalkToLog(interviewTopicsFor(focus))}
        onByHand={() => setPhase(steps[0] || "recap")}
      />
    );
  }
  if (phase === "tracking") {
    return (
      <StepTracking
        dogName={dogName}
        pet={pet}
        healthNext={steps.includes(FOCUS.HEALTH)}
        run={async (tracking, vaccineEntries) => {
          const a = await runTrackingSetup(tracking, ctx);
          const b = vaccineEntries ? await runHealthChecklist(vaccineEntries, { ...ctx, ids: checklistIdsFor(pet?.species, VACCINE_ITEM_IDS) }) : emptyCreated();
          return mergeCreated(a, b);
        }}
        onDone={(c) => {
          setCreated((prev) => mergeCreated(prev, c));
          advance(steps, "tracking");
        }}
      />
    );
  }
  if (phase === "health") {
    return (
      <StepHealth
        dogName={dogName}
        pet={pet}
        run={async (clinic, entries) => {
          const a = clinic ? await runClinicHistory(clinic, ctx) : emptyCreated();
          const b = await runHealthChecklist(entries, ctx);
          return mergeCreated(a, b);
        }}
        onDone={(c) => {
          setCreated((prev) => mergeCreated(prev, c));
          advance(steps, "health");
        }}
      />
    );
  }
  return (
    <StepRecap
      dogName={dogName}
      created={created}
      petId={pet.id}
      welcome={welcome}
      fetchImpl={fetchImpl}
      onSeeReminders={onSeeReminders}
      onGoToApp={onGoToApp}
    />
  );
}
