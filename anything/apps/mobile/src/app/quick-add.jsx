import React, { useEffect, useRef, useState } from "react";
import { View, Text, TextInput, ActivityIndicator, TouchableOpacity, BackHandler } from "react-native";
import { Stack, useRouter } from "expo-router";
import { goBackOr } from "@/utils/navigationBack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { Button } from "@/components/ui";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import ReviewItemCard from "@/components/SmartEntry/ReviewItemCard";
import VoiceControls from "@/components/SmartEntry/VoiceControls";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { useSmartEntryStatus } from "@/hooks/useSmartEntryStatus";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import useRoutinesStore from "@/store/routinesStore";
import { useIsOnline } from "@/utils/connectivity";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { canDoOnPet } from "@/utils/petPermissions";
import { MAX_TEXT_LENGTH, requestProposal } from "@/utils/smartEntry/api";
import { itemsToSave, toDrafts } from "@/utils/smartEntry/review";
import { saveDrafts } from "@/utils/smartEntry/save";

// Quick add ("talk to log"): write (or dictate, when the build can) a sentence → the server PROPOSES records and reminders → the owner reviews, edits and
// ticks → only then are they created, one by one, through the existing add routes. Nothing is saved before "Save".

const card = {
  backgroundColor: MATERIALS.surface,
  borderRadius: RADIUS.card,
  borderWidth: 1,
  borderColor: MATERIALS.hairline,
  padding: SPACING.lg,
  gap: SPACING.sm,
};

export default function QuickAddScreen() {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: pet } = useCurrentPet();
  const enabled = useSmartEntryStatus();
  const online = useIsOnline();

  const [text, setText] = useState("");
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState(null); // offline | busy | disabled | denied | failed | nothing
  const [review, setReview] = useState(null); // { petId, today, drafts, questions }
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(() => new Set());
  const [result, setResult] = useState(null); // { saved, failed: string[] }
  // Refs, so a second tap in the same frame cannot start a second request or send an item twice.
  const busy = useRef(false);
  const savedRef = useRef(new Set());

  // Dictation writes into the same box; the words stay editable and nothing is sent until Review.
  const voice = useVoiceInput({ onText: setText, maxLength: MAX_TEXT_LENGTH });

  // No leaving while items are being created: the header arrow is disabled and iOS swipe-back is off (Stack.Screen
  // below); this covers the Android back button / back gesture too.
  useEffect(() => {
    if (!saving) return undefined;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => sub.remove();
  }, [saving]);

  const allowed = !!pet && canDoOnPet(pet, "smartEntry");
  const canReview = enabled && allowed && online && !reading && !voice.active && text.trim().length > 0;

  const handleReview = async () => {
    if (!canReview || busy.current) return;
    busy.current = true;
    setReading(true);
    setProblem(null);
    const today = getLocalPostDateString();
    const locale = String(i18n?.language || "es").startsWith("en") ? "en" : "es";
    const answer = await requestProposal({ petId: pet.id, text: text.trim(), locale, today, species: pet.species });
    busy.current = false;
    setReading(false);
    if (!answer.ok) {
      setProblem(answer.reason);
      return;
    }
    const drafts = toDrafts(answer.items, today);
    if (drafts.length === 0) {
      setProblem("nothing");
      return;
    }
    savedRef.current = new Set();
    setSaved(new Set());
    setResult(null);
    setReview({ petId: pet.id, today, drafts, questions: answer.questions });
  };

  const updateDraft = (id, change) =>
    setReview((current) => ({ ...current, drafts: current.drafts.map((d) => (d.id === id ? change(d) : d)) }));
  const toggle = (id) => updateDraft(id, (d) => ({ ...d, selected: !d.selected }));
  const changeField = (id, key, value) => updateDraft(id, (d) => ({ ...d, fields: { ...d.fields, [key]: value } }));

  const chosen = review ? itemsToSave(review.drafts, saved) : [];

  const handleSave = async () => {
    if (busy.current || !review) return;
    // Computed from the ref: items created a moment ago are never resent.
    const toSave = itemsToSave(review.drafts, savedRef.current);
    if (toSave.length === 0) return;
    busy.current = true;
    setSaving(true);
    setResult(null);
    const outcome = await saveDrafts(toSave, {
      petId: review.petId,
      today: review.today,
      t,
      drafts: review.drafts,
      addRoutine: (routine) => useRoutinesStore.getState().addRoutine(routine),
      onSaved: (id) => {
        savedRef.current.add(id);
        setSaved(new Set(savedRef.current));
      },
    });
    outcome.queryKeys.forEach((queryKey) => queryClient.invalidateQueries({ queryKey }));
    busy.current = false;
    setSaving(false);
    setResult({ saved: outcome.saved.length, failed: outcome.failed });
  };

  const startOver = () => {
    // After anything was saved the sentence is cleared, so the same words are not proposed (and saved) twice.
    if (saved.size > 0) setText("");
    setReview(null);
    setResult(null);
    setProblem(null);
  };

  const allDone = !!review && saved.size > 0 && chosen.length === 0 && (result?.failed.length ?? 0) === 0;

  const header = (
    <View
      style={{
        paddingTop: insets.top + SPACING.sm,
        paddingHorizontal: SPACING.lg,
        paddingBottom: SPACING.md,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACING.sm,
        backgroundColor: MATERIALS.surface,
        borderBottomWidth: 1,
        borderBottomColor: MATERIALS.hairline,
      }}
    >
      <TouchableOpacity
        testID="quick-add-back"
        onPress={() => goBackOr(router, "/(tabs)/health")}
        disabled={saving}
        accessibilityRole="button"
        accessibilityLabel={t("smartEntry.back")}
        accessibilityState={{ disabled: saving }}
        hitSlop={10}
      >
        <ChevronLeft size={26} color={COLORS.warmBrown} />
      </TouchableOpacity>
      <View style={{ flex: 1 }}>
        <Text style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800" }]}>{t("smartEntry.title")}</Text>
        {!!pet?.name && <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]}>{t("smartEntry.forPet", { name: pet.name })}</Text>}
      </View>
    </View>
  );

  const body = () => {
    if (!enabled || !allowed) {
      return (
        <View testID="quick-add-unavailable" style={card}>
          <Text style={[TYPE.body, { color: COLORS.warmBrown }]}>{t("smartEntry.problem.disabled")}</Text>
        </View>
      );
    }

    if (!review) {
      return (
        <>
          <Text style={[TYPE.body, { color: COLORS.warmBrown }]}>{t("smartEntry.intro")}</Text>
          <TextInput
            testID="quick-add-text"
            value={text}
            onChangeText={(next) => {
              // Typing takes over: the recording stops writing so the edit is kept.
              if (voice.active) voice.cancel();
              setText(next);
              if (problem) setProblem(null);
            }}
            editable={!reading}
            multiline
            maxLength={MAX_TEXT_LENGTH}
            placeholder={`${t("smartEntry.example1")}\n${t("smartEntry.example2")}`}
            placeholderTextColor={COLORS.mutedBrown}
            accessibilityLabel={t("smartEntry.inputLabel")}
            style={[
              TYPE.body,
              card,
              { minHeight: 140, textAlignVertical: "top", color: COLORS.warmBrown },
            ]}
          />
          <VoiceControls voice={voice} text={text} disabled={reading} defaultLanguage={String(i18n?.language || "es").slice(0, 2)} />
          {!online && (
            <Text testID="quick-add-offline" style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
              {t("smartEntry.problem.offline")}
            </Text>
          )}
          {online && !!problem && (
            <View testID={`quick-add-problem-${problem}`} accessibilityLiveRegion="polite" style={card}>
              <Text style={[TYPE.body, { color: COLORS.warmBrown }]}>{t(`smartEntry.problem.${problem}`)}</Text>
            </View>
          )}
          {reading ? (
            <View testID="quick-add-loading" style={{ alignItems: "center", gap: SPACING.sm, padding: SPACING.lg }}>
              <ActivityIndicator color={COLORS.coral} />
              <Text style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>{t("smartEntry.reading")}</Text>
            </View>
          ) : (
            <Button testID="quick-add-review" title={t("smartEntry.review")} onPress={handleReview} disabled={!canReview} />
          )}
          <Text style={[TYPE.caption, { color: COLORS.mutedBrown, textAlign: "center" }]}>{t("smartEntry.disclaimer")}</Text>
        </>
      );
    }

    return (
      <>
        <Text style={[TYPE.body, { color: COLORS.warmBrown }]}>{t("smartEntry.reviewIntro")}</Text>
        {review.questions.length > 0 && (
          <View testID="quick-add-questions" style={card}>
            <Text style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800" }]}>{t("smartEntry.questions")}</Text>
            {review.questions.map((q) => (
              <Text key={`${q.item_id}-${q.field}`} style={[TYPE.body, { color: COLORS.warmBrown }]}>
                {`• ${q.text}`}
              </Text>
            ))}
          </View>
        )}
        {review.drafts.map((draft) => (
          <ReviewItemCard
            key={draft.id}
            draft={draft}
            today={review.today}
            saved={saved.has(draft.id)}
            failed={!!result?.failed.includes(draft.id)}
            disabled={saving}
            onToggle={toggle}
            onChangeField={changeField}
          />
        ))}
        {!!result && (
          <View testID="quick-add-result" accessibilityLiveRegion="polite" style={card}>
            <Text style={[TYPE.body, { color: COLORS.warmBrown, fontWeight: "700" }]}>
              {result.failed.length === 0
                ? t("smartEntry.savedCount", { count: result.saved })
                : t("smartEntry.partial", { saved: result.saved, failed: result.failed.length })}
            </Text>
          </View>
        )}
        {allDone ? (
          <Button testID="quick-add-done" title={t("smartEntry.done")} onPress={() => goBackOr(router, "/(tabs)/health")} />
        ) : (
          <Button
            testID="quick-add-save"
            title={chosen.length ? t("smartEntry.save", { count: chosen.length }) : t("smartEntry.saveNone")}
            onPress={handleSave}
            disabled={saving || chosen.length === 0 || !online}
            loading={saving}
          />
        )}
        {!online && <Text style={[TYPE.subhead, { color: COLORS.warmBrown }]}>{t("smartEntry.offlineSave")}</Text>}
        <Button
          testID="quick-add-start-over"
          variant="ghost"
          title={t(saved.size > 0 ? "smartEntry.newEntry" : "smartEntry.editText")}
          onPress={startOver}
          disabled={saving}
        />
        <Text style={[TYPE.caption, { color: COLORS.mutedBrown, textAlign: "center" }]}>{t("smartEntry.disclaimer")}</Text>
      </>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      {/* No swipe-back while items are being created. */}
      <Stack.Screen options={{ gestureEnabled: !saving }} />
      {header}
      <KeyboardAwareScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: SPACING.lg, paddingBottom: insets.bottom + SPACING.xxxl, gap: SPACING.md }}
      >
        {body()}
      </KeyboardAwareScrollView>
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
