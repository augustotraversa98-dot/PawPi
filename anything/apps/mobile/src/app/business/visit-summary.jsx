import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, ActivityIndicator, Alert } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  Check,
  Mail,
  BookHeart,
  RefreshCw,
  Trash2,
} from "lucide-react-native";
import { COLORS, MATERIALS, SPACING, TYPE } from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { SPECIES } from "@/components/Business/VisitPatientSheet";
import { useActiveProvider } from "@/hooks/useActiveProvider";
import {
  useDeleteVisit,
  useEmailVisit,
  useResummarizeVisit,
  useShareVisit,
  useUpdateVisit,
  useVisitSummary,
} from "@/hooks/useVisitSummaries";
import { formatLocalDate } from "@/utils/localeDateTime";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { goBackOr } from "@/utils/navigationBack";

// The visit summary editor (Vet Voice). The vet reads what Claude wrote, corrects it in big text boxes, fills in a
// walk-in's details, then: "Guardar en la ficha de Luna" (the owner reads it in PawPi) and/or "Enviar por email".
// Every action saves the text first, so nothing typed is lost. Big type and big buttons throughout.

export const SECTIONS = [
  "reason",
  "findings",
  "diagnosis",
  "treatment",
  "next_steps",
];
const SPECIES_KEY = {
  dog: "speciesDog",
  cat: "speciesCat",
  other: "speciesOther",
};
const BIG = 19;
const EMPTY = {
  reason: "",
  findings: "",
  diagnosis: "",
  treatment: "",
  next_steps: "",
};

const box = {
  backgroundColor: COLORS.card,
  borderRadius: 14,
  borderWidth: 1.5,
  borderColor: COLORS.peach,
  paddingHorizontal: 16,
  paddingVertical: 14,
  fontSize: BIG,
  lineHeight: 27,
  color: COLORS.warmBrown,
};

export function isDirty(saved, draft) {
  if (!saved) return false;
  for (const key of SECTIONS)
    if ((saved.summary?.[key] ?? "") !== (draft.summary[key] ?? ""))
      return true;
  if (!saved.linked) {
    for (const key of [
      "pet_name",
      "pet_species",
      "client_name",
      "client_email",
    ]) {
      if ((saved[key] ?? "") !== (draft[key] ?? "")) return true;
    }
  }
  return false;
}

function ActionButton({
  label,
  icon,
  onPress,
  primary,
  disabled,
  busy,
  testID,
}) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!(disabled || busy) }}
      testID={testID}
      style={{
        minHeight: 64,
        borderRadius: 18,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        paddingHorizontal: SPACING.lg,
        marginBottom: SPACING.md,
        backgroundColor: primary ? COLORS.coral : COLORS.card,
        borderWidth: primary ? 0 : 2,
        borderColor: COLORS.peach,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {busy ? (
        <ActivityIndicator color={primary ? "#FFF" : COLORS.coral} />
      ) : (
        icon
      )}
      <Text
        style={{
          fontSize: 20,
          fontWeight: "800",
          color: primary ? "#FFF" : COLORS.warmBrown,
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </PressableScale>
  );
}

function Done({ label, testID }) {
  return (
    <View
      testID={testID}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        marginBottom: SPACING.sm,
      }}
    >
      <Check size={22} color={COLORS.sageDark} />
      <Text
        style={{
          fontSize: 18,
          fontWeight: "700",
          color: COLORS.sageDark,
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

export default function VisitSummaryScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const { id } = useLocalSearchParams();
  const { activeProvider } = useActiveProvider();
  const providerId = activeProvider?.id;
  const query = useVisitSummary(providerId, id);
  const saved = query.data;
  const update = useUpdateVisit(providerId, id);
  const share = useShareVisit(providerId, id);
  const email = useEmailVisit(providerId, id);
  const resummarize = useResummarizeVisit(providerId, id);
  const remove = useDeleteVisit(providerId);
  const [draft, setDraft] = useState(null);
  const [showTranscript, setShowTranscript] = useState(false);

  // The server's copy is the starting point (and again after "write it again").
  useEffect(() => {
    if (!saved) return;
    setDraft({
      summary: { ...EMPTY, ...(saved.summary ?? {}) },
      pet_name: saved.pet_name ?? "",
      pet_species: saved.pet_species ?? "",
      client_name: saved.client_name ?? "",
      client_email: saved.client_email ?? "",
    });
  }, [saved]);

  const dirty = useMemo(
    () => (draft ? isDirty(saved, draft) : false),
    [saved, draft],
  );
  const empty = draft ? SECTIONS.every((k) => !draft.summary[k].trim()) : true;
  const busy =
    update.isPending ||
    share.isPending ||
    email.isPending ||
    resummarize.isPending ||
    remove.isPending;
  const petName =
    saved?.pet_name || draft?.pet_name || t("vetVisit.unnamedPatient");

  const fail = useCallback(
    (e) =>
      Alert.alert(
        t("vetVisit.editor.errorTitle"),
        friendlyErrorMessage(e, "vetVisit.problem.saveFailed"),
      ),
    [t],
  );

  const body = useCallback(() => {
    const out = { summary: draft.summary };
    if (!saved.linked) {
      out.pet_name = draft.pet_name;
      out.pet_species = draft.pet_species;
      out.client_name = draft.client_name;
      out.client_email = draft.client_email;
    }
    return out;
  }, [draft, saved]);

  /** Save what is typed (when anything changed). Resolves false on a failure (already shown). */
  const saveNow = useCallback(async () => {
    if (!dirty) return true;
    try {
      await update.mutateAsync(body());
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }, [dirty, update, body, fail]);

  const onShare = useCallback(async () => {
    if (!(await saveNow())) return;
    try {
      await share.mutateAsync(true);
      Alert.alert(
        t("vetVisit.editor.sharedTitle"),
        t("vetVisit.editor.sharedBody", { pet: petName }),
      );
    } catch (e) {
      fail(e);
    }
  }, [saveNow, share, t, petName, fail]);

  const onUnshare = useCallback(async () => {
    try {
      await share.mutateAsync(false);
    } catch (e) {
      fail(e);
    }
  }, [share, fail]);

  const onEmail = useCallback(async () => {
    if (!(await saveNow())) return;
    try {
      const answer = await email.mutateAsync();
      if (answer?.sent)
        Alert.alert(
          t("vetVisit.editor.sentTitle"),
          t("vetVisit.editor.sentBody"),
        );
      else
        Alert.alert(
          t("vetVisit.editor.errorTitle"),
          t("vetVisit.editor.notSentConfigured"),
        );
    } catch (e) {
      fail(e);
    }
  }, [saveNow, email, t, fail]);

  const onRetry = useCallback(async () => {
    try {
      await resummarize.mutateAsync();
    } catch (e) {
      fail(e);
    }
  }, [resummarize, fail]);

  const onDelete = useCallback(() => {
    Alert.alert(
      t("vetVisit.editor.deleteTitle"),
      t("vetVisit.editor.deleteBody"),
      [
        { text: t("vetVisit.editor.cancel"), style: "cancel" },
        {
          text: t("vetVisit.editor.deleteConfirm"),
          style: "destructive",
          onPress: async () => {
            try {
              await remove.mutateAsync(id);
              goBackOr(router, "/business/visit");
            } catch (e) {
              fail(e);
            }
          },
        },
      ],
    );
  }, [remove, id, router, t, fail]);

  // Leaving never loses the vet's corrections: they are saved on the way out.
  const onBack = useCallback(async () => {
    if (dirty && !(await saveNow())) return;
    goBackOr(router, "/business/visit");
  }, [dirty, saveNow, router]);

  const setSection = (key) => (value) =>
    setDraft((d) => ({ ...d, summary: { ...d.summary, [key]: value } }));
  const setField = (key) => (value) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const date = saved?.visit_date
    ? formatLocalDate(`${saved.visit_date}T12:00:00`, {
        day: "numeric",
        month: "long",
      })
    : "";
  const hasEmail = saved
    ? saved.linked
      ? saved.has_owner_email
      : !!draft?.client_email?.trim()
    : false;
  const emailLabel = saved?.emailed_at
    ? t("vetVisit.editor.emailAgain")
    : !saved?.linked && draft?.client_email?.trim()
      ? t("vetVisit.editor.emailTo", { email: draft.client_email.trim() })
      : t("vetVisit.editor.email");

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
          accessibilityLabel={t("common.back")}
          testID="visit-summary-back"
          style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: COLORS.sand,
          }}
        >
          <ArrowLeft size={24} color={COLORS.warmBrown} />
        </PressableScale>
        <View style={{ flex: 1 }}>
          <Text
            style={{ fontSize: 24, fontWeight: "800", color: COLORS.warmBrown }}
            numberOfLines={1}
          >
            {t("vetVisit.editor.title")}
          </Text>
          {date ? (
            <Text style={{ fontSize: 16, color: COLORS.mutedBrown }}>
              {t("vetVisit.editor.visitOf", { date })}
            </Text>
          ) : null}
        </View>
      </View>

      {query.isLoading || (saved && !draft) ? (
        <ActivityIndicator
          size="large"
          color={COLORS.coral}
          style={{ marginTop: 60 }}
        />
      ) : query.isError || !saved ? (
        <View style={{ alignItems: "center", padding: SPACING.xxl }}>
          <Text
            style={{
              fontSize: BIG,
              color: COLORS.mutedBrown,
              marginBottom: SPACING.lg,
            }}
          >
            {t("vetVisit.editor.loadError")}
          </Text>
          <ActionButton
            primary
            label={t("vetVisit.editor.retryLoad")}
            onPress={() => query.refetch()}
            testID="visit-summary-reload"
          />
        </View>
      ) : (
        <KeyboardAwareScrollView
          contentContainerStyle={{
            padding: SPACING.xl,
            paddingBottom: insets.bottom + 60,
          }}
        >
          {saved.linked ? (
            <Text
              testID="visit-summary-linked"
              style={{
                fontSize: 22,
                fontWeight: "800",
                color: COLORS.warmBrown,
                marginBottom: SPACING.lg,
              }}
            >
              {t("vetVisit.editor.linkedTo", {
                pet: petName,
                owner: saved.client_name || "—",
              })}
            </Text>
          ) : (
            <View
              testID="visit-summary-walkin"
              style={{
                backgroundColor: MATERIALS.surface,
                borderRadius: 18,
                borderWidth: 1,
                borderColor: MATERIALS.hairline,
                padding: SPACING.lg,
                marginBottom: SPACING.xl,
              }}
            >
              <Text
                style={{
                  fontSize: 21,
                  fontWeight: "800",
                  color: COLORS.warmBrown,
                  marginBottom: SPACING.md,
                }}
              >
                {t("vetVisit.walkInTitle")}
              </Text>
              <Text
                style={[
                  TYPE.headline,
                  { color: COLORS.warmBrown, marginBottom: 6 },
                ]}
              >
                {t("vetVisit.petName")}
              </Text>
              <TextInput
                value={draft.pet_name}
                onChangeText={setField("pet_name")}
                placeholder={t("vetVisit.petName")}
                accessibilityLabel={t("vetVisit.petName")}
                placeholderTextColor={COLORS.mutedBrown}
                style={[box, { marginBottom: SPACING.md }]}
                maxLength={120}
                testID="visit-summary-pet"
              />
              <View
                style={{
                  flexDirection: "row",
                  gap: SPACING.sm,
                  marginBottom: SPACING.md,
                }}
              >
                {SPECIES.map((s) => {
                  const on = draft.pet_species === s;
                  return (
                    <PressableScale
                      key={s}
                      onPress={() => setField("pet_species")(on ? "" : s)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      testID={`visit-summary-species-${s}`}
                      style={{
                        flex: 1,
                        minHeight: 50,
                        borderRadius: 14,
                        alignItems: "center",
                        justifyContent: "center",
                        borderWidth: 1.5,
                        borderColor: on ? COLORS.coral : COLORS.peach,
                        backgroundColor: on ? COLORS.coral : COLORS.card,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 18,
                          fontWeight: "700",
                          color: on ? "#FFF" : COLORS.warmBrown,
                        }}
                      >
                        {t(`vetVisit.${SPECIES_KEY[s]}`)}
                      </Text>
                    </PressableScale>
                  );
                })}
              </View>
              <Text
                style={[
                  TYPE.headline,
                  { color: COLORS.warmBrown, marginBottom: 6 },
                ]}
              >
                {t("vetVisit.ownerName")}
              </Text>
              <TextInput
                value={draft.client_name}
                onChangeText={setField("client_name")}
                placeholder={t("vetVisit.ownerName")}
                accessibilityLabel={t("vetVisit.ownerName")}
                placeholderTextColor={COLORS.mutedBrown}
                style={[box, { marginBottom: SPACING.md }]}
                maxLength={120}
                testID="visit-summary-owner"
              />
              <Text
                style={[
                  TYPE.headline,
                  { color: COLORS.warmBrown, marginBottom: 2 },
                ]}
              >
                {t("vetVisit.ownerEmail")}
              </Text>
              <Text
                style={{
                  fontSize: 15,
                  color: COLORS.mutedBrown,
                  marginBottom: 6,
                }}
              >
                {t("vetVisit.ownerEmailHint")}
              </Text>
              <TextInput
                value={draft.client_email}
                onChangeText={setField("client_email")}
                placeholder={t("vetVisit.ownerEmail")}
                accessibilityLabel={t("vetVisit.ownerEmail")}
                placeholderTextColor={COLORS.mutedBrown}
                style={box}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={254}
                testID="visit-summary-email"
              />
            </View>
          )}

          {empty && saved.transcript ? (
            <View
              testID="visit-summary-degraded"
              style={{
                backgroundColor: COLORS.peach + "55",
                borderRadius: 16,
                padding: SPACING.lg,
                marginBottom: SPACING.xl,
              }}
            >
              <Text
                style={{
                  fontSize: BIG,
                  color: COLORS.warmBrown,
                  marginBottom: SPACING.md,
                }}
              >
                {t("vetVisit.editor.degraded")}
              </Text>
              <ActionButton
                label={
                  resummarize.isPending
                    ? t("vetVisit.editor.retrying")
                    : t("vetVisit.editor.retry")
                }
                icon={<RefreshCw size={22} color={COLORS.warmBrown} />}
                onPress={onRetry}
                busy={resummarize.isPending}
                testID="visit-summary-retry"
              />
            </View>
          ) : null}

          {SECTIONS.map((key) => (
            <View key={key} style={{ marginBottom: SPACING.xl }}>
              <Text
                style={{
                  fontSize: 21,
                  fontWeight: "800",
                  color: COLORS.coral,
                  marginBottom: 8,
                }}
              >
                {t(`vetVisit.editor.${key}`)}
              </Text>
              <TextInput
                value={draft.summary[key]}
                onChangeText={setSection(key)}
                placeholder={t("vetVisit.editor.placeholder")}
                placeholderTextColor={COLORS.mutedBrown}
                multiline
                textAlignVertical="top"
                maxLength={4000}
                style={[box, { minHeight: 110 }]}
                accessibilityLabel={t(`vetVisit.editor.${key}`)}
                testID={`visit-summary-section-${key}`}
              />
            </View>
          ))}

          <ActionButton
            label={
              dirty ? t("vetVisit.editor.save") : t("vetVisit.editor.saved")
            }
            icon={<Check size={22} color={COLORS.warmBrown} />}
            onPress={saveNow}
            disabled={!dirty}
            busy={update.isPending}
            testID="visit-summary-save"
          />

          {saved.linked ? (
            saved.shared_at ? (
              <View style={{ marginBottom: SPACING.md }}>
                <Done
                  label={t("vetVisit.editor.onRecordSince", { pet: petName })}
                  testID="visit-summary-on-record"
                />
                <PressableScale
                  onPress={onUnshare}
                  accessibilityRole="button"
                  testID="visit-summary-unshare"
                  style={{ paddingVertical: 6 }}
                >
                  <Text
                    style={{
                      fontSize: 17,
                      color: COLORS.mutedBrown,
                      textDecorationLine: "underline",
                    }}
                  >
                    {t("vetVisit.editor.removeFromRecord")}
                  </Text>
                </PressableScale>
              </View>
            ) : (
              <ActionButton
                primary
                label={t("vetVisit.editor.saveToRecord", { pet: petName })}
                icon={<BookHeart size={24} color="#FFF" />}
                onPress={onShare}
                disabled={empty || busy}
                busy={share.isPending}
                testID="visit-summary-share"
              />
            )
          ) : null}

          {saved.emailed_at ? (
            <Done
              label={t("vetVisit.editor.emailedOn")}
              testID="visit-summary-emailed"
            />
          ) : null}
          <ActionButton
            primary={!saved.linked || !!saved.shared_at}
            label={emailLabel}
            icon={
              <Mail
                size={24}
                color={
                  !saved.linked || saved.shared_at ? "#FFF" : COLORS.warmBrown
                }
              />
            }
            onPress={onEmail}
            disabled={empty || !hasEmail || busy}
            busy={email.isPending}
            testID="visit-summary-email-send"
          />
          {!hasEmail ? (
            <Text
              testID="visit-summary-need-email"
              style={{
                fontSize: 16,
                color: COLORS.mutedBrown,
                marginBottom: SPACING.lg,
              }}
            >
              {t("vetVisit.editor.needEmail")}
            </Text>
          ) : null}

          {saved.transcript ? (
            <View style={{ marginTop: SPACING.lg }}>
              <PressableScale
                onPress={() => setShowTranscript((v) => !v)}
                accessibilityRole="button"
                testID="visit-summary-transcript-toggle"
              >
                <Text
                  style={{
                    fontSize: 18,
                    fontWeight: "800",
                    color: COLORS.coral,
                    paddingVertical: 8,
                  }}
                >
                  {showTranscript
                    ? t("vetVisit.editor.hideTranscript")
                    : t("vetVisit.editor.showTranscript")}
                </Text>
              </PressableScale>
              {showTranscript ? (
                <Text
                  testID="visit-summary-transcript"
                  style={{
                    fontSize: 17,
                    lineHeight: 25,
                    color: COLORS.warmBrown,
                  }}
                  selectable
                >
                  {saved.transcript}
                </Text>
              ) : null}
            </View>
          ) : null}

          <PressableScale
            onPress={onDelete}
            accessibilityRole="button"
            testID="visit-summary-delete"
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              paddingVertical: SPACING.xxl,
            }}
          >
            <Trash2 size={18} color={COLORS.mutedBrown} />
            <Text
              style={{
                fontSize: 17,
                color: COLORS.mutedBrown,
                textDecorationLine: "underline",
              }}
            >
              {t("vetVisit.editor.delete")}
            </Text>
          </PressableScale>
        </KeyboardAwareScrollView>
      )}
    </View>
  );
}
