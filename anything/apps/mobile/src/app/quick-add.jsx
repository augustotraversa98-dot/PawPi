import React, { useEffect, useMemo, useRef, useState } from "react";
import { View, Text, TextInput, ActivityIndicator, TouchableOpacity, BackHandler } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { goBackOr } from "@/utils/navigationBack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { Button } from "@/components/ui";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import KeyboardRevealTarget from "@/components/KeyboardRevealTarget";
import ReviewItemCard from "@/components/SmartEntry/ReviewItemCard";
import SavedSummary from "@/components/SmartEntry/SavedSummary";
import FollowUpCard from "@/components/SmartEntry/FollowUpCard";
import VoiceControls from "@/components/SmartEntry/VoiceControls";
import { useCurrentPet, usePetProfile } from "@/hooks/usePetProfile";
import { useSmartEntryInfo } from "@/hooks/useSmartEntryStatus";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import { useRecordedVoiceInput } from "@/hooks/useRecordedVoiceInput";
import useRoutinesStore from "@/store/routinesStore";
import { useIsOnline } from "@/utils/connectivity";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { canDoOnPet } from "@/utils/petPermissions";
import { MAX_TEXT_LENGTH, fetchKnownTopics, reportQuickAddSaved, requestProposal } from "@/utils/smartEntry/api";
import { itemsToSave, toDrafts } from "@/utils/smartEntry/review";
import { saveDrafts } from "@/utils/smartEntry/save";
import { guidedTopicsFor, readTopicsParam } from "@/utils/smartEntry/guided";
import { firstNameOf, planCatchUp } from "@/utils/smartEntry/catchUp";
import GuidedIntro from "@/components/SmartEntry/GuidedIntro";
import HelpCard from "@/components/SmartEntry/HelpCard";
import VaccineAdviceCard from "@/components/SmartEntry/VaccineAdviceCard";
import { formatDisplayDate } from "@/utils/canonicalDateTime";
import { ownerNameOfPet } from "@/utils/petPermissions";
import { applyAnswer, openQuestions, questionKey } from "@/utils/smartEntry/followUp";
import { sayLine, stopQuestion } from "@/utils/smartEntry/playAudio";
import { deleteEntry, newEntryId, readEntry, saveEntry } from "@/utils/smartEntry/drafts";
import { useAuthStore } from "@/utils/auth/store";
import { searchRoute } from "@/utils/voiceRoute";
import { trackFunnel } from "@/telemetry/track";

// Quick add ("talk to log"): write or say a sentence → the server PROPOSES records and reminders → the owner reviews, edits
// and ticks → only then are they created, one by one, through the existing add routes. Nothing is saved before "Save".
//
// Voice: when the server can transcribe (status.voice) the app records a short take and sends it; otherwise the phone's
// own dictation, when the build has it. Pets: the owner can talk about all the pets they may log for; each item says which
// pet it is for and can be changed. Guided (?guided=1): one question at a time about the active pet, e.g. after onboarding.
// From the Voice tab (?text=…): the box opens with what was said, so the owner checks it and taps Review.
// Follow-up: what the server could not tell ("¿Qué días corrió?", "¿Cuándo se la dieron?") is asked one question at a time
// above the cards, with the likely answers as chips and a mic to just say it; after a spoken take it is also read aloud
// when the server can. Answers only fill the cards; the owner still taps Save.
// Drafts (?draft=<id>): what was said and the review are saved on the phone as they change, so leaving never loses them;
// the Voice tab lists drafts to continue or delete, and what was saved (history). See utils/smartEntry/drafts.

const MAX_PETS = 10;
const join = (...parts) => parts.map((p) => String(p || "").trim()).filter(Boolean).join(" ");
const KNOWN_TIMEOUT_MS = 5000;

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
  const params = useLocalSearchParams?.() || {};
  const guided = params.guided === "1" || params.guided === "true";
  // From the Voice tab, what was said is read right away (Review runs by itself once):
  //   ?conversation=1 (Conversación; ?talk=1 from older links): PawPi says what it understood and asks what is missing OUT
  //     LOUD, one question at a time, listening for each answer; the cards are a short summary until the questions are
  //     done, then the full form opens to check, save or keep as a draft.
  //   ?review=1 (Nota de voz): straight to the full form.
  const hasText = typeof params.text === "string" && params.text.trim().length > 0;
  const conversation = !guided && hasText && (params.conversation === "1" || params.talk === "1");
  const autoReview = conversation || (!guided && hasText && params.review === "1");
  const [showForm, setShowForm] = useState(!conversation);
  const { data: pet } = useCurrentPet();
  const { data: allPets } = usePetProfile();
  const info = useSmartEntryInfo();
  const enabled = info.enabled;
  const online = useIsOnline();

  // The pets this sentence can be about: the active pet first, then every other pet the owner may log for. Guided mode
  // asks about the active pet only.
  const pets = useMemo(() => {
    if (!pet || !canDoOnPet(pet, "smartEntry")) return [];
    if (guided) return [pet];
    const others = (Array.isArray(allPets) ? allPets : []).filter((p) => p?.id !== pet.id && canDoOnPet(p, "smartEntry"));
    return [pet, ...others].slice(0, MAX_PETS);
  }, [pet, allPets, guided]);
  const petNames = pets.map((p) => p.name).filter(Boolean);

  // Guided: first read what is already on file, so only what is missing is asked (?joined=1: the pet was just joined with a
  // code, so the opening card says what the other person filled in). Nothing is shown until it is known, so the questions
  // never change under the person; a slow or failed read (null) just asks everything.
  const joined = guided && (params.joined === "1" || params.joined === "true");
  const [known, setKnown] = useState(undefined);
  useEffect(() => {
    if (!guided || pet?.id == null || !enabled) return undefined;
    let alive = true;
    const slow = setTimeout(() => alive && setKnown((k) => (k === undefined ? null : k)), KNOWN_TIMEOUT_MS);
    fetchKnownTopics({ petId: pet.id, today: getLocalPostDateString() }).then((topicsKnown) => {
      if (alive) setKnown((k) => (k === undefined ? topicsKnown : k));
    });
    return () => {
      alive = false;
      clearTimeout(slow);
    };
  }, [guided, pet?.id, enabled]);
  // ?topics=…: onboarding's first interview asks only about what the owner picked (Health and/or Tracking).
  const onlyTopics = useMemo(() => (guided ? readTopicsParam(params.topics) : null), [guided, params.topics]);
  const plan = useMemo(
    () =>
      guided && pet && known !== undefined ? planCatchUp(guidedTopicsFor(pet.species, onlyTopics), known, getLocalPostDateString()) : null,
    [guided, pet, known, onlyTopics],
  );
  const topics = plan ? plan.ask : [];
  const [step, setStep] = useState(0);
  const topic = guided ? topics[step] : undefined;
  const finishedGuide = guided && !!plan && step >= topics.length;
  const person = firstNameOf(useAuthStore((st) => st.auth?.user?.name));

  // ?text=…: what was said on the Voice tab, ready to check and send with Review (the consent says the text goes to the
  // server when the owner taps Review, so it is never sent on arrival).
  const [text, setText] = useState(() =>
    typeof params.text === "string" ? params.text.slice(0, MAX_TEXT_LENGTH) : "",
  );
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState(null); // offline | busy | disabled | denied | failed | nothing
  const [review, setReview] = useState(null); // { petId, today, drafts, questions }
  // An answer instead of a review: { kind: "help" | "vaccines", spoken, today } while Quick add answers "¿qué podés hacer?"
  // (HelpCard) or "¿qué vacunas necesita?" (VaccineAdviceCard), else null.
  const [help, setHelp] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(() => new Set());
  const [result, setResult] = useState(null); // { saved, failed: string[] }
  const [skipped, setSkipped] = useState(() => new Set()); // follow-up questions the owner chose not to answer
  const userId = useAuthStore((st) => st.auth?.user?.id);
  // This sentence's draft: a restored one (?draft=…) or a new one. Guided mode keeps no drafts.
  const entryId = useRef(typeof params.draft === "string" && params.draft ? params.draft : newEntryId());
  const [restoring, setRestoring] = useState(typeof params.draft === "string" && !!params.draft);
  // Refs, so a second tap in the same frame cannot start a second request or send an item twice.
  const busy = useRef(false);
  const savedRef = useRef(new Set());

  // ?draft=…: put the saved sentence and review back, with what was already saved locked (never sent twice).
  useEffect(() => {
    if (!restoring) return undefined;
    let alive = true;
    readEntry(userId, entryId.current).then((entry) => {
      if (!alive) return;
      if (entry) {
        setText(String(entry.text || "").slice(0, MAX_TEXT_LENGTH));
        const ids = new Set(Array.isArray(entry.savedIds) ? entry.savedIds : []);
        savedRef.current = ids;
        setSaved(new Set(ids));
        if (entry.review && Array.isArray(entry.review.drafts)) setReview(entry.review);
      }
      setRestoring(false);
    });
    return () => {
      alive = false;
    };
  }, [restoring, userId]);

  // Voice writes into the same box; the words stay editable and nothing is sent until Review. `spoken` only tells the
  // anonymous behaviour counts (0194) whether this sentence came by voice or was typed.
  const spoken = useRef(typeof params.text === "string" && params.text.trim().length > 0);
  const onSpoken = (value) => {
    spoken.current = true;
    setText(value);
  };
  const dictation = useVoiceInput({ onText: onSpoken, maxLength: MAX_TEXT_LENGTH });
  const recorded = useRecordedVoiceInput({
    onText: onSpoken,
    maxLength: MAX_TEXT_LENGTH,
    maxSeconds: info.maxSeconds,
    keyterms: petNames,
    live: info.live,
    petId: pet?.id,
  });
  const voice = info.voice ? recorded : dictation;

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
    setHelp(null);
    setProblem(null);
    const today = getLocalPostDateString();
    const locale = String(i18n?.language || "es").startsWith("en") ? "en" : "es";
    const petIds = pets.map((p) => p.id);
    const answer = await requestProposal({
      petIds,
      text: text.trim(),
      locale,
      today,
      species: pet.species,
      topic,
      input: spoken.current ? "voice" : "text",
      // The Voice tab's conversation arrives as "PawPi: …" questions and the owner's answers.
      conversation: /^PawPi:/m.test(text),
    });
    busy.current = false;
    setReading(false);
    if (!answer.ok) {
      setProblem(answer.reason);
      return;
    }
    const drafts = toDrafts(answer.items, today, { petIds });
    if (drafts.length === 0) {
      setProblem(guided ? "nothingGuided" : "nothing");
      return;
    }
    // Claude read only a request for help ("¿qué podés hacer?"): the answer and three ways to start, nothing to review.
    const answers = drafts.filter((d) => d.type === "unsupported" && (d.fields.reason === "help" || d.fields.reason === "vaccines"));
    if (!guided && answers.length > 0 && answers.length === drafts.length) {
      setHelp({ kind: answers.some((d) => d.fields.reason === "vaccines") ? "vaccines" : "help", spoken: spoken.current, today });
      setText("");
      spoken.current = false;
      return;
    }
    // Claude read only a search ("vets near me"): nothing to review, so the search opens straight away.
    const searches = drafts.filter((d) => d.type === "unsupported" && d.fields.reason === "search");
    if (!guided && searches.length === drafts.length) {
      openSearch(searches[0].fields.query || searches[0].quote || text.trim(), searches[0].fields.search_kind);
      return;
    }
    savedRef.current = new Set();
    setSaved(new Set());
    setResult(null);
    setSkipped(new Set());
    // spoken: the sentence came by voice, so the follow-up questions are read aloud too (when the server can).
    // Conversation: the first question is said after what PawPi understood ("Anoté 2 cosas.").
    const first = openQuestions(answer.questions, drafts, { skipped: new Set(), saved: new Set() })[0];
    setReview({
      petId: pet.id,
      today,
      drafts,
      questions: answer.questions,
      spoken: spoken.current || conversation,
      locale,
      leadKey: first ? questionKey(first) : null,
      // Which reading this is (kept through edits): PawPi's closing line is said once per reading.
      readAt: Date.now(),
    });
  };

  // From the Voice tab: Review runs by itself once, as soon as it can.
  const autoReviewed = useRef(false);
  useEffect(() => {
    if (!autoReview || restoring || autoReviewed.current || review || !canReview) return;
    autoReviewed.current = true;
    handleReview();
  });

  // A search Claude found in what was said: the full Services search runs the words (free slots, near me, in stock).
  // Something to buy ("alimento para Mango") opens the shop search instead; checkout stays there, after the owner confirms.
  const openSearch = (query, kind) => {
    if (!query) return;
    if (kind === "product") {
      trackFunnel("voice", "voice_search_review");
      router.push({ pathname: "/shop-search", params: { q: String(query).trim().slice(0, 200) } });
      return;
    }
    trackFunnel("voice", "voice_search_review");
    router.push(searchRoute(query));
  };

  // Guided: on to the next question with an empty box.
  const nextQuestion = () => {
    if (voice.active) voice.cancel();
    setText("");
    spoken.current = false;
    setReview(null);
    setResult(null);
    setProblem(null);
    setStep((current) => current + 1);
  };

  const updateDraft = (id, change) =>
    setReview((current) => ({ ...current, drafts: current.drafts.map((d) => (d.id === id ? change(d) : d)) }));
  const toggle = (id) => updateDraft(id, (d) => ({ ...d, selected: !d.selected }));
  const changeField = (id, key, value) =>
    updateDraft(id, (d) => {
      const fields = { ...d.fields, [key]: value };
      // A new start or end day makes the picked days stale: the follow-up asks again.
      if ((key === "date" || key === "end_date") && Array.isArray(fields.days)) delete fields.days;
      // Picking a repeat on the card answers "¿se repite?" too.
      if (key === "repeat") return { ...d, fields, repeatConfirmed: true };
      return { ...d, fields };
    });
  // A suggested reminder follows the record it came from.
  const changePet = (id, petId) =>
    setReview((current) => ({
      ...current,
      drafts: current.drafts.map((d) => (d.id === id || d.linkedTo === id ? { ...d, petId } : d)),
    }));

  const chosen = review ? itemsToSave(review.drafts, saved) : [];

  // The next follow-up question, if any.
  const followUps = review ? openQuestions(review.questions, review.drafts, { skipped, saved }) : [];
  const followUp = followUps[0];
  const answerFollowUp = (question, value) =>
    setReview((current) => ({
      ...current,
      drafts: current.drafts.map((d) => {
        if (d.id === question.item_id) return applyAnswer(d, question.field, value);
        // "Única vez": one reminder on that day, and the date also goes on the vaccine / treatment record as its next dose.
        const asked = current.drafts.find((x) => x.id === question.item_id);
        if (question.field === "repeat" && value === "once" && asked?.linkedTo === d.id && asked.fields.next_due) {
          const key = d.type === "vaccination" ? "expires_on" : d.type === "preventive_treatment" ? "next_due" : null;
          if (key && !d.fields[key]) return { ...d, fields: { ...d.fields, [key]: asked.fields.next_due } };
        }
        // The pet of a record is the pet of its suggested reminder too.
        if (question.field === "pet" && d.linkedTo === question.item_id) return { ...d, petId: value };
        return d;
      }),
    }));
  const skipFollowUp = (question) => setSkipped((current) => new Set([...current, questionKey(question)]));

  // Conversation: when nothing is left to ask, PawPi says so (out loud when the server can) and the full form opens to
  // check, save or keep as a draft. Said once per review.
  const understood = review ? t("smartEntry.talk.understood", { count: review.drafts.length }) : "";
  const [talkLine, setTalkLine] = useState(null);
  const talkSound = useRef(null);
  const toldDone = useRef(null);
  useEffect(() => {
    if (!conversation || !review || followUp || saving || saved.size > 0 || toldDone.current === review.readAt) return;
    toldDone.current = review.readAt;
    setShowForm(true);
    const line = join(review.leadKey ? "" : understood, t("smartEntry.talk.done"));
    setTalkLine(line);
    sayLine({ text: line, locale: review.locale, petId: review.petId, speak: info.speak, current: talkSound });
  });
  useEffect(() => () => stopQuestion(talkSound), []);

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
      // A period that failed part way: the retry starts at the day that failed, so no day is logged twice.
      onResume: (id, day) =>
        updateDraft(id, (d) => ({
          ...d,
          fields: {
            ...d.fields,
            date: day,
            ...(Array.isArray(d.fields.days) ? { days: d.fields.days.filter((x) => x >= day) } : {}),
          },
        })),
    });
    outcome.queryKeys.forEach((queryKey) => queryClient.invalidateQueries({ queryKey }));
    if (outcome.saved.length > 0) {
      const keptIds = new Set(outcome.saved);
      reportQuickAddSaved({ drafts: toSave.filter((d) => keptIds.has(d.id)), input: spoken.current ? "voice" : "text" });
    }
    busy.current = false;
    setSaving(false);
    setResult({ saved: outcome.saved.length, failed: outcome.failed });
  };

  const startOver = () => {
    // After anything was saved the sentence is cleared, so the same words are not proposed (and saved) twice.
    if (saved.size > 0) {
      setText("");
      spoken.current = false;
      // What was saved stays in the history; the next sentence is a new draft.
      entryId.current = newEntryId();
      savedRef.current = new Set();
      setSaved(new Set());
    }
    setReview(null);
    setResult(null);
    setProblem(null);
  };

  const allDone = !!review && saved.size > 0 && chosen.length === 0 && (result?.failed.length ?? 0) === 0;

  // "Listo" leaves once: a second tap while the screen closes would also close the screen below it.
  const leaving = useRef(false);
  const finish = () => {
    if (leaving.current) return;
    leaving.current = true;
    goBackOr(router, "/(tabs)/health");
  };

  // Keep the draft as it changes (a short pause first). Saved everything → it moves to the history. Emptied → removed.
  useEffect(() => {
    if (guided || restoring || !userId) return undefined;
    const timer = setTimeout(() => {
      const words = text.trim();
      if (!words && !review) {
        deleteEntry(userId, entryId.current);
        return;
      }
      const savedIds = [...saved];
      const submitted = !!review && savedIds.length > 0 && review.drafts.every((d) => saved.has(d.id) || !d.selected);
      saveEntry(userId, {
        id: entryId.current,
        status: submitted ? "submitted" : "draft",
        text: words,
        petId: pet?.id ?? null,
        review: review || null,
        savedIds,
        savedTypes: review ? review.drafts.filter((d) => saved.has(d.id)).map((d) => d.type) : [],
      });
    }, 600);
    return () => clearTimeout(timer);
  }, [guided, restoring, userId, text, review, saved, pet?.id]);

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
        {petNames.length > 1 ? (
          <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]}>{t("smartEntry.forPets", { names: petNames.join(", ") })}</Text>
        ) : (
          !!pet?.name && <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]}>{t("smartEntry.forPet", { name: pet.name })}</Text>
        )}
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

    if (guided && !plan) {
      return (
        <View testID="quick-add-guided-loading" style={{ alignItems: "center", padding: SPACING.xl }}>
          <ActivityIndicator color={COLORS.coral} />
        </View>
      );
    }

    // The opening card: on the first question, or alone when nothing is left to ask.
    const intro = guided && step === 0 && (
      <GuidedIntro
        person={person}
        pet={pet}
        ownerName={joined ? ownerNameOfPet(pet) : null}
        joined={joined}
        plan={plan}
        speak={info.speak}
        locale={String(i18n?.language || "es").startsWith("en") ? "en" : "es"}
        addRoutine={(routine) => useRoutinesStore.getState().addRoutine(routine)}
      />
    );

    if (finishedGuide) {
      return (
        <>
          {topics.length === 0 && intro}
        <View testID="quick-add-guided-done" style={card}>
          <Text style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800" }]}>{t("smartEntry.guided.doneTitle")}</Text>
          <Text style={[TYPE.body, { color: COLORS.warmBrown }]}>{t("smartEntry.guided.doneBody", { name: pet?.name || "" })}</Text>
          <Button testID="quick-add-guided-finish" title={t("smartEntry.done")} onPress={() => goBackOr(router, "/(tabs)/health")} />
        </View>
        </>
      );
    }

    const guidedHeader = guided && (
      <View testID={`quick-add-guided-${topic}`} style={card}>
        <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]}>
          {t("smartEntry.guided.progress", { current: step + 1, total: topics.length })}
        </Text>
        <Text accessibilityRole="header" style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800" }]}>
          {plan?.overdue.includes(topic)
            ? t("smartEntry.catchUp.overdueQuestion", {
                what: t(`smartEntry.catchUp.label.${topic}`),
                name: pet?.name || "",
                date: formatDisplayDate(known?.[topic]?.due),
              })
            : t(`smartEntry.guided.topic.${topic}`, { name: pet?.name || "" })}
        </Text>
        <Text style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>{t(`smartEntry.guided.hint.${topic}`)}</Text>
      </View>
    );

    if (!review) {
      return (
        <>
          {intro}
          {guided ? guidedHeader : <Text style={[TYPE.body, { color: COLORS.warmBrown }]}>{t("smartEntry.intro")}</Text>}
          <TextInput
            testID="quick-add-text"
            value={text}
            onChangeText={(next) => {
              // Typing takes over: the recording stops writing so the edit is kept.
              if (voice.active) voice.cancel();
              setText(next);
              if (!next.trim()) spoken.current = false;
              if (problem) setProblem(null);
              if (help) setHelp(null);
            }}
            editable={!reading}
            // Opened to write (Voz → Escribir): the keyboard is up straight away (QA 2026-12-12 R2-10).
            autoFocus={params.focus === "1" && !guided && !hasText}
            multiline
            maxLength={MAX_TEXT_LENGTH}
            placeholder={guided ? t("smartEntry.guided.placeholder") : `${t("smartEntry.example1")}\n${t("smartEntry.example2")}`}
            placeholderTextColor={COLORS.mutedBrown}
            accessibilityLabel={t("smartEntry.inputLabel")}
            style={[
              TYPE.body,
              card,
              { minHeight: 140, textAlignVertical: "top", color: COLORS.warmBrown },
            ]}
          />
          <VoiceControls
            voice={voice}
            text={text}
            disabled={reading}
            defaultLanguage={String(i18n?.language || "es").slice(0, 2)}
            provider={info.voiceProvider}
          />
          {!online && (
            <Text testID="quick-add-offline" style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
              {t("smartEntry.problem.offline")}
            </Text>
          )}
          {help?.kind === "vaccines" && !reading && (
            <VaccineAdviceCard
              pet={pet}
              today={help.today}
              locale={String(i18n?.language || "es").startsWith("en") ? "en" : "es"}
              info={info}
              speakAloud={help.spoken}
              onFindVet={() => {
                setHelp(null);
                openSearch(t("smartEntry.followUp.bookVetQuery"));
              }}
              onFillIn={() => {
                setHelp(null);
                router.replace("/quick-add?guided=1");
              }}
              onOpenVet={(vet) => router.push({ pathname: "/service/provider", params: { slug: vet.slug } })}
            />
          )}
          {help?.kind === "help" && !reading && (
            <HelpCard
              pet={pet}
              today={help.today}
              locale={String(i18n?.language || "es").startsWith("en") ? "en" : "es"}
              info={info}
              speakAloud={help.spoken}
              onComplete={() => {
                setHelp(null);
                router.replace("/quick-add?guided=1");
              }}
              onRecords={() => {
                setHelp(null);
                router.push({ pathname: "/(tabs)/health", params: { section: "vet-record" } });
              }}
              onReminder={() => {
                setHelp(null);
                setText(t("smartEntry.help.reminderStart"));
              }}
            />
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
            // Kept above the keyboard while typing (QA 2026-12-12 R2-05).
            <KeyboardRevealTarget>
              <Button testID="quick-add-review" title={t("smartEntry.review")} onPress={handleReview} disabled={!canReview} />
            </KeyboardRevealTarget>
          )}
          {guided && !reading && (
            <Button testID="quick-add-guided-skip" variant="ghost" title={t("smartEntry.guided.skip")} onPress={nextQuestion} />
          )}
          <Text style={[TYPE.caption, { color: COLORS.mutedBrown, textAlign: "center" }]}>{t("smartEntry.disclaimer")}</Text>
        </>
      );
    }

    // Everything saved: the form gives way to what was saved, with one button out (nothing left to save twice).
    if (allDone) {
      return (
        <>
          {guidedHeader}
          <SavedSummary drafts={review.drafts.filter((d) => saved.has(d.id))} count={saved.size} />
          {guided ? (
            <Button testID="quick-add-guided-next" title={t("smartEntry.guided.next")} onPress={nextQuestion} />
          ) : (
            <Button testID="quick-add-done" title={t("smartEntry.done")} onPress={finish} />
          )}
          <Button testID="quick-add-start-over" variant="ghost" title={t("smartEntry.newEntry")} onPress={startOver} />
        </>
      );
    }

    return (
      <>
        {guidedHeader}
        <Text style={[TYPE.body, { color: COLORS.warmBrown }]}>{t("smartEntry.reviewIntro")}</Text>
        {conversation && !!talkLine && !followUp && (
          <View testID="quick-add-talk-line" accessibilityLiveRegion="polite" style={[card, { borderColor: COLORS.coral, borderWidth: 1.5 }]}>
            <Text style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800" }]}>{talkLine}</Text>
          </View>
        )}
        {!!followUp && !saving && (
          <FollowUpCard
            question={followUp}
            draft={review.drafts.find((d) => d.id === followUp.item_id)}
            remaining={followUps.length}
            today={review.today}
            locale={review.locale}
            pets={pets.map((p) => ({ id: p.id, name: p.name }))}
            info={info}
            speakAloud={review.spoken}
            conversation={conversation}
            lead={conversation && review.leadKey === questionKey(followUp) ? understood : null}
            disabled={saving}
            onAnswer={answerFollowUp}
            onSkip={skipFollowUp}
          />
        )}
        {review.drafts.map((draft) => (
          <ReviewItemCard
            compact={!showForm}
            key={draft.id}
            draft={draft}
            today={review.today}
            saved={saved.has(draft.id)}
            failed={!!result?.failed.includes(draft.id)}
            disabled={saving}
            onToggle={toggle}
            onChangeField={changeField}
            pets={pets.length > 1 ? pets.map((p) => ({ id: p.id, name: p.name })) : []}
            onChangePet={changePet}
            onSearch={openSearch}
            onBookVet={() => openSearch(t("smartEntry.followUp.bookVetQuery"))}
          />
        ))}
        <Button
          testID="quick-add-toggle-form"
          variant="ghost"
          title={t(showForm ? "smartEntry.followUp.hideForm" : "smartEntry.followUp.showForm")}
          onPress={() => setShowForm((v) => !v)}
          disabled={saving}
        />
        {!!result && (
          <View testID="quick-add-result" accessibilityLiveRegion="polite" style={card}>
            <Text style={[TYPE.body, { color: COLORS.warmBrown, fontWeight: "700" }]}>
              {result.failed.length === 0
                ? t("smartEntry.savedCount", { count: result.saved })
                : t("smartEntry.partial", { saved: result.saved, failed: result.failed.length })}
            </Text>
          </View>
        )}
        <Button
          testID="quick-add-save"
          title={chosen.length ? t("smartEntry.save", { count: chosen.length }) : t("smartEntry.saveNone")}
          onPress={handleSave}
          disabled={saving || chosen.length === 0 || !online}
          loading={saving}
        />
        {!online && <Text style={[TYPE.subhead, { color: COLORS.warmBrown }]}>{t("smartEntry.offlineSave")}</Text>}
        {/* Not now: what was said and the form stay as a draft on the Voice tab (kept as they change, see below). */}
        {!guided && chosen.length > 0 && (
          <Button testID="quick-add-save-draft" variant="ghost" title={t("smartEntry.saveDraft")} onPress={finish} disabled={saving} />
        )}
        <Button
          testID="quick-add-start-over"
          variant="ghost"
          title={t(saved.size > 0 ? "smartEntry.newEntry" : "smartEntry.editText")}
          onPress={startOver}
          disabled={saving}
        />
        {guided && (
          <Button testID="quick-add-guided-skip" variant="ghost" title={t("smartEntry.guided.skip")} onPress={nextQuestion} disabled={saving} />
        )}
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
