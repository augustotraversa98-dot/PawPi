import React, { useState, useCallback, useEffect, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Platform,
  ActivityIndicator,
  KeyboardAvoidingView,
  Keyboard,
  Alert,
  BackHandler,
} from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { defaultWeightUnit } from "@/utils/weightUnit";
import { parseWeight, parseWholeNumber } from "@/utils/decimal";
import { AGE_MAX_YEARS, hasInvalidAge } from "@/utils/petAgeForm";
import { ChevronLeft, Check } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { onOnboardingPhoto } from "@/utils/onboardingPhotoBus";
import UseDifferentAccountLink from "@/components/onboarding/UseDifferentAccountLink";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import BirthdayOrAgeField from "@/components/Pets/BirthdayOrAgeField";
import AdoptionDateField from "@/components/Pets/AdoptionDateField";
import BreedPicker from "@/components/BreedPicker";
import SpeciesPicker from "@/components/Pets/SpeciesPicker";
import { breedListFor, DEFAULT_SPECIES, normalizeSpecies, speciesEmoji } from "@/constants/species";
import { speciesT } from "@/utils/speciesCopy";
import { formatDisplayDate } from "@/utils/canonicalDateTime";
import { formatPetAge, getDisplayAgeParts } from "@/utils/petAge";
import useUser from "@/utils/auth/useUser";
import useUpload from "@/utils/useUpload";
import { useQueryClient } from "@tanstack/react-query";
import { getLocalPostDateString, normalizePostDate } from "@/utils/dateUtils";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { postOnboardingWelcome } from "@/utils/onboardingWelcome";
import useHandleAvailability, { canSaveHandle } from "@/hooks/useHandleAvailability";
import HandleAvailabilityHint from "@/components/HandleAvailabilityHint";
import {
  isHandleAcceptable,
  sanitizeHandleInput,
} from "@/utils/validateHandle";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  ELEVATION,
} from "@/constants/theme";
import { Card, PressableScale, PawMark } from "@/components/ui";
import {
  accountAlreadyHasPets,
  useLeaveOnboardingIfHasPets,
  noteWizardForExistingOwner,
  APP_HOME,
} from "@/utils/onboardingGuard";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { trackFunnel, trackTap } from "@/telemetry/track";
import { useFormTelemetry } from "@/telemetry/useFormTelemetry";
import { breedLabel } from "@/data/dogBreeds";
import { uuidv4 } from "@/telemetry/uuid";
import QuickSetupFlow from "@/components/onboarding/QuickSetupFlow";
import { useSmartEntryInfo } from "@/hooks/useSmartEntryStatus";
import VoiceSetupBar from "@/components/onboarding/VoiceSetupBar";
import { applyVoiceFields } from "@/utils/onboardingVoice";
import { firstNameOf } from "@/utils/smartEntry/catchUp";
import useSelectedPetStore from "@/store/selectedPetStore";

const TOTAL_STEPS = 8;
const REVIEW_STEP = TOTAL_STEPS - 1;

// One compact type scale for every onboarding step so titles never wrap into
// huge multi-line blocks and a field + the keyboard coexist on small phones.
const STEP_TITLE = { fontSize: 22, lineHeight: 27 };
const STEP_SUBTITLE = { fontSize: 14, lineHeight: 19 };

export { defaultWeightUnit };

// True while the software keyboard is up. The steps use it to drop decorative
// chrome (icon + subtitle) and the wizard uses it to move the footer into the
// scroll content so it can never float over the focused field.
function useKeyboardVisible() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const showEvt = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvt = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const show = Keyboard.addListener(showEvt, () => setVisible(true));
    const hide = Keyboard.addListener(hideEvt, () => setVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return visible;
}

// Shared step heading: small icon, title, optional subtitle. Icon + subtitle
// collapse while typing so the input keeps the room.
const StepHeader = ({ icon, title, subtitle }) => {
  const keyboardUp = useKeyboardVisible();
  return (
    <View>
      {keyboardUp || !icon ? null : typeof icon === "string" ? (
        <Text style={{ fontSize: 24, textAlign: "center", marginBottom: SPACING.xs }}>
          {icon}
        </Text>
      ) : (
        <View style={{ alignItems: "center", marginBottom: SPACING.xs }}>{icon}</View>
      )}
      <Text
        style={[
          TYPE.largeTitle,
          STEP_TITLE,
          { color: COLORS.warmBrown, marginBottom: SPACING.xs },
        ]}
      >
        {title}
      </Text>
      {keyboardUp || !subtitle ? (
        <View style={{ height: SPACING.sm }} />
      ) : (
        <Text
          style={[
            TYPE.headline,
            STEP_SUBTITLE,
            {
              color: COLORS.mutedBrown,
              fontWeight: "500",
              marginBottom: SPACING.md,
            },
          ]}
        >
          {subtitle}
        </Text>
      )}
    </View>
  );
};

// The only two real gender values onboarding accepts (no "unknown" — see
// StepGender). Single source of truth shared by the gate (below), the review
// step, and StepGender's option list, so a value StepGender can write and the
// value the gate checks for can never drift apart — that drift is exactly the
// shape of bug that would permanently disable Next after a valid tap.
export const GENDER_VALUES = ["female", "male"];

// The first required onboarding step whose field is still missing/invalid, or
// null when every required field (name, @handle, breed, age, gender, weight) is
// filled. Kept pure + exported so the gating is unit-testable and so the review
// step's "Create profile" guard and the per-step Next gate agree. Mirrors
// isProfileComplete() in utils/gettingStarted.js.
export function firstIncompleteRequiredStep(formData) {
  if (!formData.name.trim()) return 0;
  if (!isHandleAcceptable(formData.handle)) return 1;
  if (!formData.breed.trim()) return 2;
  // A birth date, or an estimated age (years OR months).
  if (!hasAgeAnswer(formData)) return 3;
  if (!GENDER_VALUES.includes(formData.gender)) return 4;
  if (enteredWeight(formData) === undefined) return 5;
  return null;
}

// A birth date, or an estimated age (years OR months) typed as whole numbers.
function hasAgeAnswer(formData) {
  if (formData.birthday) return true;
  const typed = formData.ageYears.trim() !== "" || formData.ageMonths.trim() !== "";
  return typed && !hasInvalidAge({ ...formData, birthdayUnknown: true });
}

// The typed weight as a number, or undefined while it is blank or not one plausible weight (utils/decimal.js).
function enteredWeight(formData) {
  return parseWeight(formData.weight, formData.weightUnit).value;
}

// Onboarding by voice: the step each mic answers (the handle step has none: the server suggests a free @handle).
export const VOICE_STEP_FIELD = Object.freeze({ 0: "name", 2: "breed", 3: "age", 4: "gender", 5: "weight", 6: "notes" });

// Whether a step already holds an answer (the optional notes step counts once something is written).
function stepAnswered(step, formData) {
  switch (step) {
    case 0:
      return !!formData.name.trim();
    case 1:
      return isHandleAcceptable(formData.handle);
    case 2:
      return !!formData.breed.trim();
    case 3:
      return hasAgeAnswer(formData);
    case 4:
      return GENDER_VALUES.includes(formData.gender);
    case 5:
      return enteredWeight(formData) !== undefined;
    case 6:
      return !!formData.notes.trim();
    default:
      return true;
  }
}

// After the owner said things by voice, Next skips the steps their words already answered: the first step after `step`
// still without an answer, else the review (where every field can still be edited).
export function nextUnansweredStep(step, formData) {
  for (let next = step + 1; next < REVIEW_STEP; next += 1) {
    if (!stepAnswered(next, formData)) return next;
  }
  return REVIEW_STEP;
}

// age_years to persist. A months-only puppy (e.g. "6 months", no years entered)
// still resolves to 0 — not null — so isProfileComplete()'s `age_years != null`
// check passes and the profile checklist item completes. "" years + "" months
// (birthday-only path) stays null and lets `birthday` satisfy the age signal.
export function computeAgeYears(formData) {
  // " " counts as blank (parseInt(" ") is NaN, sent as null).
  const years = parseWholeNumber(formData.ageYears).value;
  if (years !== undefined) return years;
  if (parseWholeNumber(formData.ageMonths).value !== undefined) return 0;
  return null;
}

// Saved progress from an earlier version may hold both a birthday and an estimate (they were two steps): the
// birthday wins. Progress with only an estimate opens on the estimate.
export function normalizeAgeAnswers(formData) {
  if (formData.birthday) {
    return { ...formData, birthdayUnknown: false, ageYears: "", ageMonths: "" };
  }
  if (formData.ageYears || formData.ageMonths) {
    return { ...formData, birthdayUnknown: true };
  }
  return formData;
}

// The age fields of the new pet: the exact birth date, or else the estimate (never both).
export function ageFieldsForNewPet(formData) {
  if (formData.birthday) {
    return { birthday: formData.birthday, age_years: null, age_months: null };
  }
  return {
    birthday: null,
    age_years: computeAgeYears(formData),
    age_months: parseWholeNumber(formData.ageMonths).value ?? null,
  };
}

function OnboardingScreen() {
  const insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardVisible();
  const scrollRef = useRef(null);
  const router = useRouter();
  // One Idempotency-Key per "create my dog" attempt, reused by every retry of it (a lost response, a double tap, a flaky connection), so the
  // server can never create a second row for the same dog. A different name = a different dog = a new key.
  const createAttemptRef = useRef(null);
  useLeaveOnboardingIfHasPets("onboarding");
  // Anonymous telemetry: the wizard is the "onboarding" form (steps step_0..step_7) and the activation funnel's
  // onboarding_dog_details step. Additive only.
  const formTelemetry = useFormTelemetry("onboarding", { step: "step_0" });
  useEffect(() => {
    trackFunnel("activation", "onboarding_dog_details", { once: true });
  }, []);
  const { t, i18n } = useTranslation();
  const smartEntryInfo = useSmartEntryInfo();
  const { data: user } = useUser();
  const [upload, { loading: uploading }] = useUpload();
  const queryClient = useQueryClient();

  // Order (0178): name + kind of pet (step 0) → the photo screen opens on top ("Let's meet Mango 🐱") while this
  // wizard moves to step 1 underneath; the photo screen comes back here and hands over the photo (onboardingPhotoBus).
  // Opened fresh from the photo screen (restart / deep link: no wizard underneath) → resume after the name step.
  const { step: stepParam } = useLocalSearchParams?.() ?? {};
  const [currentStep, setCurrentStep] = useState(stepParam === "1" ? 1 : 0);
  useEffect(() => {
    if (currentStep > 0 && currentStep < TOTAL_STEPS) {
      formTelemetry.step(`step_${currentStep}`);
    }
  }, [currentStep, formTelemetry]);
  const [formData, setFormData] = useState({
    photo: null,
    // The kind of pet (0178): asked first, on the name step. Dog is pre-selected (one tap less for most owners).
    species: DEFAULT_SPECIES,
    name: "",
    handle: "",
    breed: "",
    // The birth date, or (birthdayUnknown) an estimated age. The adoption date is separate and optional.
    birthdayUnknown: false,
    birthday: "",
    ageYears: "",
    ageMonths: "",
    gender: "",
    weight: "",
    weightUnit: defaultWeightUnit(),
    adoptionDate: "",
    notes: "",
  });
  // Free handles generated by the SERVER from the pet's name (GET /api/pets/handle-suggestions) —
  // guaranteed available when fetched; the first one pre-fills the field until the user types.
  const [suggestedHandles, setSuggestedHandles] = useState([]);
  const autoHandleRef = useRef("");
  // Live availability of the handle on screen (checking / available / taken / invalid /
  // unverified). Next only unlocks for a handle the server cleared (or could not check — the
  // server re-checks on save and answers a friendly 409 if it lost a race).
  const handleAvail = useHandleAvailability(formData.handle, {
    enabled: currentStep === 1,
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  // E6: the "ring started" payoff shown on the success screen (streak day 1 + welcome paw).
  const [welcome, setWelcome] = useState(null);
  // The dog just created: the focus / quick-setup / recap steps run against it (QuickSetupFlow).
  const [createdPet, setCreatedPet] = useState(null);

  // Load saved photo from photo onboarding step
  useEffect(() => {
    async function loadSavedData() {
      try {
        const savedPhoto = await AsyncStorage.getItem("onboarding_pet_photo");
        if (savedPhoto && !cancelledLoad) {
          setFormData((prev) => ({ ...prev, photo: savedPhoto }));
        }

        // Check for partially completed profile
        const savedProfile = await AsyncStorage.getItem("onboarding_progress");
        if (savedProfile) {
          const parsed = JSON.parse(savedProfile);
          // Only merge a real object — a malformed/partial value (null, a bare
          // string/number, or an array) would otherwise throw when destructured.
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            // onboarding_pet_photo is the source of truth for the photo (a data:
            // URL on web, a file:// uri on native). Don't let a stale photo in
            // onboarding_progress — e.g. a revoked blob: URL from an earlier
            // session — overwrite it.
            const { photo: _ignore, ...rest } = parsed;
            setFormData((prev) => normalizeAgeAnswers({ ...prev, ...rest }));
          }
        }
      } catch (error) {
        console.error("Error loading saved data:", error);
      }
    }
    let cancelledLoad = false;
    loadSavedData();
    // The photo screen (opened on top after the name step) hands its choice back here: a photo, or null on Skip.
    const unsubscribe = onOnboardingPhoto((photo) => {
      cancelledLoad = true;
      setFormData((prev) => ({ ...prev, photo: photo || null }));
    });
    return unsubscribe;
  }, []);

  // Save progress, debounced so typing in a field (name, weight, notes, a
  // custom handle) writes to disk once per pause instead of once per
  // keystroke — a JSON.stringify + AsyncStorage write on every character was
  // needless I/O on the hot path of every text field in the wizard.
  // .catch keeps a storage failure (e.g. disk full) from surfacing as an
  // unhandled promise rejection — this is a best-effort resume cache, never
  // required for onboarding to keep working.
  useEffect(() => {
    if (currentStep === 0 || !formData.name) return;
    const id = setTimeout(() => {
      AsyncStorage.setItem("onboarding_progress", JSON.stringify(formData)).catch(
        (error) => console.error("Error saving onboarding progress:", error),
      );
    }, 400);
    return () => clearTimeout(id);
  }, [currentStep, formData]);

  // Ask the server for free handles built from the pet name (and breed) when the handle step opens
  // or the name changes. The first one pre-fills the field while the user hasn't chosen their own.
  useEffect(() => {
    if (currentStep !== 1 || !formData.name.trim()) return undefined;
    let cancelled = false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    const qs = `name=${encodeURIComponent(formData.name.trim())}&breed=${encodeURIComponent(formData.breed || "")}`;
    Promise.resolve(fetch(`/api/pets/handle-suggestions?${qs}`, { signal: controller.signal }))
      .then((res) => (res?.ok ? res.json() : null))
      .then((body) => {
        const list = Array.isArray(body?.suggestions) ? body.suggestions : [];
        if (cancelled || list.length === 0) return;
        setSuggestedHandles(list);
        setFormData((prev) => {
          // Only fill an empty field, or replace a value WE filled earlier (name was edited).
          if (prev.handle && prev.handle !== autoHandleRef.current) return prev;
          autoHandleRef.current = list[0];
          return { ...prev, handle: list[0] };
        });
      })
      .catch(() => {})
      .finally(() => clearTimeout(timeoutId));
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timeoutId);
    };
    // breed is deliberately not a dependency: it is chosen AFTER this step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.name, currentStep]);

  const goToStep = (step) => {
    setCurrentStep(step);
  };

  const nextStep = () => {
    // Every required step is gated by canGoNext(); the Next button is disabled
    // while invalid, and this guard blocks programmatic advances (e.g. Skip) too
    // so we never silently create an incomplete profile.
    if (!canGoNext()) {
      return;
    }

    if (currentStep === 0) {
      // The photo screen comes next and greets the pet by name; this wizard waits at step 1 underneath.
      setCurrentStep(1);
      router.push({ pathname: "/onboarding-photo", params: { name: formData.name.trim(), species: formData.species } });
      return;
    }

    if (currentStep < TOTAL_STEPS - 1) {
      setCurrentStep(voiceUsedRef.current ? nextUnansweredStep(currentStep, formData) : currentStep + 1);
    }
  };

  // Onboarding by voice (only while Quick add is on for this person): what the owner said fills the form, and the wizard
  // moves on by itself when it answered the step on screen. Typing stays available on every step.
  const voiceUsedRef = useRef(false);
  const [voiceAdvance, setVoiceAdvance] = useState(0);
  const [spokeLast, setSpokeLast] = useState(false);
  // The first voice step after the pet has a name: it opens with "hablemos de Mango" (once).
  const [introStep, setIntroStep] = useState(null);
  const onVoiceFields = useCallback(
    (fields) => {
      voiceUsedRef.current = true;
      setFormData((prev) => applyVoiceFields(prev, fields, { t, lang: i18n?.language }).formData);
      setVoiceAdvance((n) => n + 1);
    },
    [t, i18n?.language],
  );
  useEffect(() => {
    if (voiceAdvance === 0) return;
    if (stepAnswered(currentStep, formData)) nextStep();
    // Runs once per spoken answer, after the form holds it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceAdvance]);

  const prevStep = () => {
    if (currentStep > 0) {
      setCurrentStep(currentStep - 1);
      return;
    }
    // Step 0 (name) is the first screen of onboarding: Back pops to whatever opened it (or the photo screen when
    // this wizard was reopened from it), and does nothing when there is no history.
    if (router.canGoBack?.()) {
      router.back();
    }
  };

  const skipStep = () => {
    nextStep();
  };

  // Android hardware Back / back gesture inside the wizard goes to the PREVIOUS STEP (like the on-screen arrow)
  // instead of leaving the whole wizard for the photo screen. Step 0 keeps the default (pop to the photo screen);
  // the success screen swallows it (the dog exists; the buttons lead on).
  const prevStepRef = useRef(null);
  prevStepRef.current = prevStep;
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (currentStep === TOTAL_STEPS) return true;
      if (currentStep > 0) {
        prevStepRef.current?.();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [currentStep]);

  const handleComplete = async () => {
    // The review step lets the user jump back and edit any field, so re-check
    // every required field here and route to the first gap instead of creating
    // an incomplete profile.
    const firstGap = firstIncompleteRequiredStep(formData);
    if (firstGap != null) {
      setCurrentStep(firstGap);
      return;
    }

    setIsSubmitting(true);

    // Never create a (duplicate) dog for an account that already has one — see onboardingGuard.
    if (await accountAlreadyHasPets()) {
      noteWizardForExistingOwner("submit", "onboarding");
      setIsSubmitting(false);
      router.replace(APP_HOME);
      return;
    }

    try {
      console.log("[Onboarding] ========================================");
      console.log("[Onboarding] Starting onboarding completion...");
      console.log("[Onboarding] Form data:", formData);

      let uploadedAvatarUrl = null;

      // Step 1: Upload photo if exists
      if (formData.photo) {
        console.log("[Onboarding] Step 1: Uploading pet photo...");
        console.log("[Onboarding] Photo URI:", formData.photo);

        const uploadResult = await upload({
          reactNativeAsset: {
            uri: formData.photo,
            name: `pet-avatar-${Date.now()}.jpg`,
            mimeType: "image/jpeg",
          },
        });

        console.log("[Onboarding] Upload result:", uploadResult);

        if (uploadResult.error) {
          console.error(
            "[Onboarding] ERROR: Photo upload failed:",
            uploadResult.error,
          );
          throw new Error(`Photo upload failed: ${uploadResult.error}`);
        }

        if (!uploadResult.url) {
          console.error(
            "[Onboarding] ERROR: Upload succeeded but no URL returned",
          );
          throw new Error("Photo upload succeeded but no URL was returned");
        }

        uploadedAvatarUrl = uploadResult.url;
        console.log("[Onboarding] ✅ Photo uploaded successfully");
        console.log("[Onboarding] Uploaded URL:", uploadedAvatarUrl);
      } else {
        console.log("[Onboarding] No photo to upload, skipping...");
      }

      // Step 2: Create pet profile
      console.log("[Onboarding] Step 2: Creating pet profile...");

      const finalProfile = {
        name: formData.name.trim(),
        handle: formData.handle || suggestedHandles[0] || `user${Date.now()}`,
        avatar_url: uploadedAvatarUrl,
        species: normalizeSpecies(formData.species),
        breed: formData.breed || null,
        ...ageFieldsForNewPet(formData),
        gender: formData.gender || null,
        weight: enteredWeight(formData) ?? null,
        weight_unit: formData.weightUnit || defaultWeightUnit(),
        adoption_date: formData.adoptionDate || null,
        notes: formData.notes || null,
      };

      console.log(
        "[Onboarding] Pet profile payload:",
        JSON.stringify(finalProfile, null, 2),
      );

      const attemptName = String(finalProfile.name ?? "").trim().toLowerCase();
      if (!createAttemptRef.current || createAttemptRef.current.name !== attemptName) {
        createAttemptRef.current = { key: uuidv4(), name: attemptName };
      }
      const petResponse = await fetch("/api/pets", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": createAttemptRef.current.key },
        body: JSON.stringify(finalProfile),
      });

      if (!petResponse.ok) {
        const errorData = await petResponse.json();
        console.error("[Onboarding] ERROR: Failed to create pet:", errorData);
        // Someone took the handle between the live check and now (or it was rejected): send the
        // user back to the handle step with fresh alternatives instead of a raw error.
        if (errorData?.code === "handle_taken" || errorData?.code === "handle_invalid") {
          handleAvail.markTaken(formData.handle, errorData.alternatives);
          setCurrentStep(1);
          Alert.alert(t("onboarding.handleSaveTaken"));
          return;
        }
        throw new Error(errorData.error || "Failed to create pet profile");
      }

      const { pet } = await petResponse.json();
      setCreatedPet(pet);
      console.log("[Onboarding] ✅ Pet profile created successfully");
      console.log("[Onboarding] Pet ID:", pet.id);
      console.log("[Onboarding] Pet name:", pet.name);

      // From here on the dog EXISTS. Nothing below may turn that into a "could not save" error (the owner would
      // retry and be bounced home, thinking the dog was lost): each follow-up step is best-effort.
      try {
        // Invalidate pets query so Feed will fetch the newly created pet
        await queryClient.invalidateQueries({ queryKey: ["pets"] });
        await queryClient.refetchQueries({ queryKey: ["pets"] });

        // Step 3: Mark onboarding as completed
        const profileResponse = await fetch("/api/user-profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ onboarding_completed: true }),
        });
        if (!profileResponse.ok) {
          console.error("[Onboarding] WARNING: Failed to update user profile");
        }
      } catch (followUpError) {
        console.error("[Onboarding] WARNING: refresh / profile update failed:", followUpError?.message);
      }

      // Step 4: Save to AsyncStorage as backup/cache
      console.log("[Onboarding] Step 4: Saving to AsyncStorage...");
      await AsyncStorage.setItem("pet_profile", JSON.stringify(pet)).catch(() => {});
      await AsyncStorage.setItem("has_completed_onboarding", "true").catch(() => {});
      console.log("[Onboarding] ✅ AsyncStorage updated");

      // Step 5: Create first daily moment if user chose to post
      const shouldCreateMoment = await AsyncStorage.getItem(
        "create_first_moment",
      ).catch(() => null);
      console.log(
        "[Onboarding] Step 5: Checking if should create first moment...",
      );
      console.log("[Onboarding] create_first_moment flag:", shouldCreateMoment);
      console.log("[Onboarding] Has uploaded avatar:", !!uploadedAvatarUrl);

      if (shouldCreateMoment === "true" && uploadedAvatarUrl) {
        try {
          console.log("[Onboarding] Creating first daily moment post...");

          const today = getLocalPostDateString();
          console.log("[Onboarding] Today's date:", today);

          // Check if daily post already exists
          console.log("[Onboarding] Checking for existing daily post...");
          const checkResponse = await fetch("/api/posts?limit=50");
          const checkData = await checkResponse.json();
          const existingDailyPost = checkData.posts?.find(
            (p) =>
              p.pet_id === pet.id && p.is_daily_update && normalizePostDate(p.post_date) === today,
          );

          if (existingDailyPost) {
            console.log(
              "[Onboarding] ⚠️ Daily post already exists, skipping creation",
            );
            console.log("[Onboarding] Existing post ID:", existingDailyPost.id);
          } else {
            console.log(
              "[Onboarding] No existing daily post, creating new one...",
            );

            const postPayload = {
              pet_id: pet.id,
              image_url: uploadedAvatarUrl,
              // Stored post text: in the owner's app language, never a fixed English sentence.
              caption: t("onboarding.firstMomentCaption", { name: finalProfile.name }),
              is_daily_update: true,
            };

            console.log(
              "[Onboarding] Post payload:",
              JSON.stringify(postPayload, null, 2),
            );

            const postResponse = await fetch("/api/posts", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(postPayload),
            });

            if (!postResponse.ok) {
              const errorData = await postResponse.json();
              console.error(
                "[Onboarding] WARNING: Failed to create first post:",
                errorData,
              );
            } else {
              const postData = await postResponse.json();
              trackFunnel("activation", "first_post", { once: true });
              console.log(
                "[Onboarding] ✅ First daily moment created successfully",
              );
              console.log("[Onboarding] Post ID:", postData.post?.id);

              // E6: the moment closed today's Moment segment — now START THE RING: seed the day-1
              // streak + the labelled "PawPi Welcome" first paw. Honest, idempotent, never blocks.
              const welcomeResult = await postOnboardingWelcome({
                postId: postData.post?.id,
                petId: pet.id,
              });
              if (welcomeResult) setWelcome(welcomeResult);

              // Refetch query caches and wait for completion to ensure Feed sees the new post
              console.log("[Onboarding] Refetching feed query caches...");
              await queryClient.refetchQueries({ queryKey: ["posts"] });
              await queryClient.refetchQueries({
                queryKey: ["today-daily-update"],
              });
              console.log("[Onboarding] ✅ Query caches refetched and updated");
            }
          }

        } catch (momentError) {
          // The first moment is a bonus: a failure here must not hide that the dog was created.
          console.error("[Onboarding] WARNING: first moment failed:", momentError?.message);
        }
        await AsyncStorage.removeItem("create_first_moment").catch(() => {});
      } else {
        console.log("[Onboarding] Skipping first moment creation");
        console.log("[Onboarding]   - shouldCreateMoment:", shouldCreateMoment);
        console.log("[Onboarding]   - uploadedAvatarUrl:", uploadedAvatarUrl);
      }

      // Step 6: Clean up progress
      console.log("[Onboarding] Step 6: Cleaning up...");
      await AsyncStorage.removeItem("onboarding_progress").catch(() => {});
      await AsyncStorage.removeItem("onboarding_pet_photo").catch(() => {});
      console.log("[Onboarding] ✅ Cleanup complete");

      console.log("[Onboarding] ========================================");
      console.log("[Onboarding] ✅ ONBOARDING COMPLETE!");
      console.log("[Onboarding] ========================================");

      // Anonymous telemetry: the wizard finished and the dog exists.
      formTelemetry.complete("done");
      trackFunnel("activation", "onboarding_done", { once: true });

      // Show success screen
      setCurrentStep(TOTAL_STEPS);
    } catch (error) {
      console.error("[Onboarding] ========================================");
      console.error("[Onboarding] FATAL ERROR:");
      console.error("[Onboarding] Error message:", error.message);
      console.error("[Onboarding] Error stack:", error.stack);
      console.error("[Onboarding] ========================================");
      formTelemetry.error(`step_${REVIEW_STEP}`);
      Alert.alert(t("common.error"), friendlyErrorMessage(error, "onboarding.saveProfileError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Recap → "See {dog}'s reminders": Health → Today, with the routines / vet reminders just created read fresh.
  const goToRoutines = async () => {
    if (createdPet?.id != null) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["routines", String(createdPet.id)] }),
        queryClient.invalidateQueries({ queryKey: ["vet-appointments"] }),
        queryClient.invalidateQueries({ queryKey: ["vet-appointment-reminders"] }),
      ]).catch(() => {});
    }
    router.replace("/(tabs)/health?section=today");
  };

  // Guided Quick add about the dog just created (only offered when Quick add is on for this person).
  const smartEntryOn = smartEntryInfo.enabled;
  const goToGuidedVoice = async () => {
    if (createdPet?.id == null) return;
    await queryClient.invalidateQueries({ queryKey: ["pets"] }).catch(() => {});
    useSelectedPetStore.getState().setSelectedPetId(createdPet.id);
    router.replace("/quick-add?guided=1");
  };

  const goToFeed = async () => {
    try {
      // Reset all queries (clears cache and forces fresh fetch)
      console.log("[Onboarding] Resetting all queries before navigation...");
      await Promise.all([
        queryClient.resetQueries({ queryKey: ["pets"] }),
        queryClient.resetQueries({ queryKey: ["posts"] }),
        queryClient.resetQueries({ queryKey: ["today-daily-update"] }),
      ]);

      // Add small delay to ensure queries complete
      await new Promise((resolve) => setTimeout(resolve, 500));

      console.log("[Onboarding] ✅ All queries reset, navigating to feed...");
      router.replace("/(tabs)");
    } catch (error) {
      console.error("[Onboarding] Error resetting queries:", error);
      router.replace("/(tabs)"); // Navigate anyway
    }
  };

  const progressPercent = ((currentStep + 1) / TOTAL_STEPS) * 100;

  // Onboarding by voice: a mic on top of each step it can answer. The first step invites the whole description.
  const voiceField = smartEntryOn ? VOICE_STEP_FIELD[currentStep] : undefined;
  const voicePetName = formData.name.trim() || speciesT(t, formData.species, "onboarding.yourDog");
  const VOICE_QUESTION = {
    breed: breedListFor(formData.species) !== null ? "onboarding.breedTitle" : "species.kindTitle",
    age: "onboarding.ageTitle",
    gender: "onboarding.genderTitle",
    weight: "onboarding.weightTitle",
    notes: "onboarding.notesTitle",
  };
  // Personal: the owner's first name on the first step, then "hablemos de Mango" once, on the first step after the pet has a name.
  const voicePerson = firstNameOf(user?.name);
  useEffect(() => {
    if (introStep === null && voiceField && currentStep !== 0 && formData.name.trim()) setIntroStep(currentStep);
  }, [introStep, voiceField, currentStep, formData.name]);
  const voiceIntro =
    voiceField && introStep === currentStep && formData.name.trim()
      ? t(voicePerson ? "onboarding.voice.letsTalkNamed" : "onboarding.voice.letsTalk", { person: voicePerson, name: formData.name.trim() })
      : null;
  const voiceBar = voiceField ? (
    <VoiceSetupBar
      asking={voiceField}
      hero={currentStep === 0}
      person={voicePerson}
      intro={voiceIntro}
      question={VOICE_QUESTION[voiceField] ? t(VOICE_QUESTION[voiceField], { name: voicePetName }) : null}
      speakAloud={spokeLast}
      info={smartEntryInfo}
      keyterms={formData.name.trim() ? [formData.name.trim()] : []}
      onSpoken={() => setSpokeLast(true)}
      onFields={onVoiceFields}
    />
  ) : null;

  // Render different steps
  const renderStep = () => {
    switch (currentStep) {
      case 0:
        return <StepName formData={formData} setFormData={setFormData} onSubmit={nextStep} />;
      case 1:
        return (
          <StepHandle
            formData={formData}
            setFormData={setFormData}
            suggestedHandles={suggestedHandles}
            availability={handleAvail}
            onSubmit={nextStep}
          />
        );
      case 2:
        return <StepBreed formData={formData} setFormData={setFormData} />;
      case 3:
        return <StepAge formData={formData} setFormData={setFormData} />;
      case 4:
        return <StepGender formData={formData} setFormData={setFormData} />;
      case 5:
        return <StepWeight formData={formData} setFormData={setFormData} />;
      case 6:
        return <StepNotes formData={formData} setFormData={setFormData} />;
      case 7:
        return <StepReview formData={formData} goToStep={goToStep} />;
      case TOTAL_STEPS:
        // Focus → optional Tracking / Health quick-setup → recap. Without the created pet (should not happen) the
        // plain success screen still lands the owner in the app.
        return createdPet?.id != null ? (
          <QuickSetupFlow
            pet={createdPet}
            dogName={formData.name.trim() || createdPet.name || speciesT(t, formData.species, "onboarding.yourDogCap")}
            welcome={welcome}
            // Required lazily: the store pulls in the shared query client, which this screen does not otherwise need.
            addRoutine={(routine) => require("@/store/routinesStore").default.getState().addRoutine(routine)}
            onSeeReminders={goToRoutines}
            onGoToApp={goToFeed}
            onTalkToLog={smartEntryOn ? goToGuidedVoice : undefined}
          />
        ) : (
          <StepSuccess
            formData={formData}
            welcome={welcome}
            goToRoutines={goToRoutines}
            goToFeed={goToFeed}
          />
        );
      default:
        return null;
    }
  };

  // Required steps aligned with isProfileComplete() so a new dog completes the
  // "Set up your dog's profile" checklist item at creation: name, @handle, breed,
  // age (a birth date OR an estimate), a real gender (male/female), and a weight.
  const canGoNext = () => {
    switch (currentStep) {
      case 0:
        return formData.name.trim().length > 0;
      case 1:
        // Local format check AND the live server check must have cleared THIS exact handle
        // (blocks the debounce window + a taken result, and re-locks the instant the text
        // changes again — the hook only reports a verdict for the string it was fetched for).
        return isHandleAcceptable(formData.handle) && canSaveHandle(handleAvail.status);
      case 2:
        return formData.breed.trim().length > 0;
      case 3:
        // A birth date, or an estimated age (years OR months), so rescue/adopted dogs with
        // an unknown birth date can still complete it.
        return hasAgeAnswer(formData);
      case 4:
        return GENDER_VALUES.includes(formData.gender);
      case 5:
        return enteredWeight(formData) !== undefined;
      default:
        return true;
    }
  };

  // Inline validation copy for the current step (EN+ES) — shown above the CTA
  // while the required field is missing/invalid. Empty string = nothing to show.
  const validationMessage = () => {
    if (canGoNext()) return "";
    switch (currentStep) {
      case 0:
        return speciesT(t, formData.species, "onboarding.validation.name");
      case 2:
        return t("onboarding.validation.breed");
      case 3:
        return hasInvalidAge({ ...formData, birthdayUnknown: true })
          ? t("common.invalidAge", { max: AGE_MAX_YEARS })
          : t("onboarding.validation.age");
      case 4:
        return t("onboarding.validation.gender");
      case 5: {
        const typed = parseWeight(formData.weight, formData.weightUnit);
        return typed.invalid
          ? t("common.invalidWeight", { max: typed.max, unit: typed.unit })
          : t("onboarding.validation.weight");
      }
      // Step 1 (handle) renders its own specific inline error inside StepHandle.
      default:
        return "";
    }
  };

  // Only the notes step (6) is optional. The optional adoption date sits on the age step (3), under the
  // birth date (Tats, 2026-12-11: three steps apart it looked like a bug), so that step has no Skip.
  const isOptionalStep = currentStep === 6;

  if (currentStep === TOTAL_STEPS) {
    // Success screen - full screen, no navigation
    return renderStep();
  }

  const footerInScroll = keyboardVisible && currentStep !== 2 && currentStep !== REVIEW_STEP;
  const footer = (
    <View
      style={
        footerInScroll
          ? { paddingTop: SPACING.lg, paddingBottom: SPACING.md }
          : {
              backgroundColor: COLORS.cream,
              paddingHorizontal: SPACING.xxl,
              paddingTop: keyboardVisible ? SPACING.sm : SPACING.lg,
              // Keyboard covers the home-indicator inset, so don't reserve it.
              paddingBottom: keyboardVisible ? SPACING.sm : insets.bottom + SPACING.lg,
              borderTopWidth: 1,
              borderTopColor: MATERIALS.hairline,
            }
      }
    >
      {currentStep === REVIEW_STEP ? (
        // Review step - show "Create Profile" button
        <PressableScale
          accessibilityRole="button"
          trackId="onboarding_done"
          onPress={handleComplete}
          disabled={isSubmitting}
          style={{
            backgroundColor: COLORS.coral,
            borderRadius: RADIUS.control,
            height: 56,
            flexDirection: "row",
            justifyContent: "center",
            alignItems: "center",
            shadowColor: COLORS.coral,
            ...ELEVATION.sm,
            gap: SPACING.sm,
          }}
        >
          {isSubmitting ? (
            <ActivityIndicator color="#FFF" />
          ) : (
            <>
              <Text style={[TYPE.headline, { color: "#FFF" }]}>
                {t("onboarding.createProfile", {
                  name: formData.name.trim() || speciesT(t, formData.species, "onboarding.yourDog"),
                })}
              </Text>
              <Check size={22} color="#FFF" />
            </>
          )}
        </PressableScale>
      ) : (
        <>
          {/* Inline validation — explains what's missing before the CTA. */}
          {validationMessage() ? (
            <Text
              testID="onboarding-validation"
              style={[
                TYPE.callout,
                {
                  color: COLORS.coral,
                  fontWeight: "700",
                  textAlign: "center",
                  marginBottom: SPACING.md,
                },
              ]}
            >
              {validationMessage()}
            </Text>
          ) : null}

          {/* Next button */}
          <PressableScale
            accessibilityRole="button"
            testID="onboarding-next"
            onPress={nextStep}
            disabled={!canGoNext()}
            style={{
              backgroundColor: canGoNext()
                ? COLORS.coral
                : MATERIALS.surfaceSunken,
              borderRadius: RADIUS.control,
              height: 56,
              justifyContent: "center",
              alignItems: "center",
              shadowColor: canGoNext() ? COLORS.coral : "transparent",
              ...(canGoNext() ? ELEVATION.sm : ELEVATION.none),
              marginBottom: isOptionalStep ? SPACING.md : 0,
            }}
          >
            <Text
              style={[
                TYPE.headline,
                { color: canGoNext() ? "#FFF" : COLORS.mutedBrown },
              ]}
            >
              {t("onboarding.next")}
            </Text>
          </PressableScale>

          {/* Skip button for optional steps */}
          {isOptionalStep && (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => {
                trackTap("onboarding_skip");
                skipStep();
              }}
              style={{
                paddingVertical: 14,
                alignItems: "center",
              }}
            >
              <Text
                style={[
                  TYPE.headline,
                  {
                    color: COLORS.mutedBrown,
                    textDecorationLine: "underline",
                  },
                ]}
              >
                {t("onboarding.skip")}
              </Text>
            </TouchableOpacity>
          )}
        </>
      )}
    </View>
  );

  return (
    // Full-screen route (not a pageSheet), so RN's standard KeyboardAvoidingView
    // reliably shrinks the container to lift the footer's "Continue" above the
    // keyboard. The inner KeyboardAwareScrollView then scrolls the focused field
    // into view within that shortened viewport (it's built to cooperate with an
    // ancestor keyboard-avoider).
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: COLORS.cream }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <View style={{ flex: 1, paddingTop: insets.top + 10 }}>
        {/* Header with progress */}
        <View style={{ paddingHorizontal: SPACING.xxl, marginBottom: SPACING.xl }}>
          {/* Back button and step counter */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: SPACING.md,
            }}
          >
            <PressableScale
              testID="onboarding-back"
              onPress={prevStep}
              accessibilityRole="button"
              accessibilityLabel={t("onboarding.back")}
              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                backgroundColor: MATERIALS.surfaceSunken,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              {/* Always enabled: on step 0 it returns to the photo screen, on
                  later steps it goes to the previous wizard step. */}
              <ChevronLeft size={24} color={COLORS.warmBrown} />
            </PressableScale>

            <View style={{ alignItems: "flex-end" }}>
              <Text style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>
                {t("onboarding.stepOf", {
                  current: currentStep + 1,
                  total: TOTAL_STEPS,
                })}
              </Text>
              <UseDifferentAccountLink style={{ paddingVertical: 2 }} />
            </View>
          </View>

          {/* Progress bar */}
          <View
            style={{
              height: 6,
              backgroundColor: MATERIALS.surfaceSunken,
              borderRadius: 3,
              overflow: "hidden",
            }}
          >
            <View
              style={{
                height: "100%",
                backgroundColor: COLORS.coral,
                width: `${progressPercent}%`,
              }}
            />
          </View>
        </View>

        {/* Step content — KeyboardAwareScrollView keeps the focused input above
            the keyboard so no field is hidden behind it (ticket 2.35). */}
        {currentStep === 2 ? (
          // Breed step: the picker owns its own results FlatList, so it must
          // not sit inside the scroll view (nested same-axis scroll collapses).
          <View style={{ flex: 1, paddingHorizontal: SPACING.xxl }}>
            {voiceBar}
            {renderStep()}
          </View>
        ) : (
          <KeyboardAwareScrollView
            ref={scrollRef}
            style={{ flex: 1 }}
            contentContainerStyle={{
              paddingHorizontal: SPACING.xxl,
              paddingBottom: SPACING.xxl,
            }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {voiceBar}
            {renderStep()}
            {footerInScroll ? footer : null}
          </KeyboardAwareScrollView>
        )}

        {/* Bottom buttons — pinned below the content while no keyboard is up.
            With the keyboard open the same footer moves INTO the scroll content
            (below) so it scrolls with the field instead of floating over it. */}
        {!footerInScroll ? footer : null}
      </View>
    </KeyboardAvoidingView>
  );
}

// Step 1: Dog Name (Required)
const StepName = ({ formData, setFormData, onSubmit }) => {
  const { t } = useTranslation();
  const inputRef = useRef(null);

  // Ticket 2.63: no auto-focus — the field is tappable; the keyboard opens on tap.

  return (
    <View style={{ flex: 1, paddingTop: SPACING.xs }}>
      <View style={{ marginBottom: SPACING.lg }}>
        <SpeciesPicker
          title={t("species.pickerTitle")}
          value={formData.species}
          onChange={(species) =>
            // A breed from the other species' list would be wrong: clear it when the kind of pet changes.
            setFormData((prev) =>
              prev.species === species ? prev : { ...prev, species, breed: "" },
            )
          }
        />
      </View>
      <StepHeader
        icon={speciesEmoji(formData.species)}
        title={speciesT(t, formData.species, "onboarding.nameTitle")}
        subtitle={t("onboarding.nameSubtitle")}
      />
      <TextInput
        ref={inputRef}
        testID="onboarding-name"
        style={[
          TYPE.title,
          {
            backgroundColor: MATERIALS.surfaceSunken,
            borderRadius: RADIUS.control,
            padding: SPACING.lg,
            fontSize: 22,
            fontWeight: "600",
            color: COLORS.warmBrown,
            borderWidth: 2,
            borderColor: formData.name ? COLORS.coral : MATERIALS.hairline,
          },
        ]}
        placeholder={t("onboarding.namePlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        value={formData.name}
        onChangeText={(text) =>
          setFormData((prev) => ({ ...prev, name: text }))
        }
        autoCapitalize="words"
        returnKeyType="next"
        onSubmitEditing={onSubmit}
        accessibilityLabel={speciesT(t, formData.species, "onboarding.nameTitle")}
      />
    </View>
  );
};

// Step 2: Pet Handle (Suggested)
const StepHandle = ({
  formData,
  setFormData,
  suggestedHandles,
  availability,
  onSubmit,
}) => {
  const { t } = useTranslation();
  const dogName = formData.name.trim() || speciesT(t, formData.species, "onboarding.yourDog");

  return (
    <View style={{ flex: 1, paddingTop: SPACING.xs }}>
      <StepHeader
        icon="@"
        title={t("onboarding.handleTitle", { name: dogName })}
        subtitle={t("onboarding.handleSubtitle", { name: dogName })}
      />

      {/* Suggested handles — compact rows so all suggestions AND the
          "Or create your own" input stay visible on one screen (iPhone SE). */}
      {suggestedHandles.length > 0 && (
        <View style={{ marginBottom: SPACING.lg }}>
          <Text
            style={[
              TYPE.callout,
              { fontWeight: "700", color: COLORS.mutedBrown, marginBottom: SPACING.sm },
            ]}
          >
            {t("onboarding.handleSuggested")}
          </Text>
          <View style={{ gap: SPACING.xs }}>
            {suggestedHandles.map((handle, index) => {
              const selected = formData.handle === handle;
              return (
                <PressableScale
                  key={index}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`@${handle}`}
                  onPress={() => {
                    setFormData((prev) => ({ ...prev, handle }));
                  }}
                  style={{
                    backgroundColor: selected ? COLORS.coral : MATERIALS.surfaceSunken,
                    paddingVertical: 9,
                    paddingHorizontal: SPACING.lg,
                    borderRadius: RADIUS.control,
                    borderWidth: 2,
                    borderColor: selected ? COLORS.coral : MATERIALS.hairline,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <Text
                    style={[
                      TYPE.callout,
                      {
                        flexShrink: 1,
                        fontWeight: "600",
                        color: selected ? "#FFF" : COLORS.warmBrown,
                      },
                    ]}
                  >
                    @{handle}
                  </Text>
                  {/* Check makes the selected row unambiguous beyond the fill. */}
                  {selected ? <Check size={18} color="#FFF" /> : null}
                </PressableScale>
              );
            })}
          </View>
        </View>
      )}

      {/* Custom handle input */}
      <Text
        style={[
          TYPE.callout,
          { fontWeight: "700", color: COLORS.mutedBrown, marginBottom: SPACING.sm },
        ]}
      >
        {t("onboarding.handleCreateOwn")}
      </Text>
      <TextInput
        style={[
          TYPE.title2,
          {
            backgroundColor: MATERIALS.surfaceSunken,
            borderRadius: RADIUS.control,
            padding: SPACING.lg,
            fontWeight: "600",
            color: COLORS.warmBrown,
            borderWidth: 2,
            borderColor: availability.status === "invalid" || availability.status === "taken"
              ? "#FF4444"
              : formData.handle
                ? COLORS.coral
                : MATERIALS.hairline,
          },
        ]}
        testID="onboarding-handle-input"
        placeholder={t("onboarding.handlePlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        value={formData.handle}
        onChangeText={(text) => {
          setFormData((prev) => ({ ...prev, handle: sanitizeHandleInput(text) }));
        }}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="next"
        onSubmitEditing={onSubmit}
        accessibilityLabel={t("onboarding.handleCreateOwn")}
      />
      <HandleAvailabilityHint
        availability={availability}
        testIDPrefix="onboarding-handle"
        onPickAlternative={(alt) => setFormData((prev) => ({ ...prev, handle: alt }))}
      />
    </View>
  );
};

// Step 3: Breed (dog / cat list) or the kind of animal (other species)
const StepBreed = ({ formData, setFormData }) => {
  const { t } = useTranslation();
  const hasBreedList = breedListFor(formData.species) !== null;
  const dogName = formData.name.trim() || speciesT(t, formData.species, "onboarding.yourDog");

  return (
    <View style={{ flex: 1, paddingTop: SPACING.xs }}>
      <StepHeader
        icon={<PawMark size={24} color={COLORS.warmBrown} />}
        title={
          hasBreedList
            ? t("onboarding.breedTitle", { name: dogName })
            : t("species.kindTitle", { name: dogName })
        }
        subtitle={hasBreedList ? t("onboarding.breedSubtitle") : t("species.kindSubtitle")}
      />

      {/* Dog / cat: searchable breed picker (canonical list + Mixed breed + type-your-own).
          Constrains breed to consistent values while still allowing a rare
          breed/cross to be saved deliberately. Other species: free text for the
          specific animal ("Budgie"). Stays required to continue. */}
      {hasBreedList ? (
        <BreedPicker
          scrollable
          species={formData.species}
          value={formData.breed}
          onChange={(value) =>
            setFormData((prev) => ({ ...prev, breed: value }))
          }
        />
      ) : (
        <TextInput
          testID="onboarding-kind"
          style={[
            TYPE.title,
            {
              backgroundColor: MATERIALS.surfaceSunken,
              borderRadius: RADIUS.control,
              padding: SPACING.lg,
              fontSize: 20,
              fontWeight: "600",
              color: COLORS.warmBrown,
              borderWidth: 2,
              borderColor: formData.breed ? COLORS.coral : MATERIALS.hairline,
            },
          ]}
          placeholder={t("species.kindPlaceholder")}
          placeholderTextColor={COLORS.mutedBrown}
          value={formData.breed}
          onChangeText={(text) => setFormData((prev) => ({ ...prev, breed: text }))}
          autoCapitalize="sentences"
          maxLength={60}
          accessibilityLabel={t("species.kindLabel")}
        />
      )}
    </View>
  );
};

// Step 4: Age (Required): the birth date, or an estimated age, plus the optional adoption date.
const StepAge = ({ formData, setFormData }) => {
  const { t } = useTranslation();
  const dogName = formData.name.trim() || speciesT(t, formData.species, "onboarding.yourDog");
  const set = (patch) => setFormData((prev) => ({ ...prev, ...patch }));

  return (
    <View style={{ flex: 1, paddingTop: SPACING.xs }}>
      <StepHeader
        icon="🎂"
        title={t("onboarding.ageTitle", { name: dogName })}
        subtitle={t("onboarding.ageSubtitle")}
      />

      {/* The heading names the date field, which an estimate replaces. */}
      {formData.birthdayUnknown ? null : (
        <Text
          style={[
            TYPE.callout,
            { fontWeight: "700", color: COLORS.warmBrown, marginBottom: SPACING.xs },
          ]}
        >
          {t("onboarding.birthDateLabel")}
        </Text>
      )}
      <BirthdayOrAgeField
        birthdayUnknown={formData.birthdayUnknown}
        // Switching clears the other answer: only one of them describes the dog.
        onToggleUnknown={(unknown) =>
          set(
            unknown
              ? { birthdayUnknown: true, birthday: "" }
              : { birthdayUnknown: false, ageYears: "", ageMonths: "" },
          )
        }
        birthday={formData.birthday}
        onBirthdayChange={(birthday) => set({ birthday })}
        ageYears={formData.ageYears}
        onAgeYearsChange={(ageYears) => set({ ageYears })}
        ageMonths={formData.ageMonths}
        onAgeMonthsChange={(ageMonths) => set({ ageMonths })}
      />

      {/* Optional adoption date on the same step as the birth date (it used to be its own step three screens
          later, which read as a bug). Separate from the birth date; it never replaces it. */}
      <Text
        style={[
          TYPE.callout,
          { fontWeight: "700", color: COLORS.warmBrown, marginTop: SPACING.lg, marginBottom: SPACING.xs },
        ]}
      >
        {t("onboarding.adoptionLabel")}
      </Text>
      <AdoptionDateField
        value={formData.adoptionDate}
        onChange={(adoptionDate) => set({ adoptionDate })}
        fieldStyle={{
          backgroundColor: MATERIALS.surfaceSunken,
          padding: SPACING.md + 2,
          borderColor: MATERIALS.hairline,
        }}
        textStyle={{ ...TYPE.body }}
      />
    </View>
  );
};

// Step 5: Gender (Optional)
const StepGender = ({ formData, setFormData }) => {
  const { t } = useTranslation();
  const dogName = formData.name.trim() || speciesT(t, formData.species, "onboarding.yourDog");

  // Gender must be a real value — the "Set up your dog's profile" checklist
  // excludes "unknown", so onboarding offers only the GENDER_VALUES the gate
  // checks for (built from that shared list, not re-typed here, so the two
  // can never disagree on casing/spelling).
  const GENDER_META = {
    female: { label: t("onboarding.genderFemale"), emoji: "♀️" },
    male: { label: t("onboarding.genderMale"), emoji: "♂️" },
  };
  const genderOptions = GENDER_VALUES.map((value) => ({
    value,
    ...GENDER_META[value],
  }));

  return (
    <View style={{ flex: 1, paddingTop: SPACING.xs }}>
      <StepHeader
        icon="💙"
        title={t("onboarding.genderTitle", { name: dogName })}
        subtitle={t("onboarding.genderSubtitle")}
      />

      <View style={{ gap: SPACING.md }}>
        {genderOptions.map((option) => {
          const selected = formData.gender === option.value;
          return (
            <PressableScale
              key={option.value}
              testID={`onboarding-gender-${option.value}`}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={option.label}
              onPress={() =>
                setFormData((prev) => ({ ...prev, gender: option.value }))
              }
            >
              <Card
                level={selected ? "none" : "sm"}
                radius={RADIUS.control}
                color={selected ? COLORS.coral : MATERIALS.surface}
                borderColor={selected ? COLORS.coral : MATERIALS.hairline}
                style={{
                  paddingVertical: SPACING.xl,
                  paddingHorizontal: SPACING.xl,
                  borderWidth: 2,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 14 }}
                >
                  <Text style={{ fontSize: 32 }}>{option.emoji}</Text>
                  <Text
                    style={[
                      TYPE.title2,
                      { fontWeight: "700", color: selected ? "#FFF" : COLORS.warmBrown },
                    ]}
                  >
                    {option.label}
                  </Text>
                </View>
                {selected && <Check size={24} color="#FFF" />}
              </Card>
            </PressableScale>
          );
        })}
      </View>
    </View>
  );
};

// Step 6: Weight (Optional)
const StepWeight = ({ formData, setFormData }) => {
  const { t } = useTranslation();
  const dogName = formData.name.trim() || speciesT(t, formData.species, "onboarding.yourDog");
  const inputRef = useRef(null);

  // Ticket 2.63: no auto-focus — the field is tappable; the keyboard opens on tap.

  return (
    <View style={{ flex: 1, paddingTop: SPACING.xs }}>
      <StepHeader
        icon="⚖️"
        title={t("onboarding.weightTitle", { name: dogName })}
        subtitle={t("onboarding.weightSubtitle")}
      />

      <TextInput
        accessibilityLabel={t("onboarding.weightTitle", { name: dogName })}
        ref={inputRef}
        testID="onboarding-weight"
        style={[
          TYPE.largeTitle,
          {
            backgroundColor: MATERIALS.surfaceSunken,
            borderRadius: RADIUS.control,
            padding: SPACING.md,
            fontSize: 24,
            color: COLORS.warmBrown,
            borderWidth: 2,
            borderColor: formData.weight ? COLORS.coral : MATERIALS.hairline,
            marginBottom: SPACING.lg,
            textAlign: "center",
          },
        ]}
        placeholder="0"
        placeholderTextColor={COLORS.mutedBrown}
        value={formData.weight}
        // Kept as typed ("12,5"): the Next button reads it with utils/decimal.js and says why when it cannot.
        onChangeText={(text) => setFormData((prev) => ({ ...prev, weight: text }))}
        keyboardType="decimal-pad"
      />

      {/* Unit toggle */}
      <View
        style={{
          flexDirection: "row",
          gap: SPACING.md,
          justifyContent: "center",
        }}
      >
        {["kg", "lbs"].map((unit) => (
          <PressableScale
            key={unit}
            accessibilityRole="radio"
            accessibilityState={{ selected: formData.weightUnit === unit }}
            accessibilityLabel={unit}
            onPress={() =>
              setFormData((prev) => ({ ...prev, weightUnit: unit }))
            }
            style={{
              paddingVertical: SPACING.md,
              paddingHorizontal: SPACING.xxxl,
              borderRadius: RADIUS.control,
              backgroundColor:
                formData.weightUnit === unit ? COLORS.coral : MATERIALS.surfaceSunken,
              borderWidth: 2,
              borderColor:
                formData.weightUnit === unit ? COLORS.coral : MATERIALS.hairline,
            }}
          >
            <Text
              style={[
                TYPE.headline,
                { color: formData.weightUnit === unit ? "#FFF" : COLORS.warmBrown },
              ]}
            >
              {unit}
            </Text>
          </PressableScale>
        ))}
      </View>
    </View>
  );
};

// Step 7: Notes (Optional)
const StepNotes = ({ formData, setFormData }) => {
  const { t } = useTranslation();
  const dogName = formData.name.trim() || speciesT(t, formData.species, "onboarding.yourDog");

  return (
    <View style={{ flex: 1, paddingTop: SPACING.xs }}>
      <StepHeader
        icon="📝"
        title={t("onboarding.notesTitle", { name: dogName })}
        subtitle={t("onboarding.notesSubtitle")}
      />

      <TextInput
        accessibilityLabel={t("onboarding.notesTitle", { name: dogName })}
        style={[
          TYPE.body,
          {
            backgroundColor: MATERIALS.surfaceSunken,
            borderRadius: RADIUS.control,
            padding: SPACING.lg,
            color: COLORS.warmBrown,
            borderWidth: 2,
            borderColor: formData.notes ? COLORS.coral : MATERIALS.hairline,
            minHeight: 120,
            textAlignVertical: "top",
          },
        ]}
        placeholder={t("onboarding.notesPlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        value={formData.notes}
        onChangeText={(text) =>
          setFormData((prev) => ({ ...prev, notes: text }))
        }
        multiline
      />
    </View>
  );
};

// Step 8: Review
const StepReview = ({ formData, goToStep }) => {
  const { t } = useTranslation();
  const dogName = formData.name.trim() || speciesT(t, formData.species, "onboarding.yourDogCap");

  // The age as the profile will show it, with the birth date when it is known.
  const ageFields = ageFieldsForNewPet(formData);
  const ageText = formatPetAge(
    getDisplayAgeParts({ ...ageFields, age_is_estimate: !ageFields.birthday }),
    t,
  );
  const ageValue = ageText
    ? [ageText, formatDisplayDate(ageFields.birthday)].filter(Boolean).join(" · ")
    : t("onboarding.reviewNotSpecified");

  const genderValue =
    formData.gender === "male"
      ? t("onboarding.genderMale")
      : formData.gender === "female"
        ? t("onboarding.genderFemale")
        : t("onboarding.reviewNotSpecified");

  return (
    <View style={{ flex: 1, paddingTop: SPACING.xs }}>
      <StepHeader
        icon="✨"
        title={t("onboarding.reviewTitle", { name: dogName })}
        subtitle={t("onboarding.reviewSubtitle")}
      />
      <View style={{ height: SPACING.md }} />

      {/* Profile card */}
      <Card
        level="md"
        radius={RADIUS.card}
        style={{
          padding: SPACING.xxl,
          gap: SPACING.xl,
        }}
      >
        {/* Photo */}
        <View style={{ alignItems: "center", marginBottom: SPACING.sm }}>
          {formData.photo ? (
            <Image
              source={{ uri: formData.photo }}
              style={{ width: 120, height: 120, borderRadius: 60 }}
              contentFit="cover"
            />
          ) : (
            <View
              style={{
                width: 120,
                height: 120,
                borderRadius: 60,
                backgroundColor: MATERIALS.surfaceSunken,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <Text style={{ fontSize: 60 }}>{speciesEmoji(formData.species)}</Text>
            </View>
          )}
        </View>

        {/* Profile details */}
        <ReviewRow
          label={t("onboarding.reviewName")}
          value={formData.name}
          onEdit={() => goToStep(0)}
        />
        <ReviewRow
          label={t("onboarding.reviewHandle")}
          value={
            formData.handle ? `@${formData.handle}` : t("onboarding.reviewNotSet")
          }
          onEdit={() => goToStep(1)}
        />
        <ReviewRow
          label={t("onboarding.reviewBreed")}
          value={breedLabel(t, formData.breed) || t("onboarding.reviewNotSpecified")}
          onEdit={() => goToStep(2)}
        />
        <ReviewRow
          label={t("onboarding.reviewAge")}
          value={ageValue}
          onEdit={() => goToStep(3)}
        />
        <ReviewRow
          label={t("onboarding.reviewGender")}
          value={genderValue}
          onEdit={() => goToStep(4)}
        />
        <ReviewRow
          label={t("onboarding.reviewWeight")}
          value={
            formData.weight
              ? `${formData.weight} ${formData.weightUnit}`
              : t("onboarding.reviewNotSpecified")
          }
          onEdit={() => goToStep(5)}
        />
        <ReviewRow
          label={t("onboarding.reviewAdoption")}
          value={formatDisplayDate(formData.adoptionDate) || t("onboarding.reviewNotSpecified")}
          onEdit={() => goToStep(3)}
        />
        <ReviewRow
          label={t("onboarding.reviewNotes")}
          value={formData.notes || t("onboarding.reviewNone")}
          onEdit={() => goToStep(6)}
          multiline
        />
      </Card>
    </View>
  );
};

const ReviewRow = ({ label, value, onEdit, multiline }) => {
  const { t } = useTranslation();
  return (
  <View
    style={{
      borderBottomWidth: 1,
      borderBottomColor: MATERIALS.hairline,
      paddingBottom: SPACING.lg,
    }}
  >
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-start",
        marginBottom: 6,
      }}
    >
      <Text
        style={[
          TYPE.subhead,
          {
            flexShrink: 1,
            fontWeight: "700",
            color: COLORS.mutedBrown,
            textTransform: "uppercase",
          },
        ]}
      >
        {label}
      </Text>
      <TouchableOpacity
        onPress={onEdit}
        accessibilityRole="button"
        accessibilityLabel={t("onboarding.editField", { field: label })}
        hitSlop={{ top: 12, bottom: 12, left: 16, right: 16 }}
      >
        <Text style={[TYPE.callout, { fontWeight: "700", color: COLORS.coral }]}>
          {t("onboarding.reviewEdit")}
        </Text>
      </TouchableOpacity>
    </View>
    <Text
      style={[
        TYPE.headline,
        {
          fontWeight: "600",
          color: COLORS.warmBrown,
          lineHeight: multiline ? 22 : undefined,
        },
      ]}
      numberOfLines={multiline ? undefined : 1}
    >
      {value}
    </Text>
  </View>
  );
};

// Success Screen — E6: the first session ends with the Care Ring STARTED. If the first moment was
// posted, we show the day-1 streak + the labelled "PawPi Welcome" paw; otherwise a gentle nudge to
// take the first photo to close today's ring. Never shames.
const StepSuccess = ({ formData, welcome, goToRoutines, goToFeed }) => {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const dogName = formData.name.trim() || speciesT(t, formData.species, "onboarding.yourDogCap");
  const started = !!welcome?.streak;

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: COLORS.cream,
        paddingTop: insets.top + 60,
        paddingBottom: insets.bottom + SPACING.huge,
        paddingHorizontal: SPACING.xxl,
        justifyContent: "space-between",
      }}
    >
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
        <Text style={{ fontSize: 100, marginBottom: SPACING.xxl }}>🎉</Text>
        <Text
          style={[
            TYPE.largeTitle,
            {
              fontSize: 36,
              fontWeight: "900",
              color: COLORS.warmBrown,
              textAlign: "center",
              marginBottom: SPACING.lg,
              letterSpacing: -0.5,
            },
          ]}
        >
          {t("onboarding.successReady", { name: dogName })}
        </Text>

        {started ? (
          <View
            style={{
              backgroundColor: "#FFE7D6",
              borderRadius: RADIUS.control,
              paddingVertical: SPACING.lg,
              paddingHorizontal: SPACING.xl,
              alignItems: "center",
              marginBottom: SPACING.lg,
              alignSelf: "stretch",
            }}
          >
            <Text style={[TYPE.title2, { fontWeight: "800", color: COLORS.terracotta }]}>
              {t("onboarding.streakStarted", { name: dogName })}
            </Text>
            <Text
              style={[
                TYPE.callout,
                { color: COLORS.mutedBrown, textAlign: "center", marginTop: 4 },
              ]}
            >
              {t("onboarding.welcomePaw", { name: dogName })}
            </Text>
          </View>
        ) : (
          <Text
            style={[
              TYPE.title2,
              {
                fontWeight: "600",
                color: COLORS.terracotta,
                textAlign: "center",
                lineHeight: 28,
                paddingHorizontal: SPACING.xl,
                marginBottom: SPACING.lg,
              },
            ]}
          >
            {t("onboarding.ringPrompt", { name: dogName })}
          </Text>
        )}

        <Text
          style={[
            TYPE.title2,
            {
              fontWeight: "500",
              color: COLORS.mutedBrown,
              textAlign: "center",
              lineHeight: 28,
              paddingHorizontal: SPACING.xl,
            },
          ]}
        >
          {t("onboarding.successSubtitle")}
        </Text>
      </View>

      <View style={{ gap: SPACING.md }}>
        <PressableScale
          accessibilityRole="button"
          onPress={goToRoutines}
          style={{
            backgroundColor: COLORS.coral,
            borderRadius: RADIUS.control,
            paddingVertical: SPACING.lg,
            alignItems: "center",
            shadowColor: COLORS.coral,
            ...ELEVATION.sm,
          }}
        >
          <Text style={[TYPE.headline, { color: "#FFF" }]}>
            {t("onboarding.successSetRoutine")}
          </Text>
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          onPress={goToFeed}
          style={{
            backgroundColor: MATERIALS.surfaceSunken,
            borderRadius: RADIUS.control,
            paddingVertical: SPACING.lg,
            alignItems: "center",
            borderWidth: 2,
            borderColor: MATERIALS.hairline,
          }}
        >
          <Text style={[TYPE.headline, { color: COLORS.coral }]}>
            {t("onboarding.successGoToFeed")}
          </Text>
        </PressableScale>
      </View>
    </View>
  );
};

// Wrapped so a throw anywhere in the wizard drops the user to the recoverable
// fallback instead of a dead screen (AUDIT proposal #1), independent of the
// app-root boundary in _layout.jsx.
export default function OnboardingScreenWithBoundary(props) {
  return (
    <ErrorBoundary>
      <OnboardingScreen {...props} />
    </ErrorBoundary>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
