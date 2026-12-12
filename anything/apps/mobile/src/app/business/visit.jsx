import React, { useCallback, useMemo, useState } from "react";
import { View, Text, ActivityIndicator, Alert } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Mic, Pause, Play, Square, FileText, ChevronRight, PencilLine } from "lucide-react-native";
import { COLORS, MATERIALS, SPACING, TYPE } from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import VisitPatientSheet from "@/components/Business/VisitPatientSheet";
import { useActiveProvider } from "@/hooks/useActiveProvider";
import { useCreateVisit, useVisitOverview } from "@/hooks/useVisitSummaries";
import { useVisitRecorder } from "@/hooks/useVisitRecorder";
import { formatLocalDate } from "@/utils/localeDateTime";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { goBackOr } from "@/utils/navigationBack";

// Vet Voice — "Grabar consulta". Built for a vet in the exam room (and for a 60-year-old's eyes): one huge button, big
// type, few choices. Tap → the recording starts at once and "Which patient is it?" opens over it (today's appointments,
// or walk-in / new / other); the vet can also choose later. "Terminar consulta" → Claude writes the summary and the
// editor opens. Below the button: the drafts and recent summaries.

const BIG = 19;

export function clock(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

/** The patient the vet picked → the create body. */
export function patientBody(patient) {
  if (!patient) return {};
  if (patient.kind === "booking") return { appointment_id: patient.appointment_id };
  if (patient.kind === "entry") return { calendar_entry_id: patient.calendar_entry_id };
  if (patient.kind === "walkin") {
    const out = {};
    for (const key of ["pet_name", "pet_species", "client_name", "client_email"]) {
      if (patient[key]) out[key] = patient[key];
    }
    return out;
  }
  return {};
}

function StatusChip({ label, color }) {
  return (
    <View style={{ borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: color + "22" }}>
      <Text style={{ fontSize: 14, fontWeight: "800", color }}>{label}</Text>
    </View>
  );
}

function SummaryRow({ item, onPress, t }) {
  const date = item.visit_date ? formatLocalDate(`${item.visit_date}T12:00:00`, { day: "numeric", month: "long", year: undefined }) : "";
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      testID={`visit-summary-${item.id}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: SPACING.md,
        backgroundColor: COLORS.card,
        borderRadius: 18,
        borderWidth: 1.5,
        borderColor: item.status === "draft" ? COLORS.coral : COLORS.peach,
        padding: SPACING.lg,
        marginBottom: SPACING.md,
      }}
    >
      <FileText size={26} color={COLORS.coral} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 20, fontWeight: "800", color: COLORS.warmBrown }} numberOfLines={1}>
          {item.pet_name || t("vetVisit.unnamedPatient")}
        </Text>
        <Text style={{ fontSize: 16, color: COLORS.mutedBrown }} numberOfLines={1}>
          {[date, item.client_name].filter(Boolean).join(" · ")}
        </Text>
        <View style={{ flexDirection: "row", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
          {item.status === "draft" ? <StatusChip label={t("vetVisit.draft")} color={COLORS.coral} /> : null}
          {item.shared_at ? <StatusChip label={t("vetVisit.onRecord")} color={COLORS.sageDark} /> : null}
          {item.emailed_at ? <StatusChip label={t("vetVisit.emailed")} color={COLORS.sageDark} /> : null}
        </View>
      </View>
      <ChevronRight size={22} color={COLORS.mutedBrown} />
    </PressableScale>
  );
}

export default function VisitRecordScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const language = String(i18n?.language || "es").startsWith("en") ? "en" : "es";
  const { activeProvider } = useActiveProvider();
  const providerId = activeProvider?.id;
  const overview = useVisitOverview(providerId);
  const data = overview.data;
  const createVisit = useCreateVisit(providerId);
  const recorder = useVisitRecorder({ providerId });
  const [patient, setPatient] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const today = data?.today ?? [];
  const keyterms = useMemo(() => today.map((p) => p.pet_name).filter(Boolean).slice(0, 10), [today]);
  const unavailable = data && data.available === false;
  const canRecord = !!data?.live && !unavailable;

  const openSummary = useCallback(
    (id) => router.push({ pathname: "/business/visit-summary", params: { id: String(id) } }),
    [router],
  );

  const onStart = useCallback(async () => {
    setPatient(null);
    // Recording and the patient question start together: the consultation does not wait for the phone.
    setPickerOpen(true);
    const ok = await recorder.start({ language, keyterms });
    if (!ok) setPickerOpen(false);
  }, [recorder, language, keyterms]);

  const save = useCallback(
    async (transcript) => {
      setSaving(true);
      try {
        const answer = await createVisit.mutateAsync({ transcript, language, ...patientBody(patient) });
        setPatient(null);
        if (answer?.summary?.id) openSummary(answer.summary.id);
      } catch (e) {
        Alert.alert(
          t("vetVisit.editor.errorTitle"),
          e?.code === "visit_summaries_unavailable" ? t("vetVisit.problem.notSwitchedOn") : friendlyErrorMessage(e, "vetVisit.problem.saveFailed"),
        );
      } finally {
        setSaving(false);
      }
    },
    [createVisit, language, patient, openSummary, t],
  );

  const onFinish = useCallback(async () => {
    const { text } = await recorder.finish();
    await save(text);
  }, [recorder, save]);

  const onWriteByHand = useCallback(() => save(""), [save]);

  const onDiscard = useCallback(() => {
    Alert.alert(t("vetVisit.discardTitle"), t("vetVisit.discardBody"), [
      { text: t("vetVisit.keep"), style: "cancel" },
      {
        text: t("vetVisit.discardConfirm"),
        style: "destructive",
        onPress: () => {
          recorder.cancel();
          setPatient(null);
        },
      },
    ]);
  }, [recorder, t]);

  const onBack = useCallback(() => {
    if (recorder.active) {
      onDiscard();
      return;
    }
    goBackOr(router, "/business");
  }, [recorder.active, onDiscard, router]);

  const live = recorder.active && recorder.status !== "finishing";
  const preview = recorder.text.length > 420 ? `…${recorder.text.slice(-420)}` : recorder.text;
  const problem = recorder.problem ? t(`vetVisit.problem.${recorder.problem}`) : null;

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <View
        style={{
          paddingTop: insets.top + SPACING.sm,
          paddingHorizontal: SPACING.lg,
          paddingBottom: SPACING.md,
          backgroundColor: COLORS.card,
          borderBottomWidth: 1,
          borderBottomColor: COLORS.peach,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACING.md,
        }}
      >
        <PressableScale
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel={t("common.back", { defaultValue: "Back" })}
          testID="visit-back"
          style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.sand }}
        >
          <ArrowLeft size={24} color={COLORS.warmBrown} />
        </PressableScale>
        <Text style={{ fontSize: 26, fontWeight: "800", color: COLORS.warmBrown, flex: 1 }} numberOfLines={1}>
          {t("vetVisit.title")}
        </Text>
      </View>

      <RefreshableScrollView
        refetch={[overview.refetch]}
        contentContainerStyle={{ padding: SPACING.xl, paddingBottom: insets.bottom + 110 }}
      >
        {saving || recorder.status === "finishing" ? (
          <View testID="visit-preparing" style={{ alignItems: "center", paddingVertical: 48 }}>
            <ActivityIndicator size="large" color={COLORS.coral} />
            <Text style={{ fontSize: 24, fontWeight: "800", color: COLORS.warmBrown, marginTop: SPACING.lg }}>{t("vetVisit.preparing")}</Text>
            <Text style={{ fontSize: BIG, color: COLORS.mutedBrown, marginTop: SPACING.sm }}>{t("vetVisit.preparingHint")}</Text>
          </View>
        ) : live ? (
          <View testID="visit-recording">
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12 }}>
              <View
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  backgroundColor: recorder.paused ? COLORS.mutedBrown : COLORS.coral,
                }}
              />
              <Text style={{ fontSize: 22, fontWeight: "800", color: COLORS.warmBrown }}>
                {recorder.paused ? t("vetVisit.paused") : t("vetVisit.recording")}
              </Text>
            </View>
            <Text
              testID="visit-clock"
              style={{ fontSize: 64, fontWeight: "800", color: COLORS.warmBrown, textAlign: "center", fontVariant: ["tabular-nums"] }}
            >
              {clock(recorder.seconds)}
            </Text>

            <PressableScale
              onPress={() => setPickerOpen(true)}
              accessibilityRole="button"
              testID="visit-patient"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: SPACING.md,
                backgroundColor: COLORS.card,
                borderRadius: 16,
                borderWidth: 1.5,
                borderColor: COLORS.peach,
                padding: SPACING.lg,
                marginVertical: SPACING.lg,
              }}
            >
              <Text style={{ fontSize: 20, fontWeight: "800", color: COLORS.warmBrown, flex: 1 }} numberOfLines={2}>
                {patient?.label || t("vetVisit.patientNone")}
              </Text>
              <Text style={{ fontSize: 18, fontWeight: "800", color: COLORS.coral }}>{t("vetVisit.patientChange")}</Text>
            </PressableScale>

            {problem ? (
              <Text testID="visit-problem" style={{ fontSize: BIG, color: COLORS.terracotta, fontWeight: "700", marginBottom: SPACING.md }}>
                {problem}
              </Text>
            ) : null}

            <PressableScale
              onPress={onFinish}
              accessibilityRole="button"
              testID="visit-finish"
              style={{
                minHeight: 76,
                borderRadius: 20,
                backgroundColor: COLORS.coral,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 12,
              }}
            >
              <Square size={26} color="#FFF" fill="#FFF" />
              <Text style={{ fontSize: 24, fontWeight: "800", color: "#FFF" }}>{t("vetVisit.finish")}</Text>
            </PressableScale>

            <PressableScale
              onPress={recorder.paused ? recorder.resume : recorder.pause}
              accessibilityRole="button"
              testID={recorder.paused ? "visit-resume" : "visit-pause"}
              disabled={recorder.status === "starting"}
              style={{
                minHeight: 62,
                borderRadius: 18,
                borderWidth: 2,
                borderColor: COLORS.peach,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                marginTop: SPACING.md,
                opacity: recorder.status === "starting" ? 0.6 : 1,
              }}
            >
              {recorder.paused ? <Play size={22} color={COLORS.warmBrown} /> : <Pause size={22} color={COLORS.warmBrown} />}
              <Text style={{ fontSize: 20, fontWeight: "800", color: COLORS.warmBrown }}>
                {recorder.paused ? t("vetVisit.continue") : t("vetVisit.pause")}
              </Text>
            </PressableScale>

            <View
              style={{
                marginTop: SPACING.xl,
                backgroundColor: MATERIALS.surface,
                borderRadius: 16,
                padding: SPACING.lg,
                borderWidth: 1,
                borderColor: MATERIALS.hairline,
              }}
            >
              <Text style={[TYPE.headline, { color: COLORS.mutedBrown, marginBottom: 6 }]}>{t("vetVisit.listening")}</Text>
              <Text testID="visit-live-text" style={{ fontSize: 17, lineHeight: 25, color: COLORS.warmBrown }}>
                {preview || t("vetVisit.nothingYet")}
              </Text>
            </View>

            <PressableScale onPress={onDiscard} accessibilityRole="button" testID="visit-discard" style={{ alignItems: "center", padding: SPACING.xl }}>
              <Text style={{ fontSize: 17, fontWeight: "700", color: COLORS.mutedBrown, textDecorationLine: "underline" }}>
                {t("vetVisit.discard")}
              </Text>
            </PressableScale>
          </View>
        ) : (
          <View style={{ alignItems: "center" }}>
            <PressableScale
              onPress={onStart}
              accessibilityRole="button"
              accessibilityLabel={t("vetVisit.start")}
              testID="visit-start"
              disabled={!canRecord || !providerId || recorder.status === "starting"}
              style={{
                width: 230,
                height: 230,
                borderRadius: 115,
                backgroundColor: COLORS.coral,
                alignItems: "center",
                justifyContent: "center",
                opacity: canRecord ? 1 : 0.45,
                marginTop: SPACING.lg,
              }}
            >
              {recorder.status === "starting" ? <ActivityIndicator size="large" color="#FFF" /> : <Mic size={84} color="#FFF" />}
            </PressableScale>
            <Text style={{ fontSize: 28, fontWeight: "800", color: COLORS.warmBrown, marginTop: SPACING.xl }}>{t("vetVisit.start")}</Text>
            <Text style={{ fontSize: BIG, color: COLORS.mutedBrown, marginTop: 4, textAlign: "center" }}>{t("vetVisit.startHint")}</Text>

            {problem || (data && !canRecord) ? (
              <Text testID="visit-problem" style={{ fontSize: BIG, color: COLORS.terracotta, fontWeight: "700", marginTop: SPACING.lg, textAlign: "center" }}>
                {problem || (unavailable ? t("vetVisit.problem.notSwitchedOn") : t("vetVisit.problem.unavailable"))}
              </Text>
            ) : null}

            {!unavailable && data ? (
              <PressableScale
                onPress={onWriteByHand}
                accessibilityRole="button"
                testID="visit-write-by-hand"
                style={{
                  marginTop: SPACING.xl,
                  minHeight: 58,
                  alignSelf: "stretch",
                  borderRadius: 16,
                  borderWidth: 1.5,
                  borderColor: COLORS.peach,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 10,
                }}
              >
                <PencilLine size={22} color={COLORS.warmBrown} />
                <Text style={{ fontSize: BIG, fontWeight: "800", color: COLORS.warmBrown }}>{t("vetVisit.writeByHand")}</Text>
              </PressableScale>
            ) : null}
          </View>
        )}

        {!live && !saving ? (
          <View style={{ marginTop: SPACING.huge }}>
            <Text style={{ fontSize: 24, fontWeight: "800", color: COLORS.warmBrown, marginBottom: SPACING.md }}>
              {t("vetVisit.summariesTitle")}
            </Text>
            {overview.isLoading ? (
              <ActivityIndicator color={COLORS.coral} />
            ) : (data?.summaries ?? []).length === 0 ? (
              <Text style={{ fontSize: BIG, color: COLORS.mutedBrown }}>{t("vetVisit.summariesEmpty")}</Text>
            ) : (
              data.summaries.map((item) => <SummaryRow key={item.id} item={item} t={t} onPress={() => openSummary(item.id)} />)
            )}
          </View>
        ) : null}
      </RefreshableScrollView>

      <VisitPatientSheet
        visible={pickerOpen}
        today={today}
        initial={patient?.kind === "walkin" ? patient : null}
        startWalkIn={patient?.kind === "walkin"}
        onClose={() => setPickerOpen(false)}
        onPick={(picked) => {
          setPatient(picked);
          setPickerOpen(false);
        }}
      />
    </View>
  );
}
