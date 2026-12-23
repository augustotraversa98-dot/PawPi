import { normalizeWeightUnit } from "@/utils/weightUnitAlias";
import { decimalToInput } from "@/utils/decimal";
import React, { useState } from "react";
import {
  View,
  Text,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import useBottomClearance from "@/hooks/useBottomClearance";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  Edit,
  Dog,
  Calendar,
  Weight,
  Info,
  User,
  Scissors,
} from "lucide-react-native";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { usePetPermissions } from "@/hooks/usePetPermissions";
import { SharedPetBadge } from "@/components/Pets/SharedPetBadge";
import { useGroomSessions } from "@/hooks/useGroomSessions";
import { formatPetAge, getDisplayAgeParts } from "@/utils/petAge";
import { formatDisplayDate } from "@/utils/canonicalDateTime";
import useUser from "@/utils/auth/useUser";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
} from "@/constants/theme";
import { Card, PressableScale, ErrorState, ImageLightbox } from "@/components/ui";
import { formatLocalDate } from "@/utils/localeDateTime";
import { breedLabel } from "@/data/dogBreeds";
import { goBackOr } from "@/utils/navigationBack";

// The canonical value BreedPicker persists for its pinned "Mixed breed" option
// (BreedPicker.jsx's own MIXED_VALUE) — real breed names stay canonical English
// by design (dogBreeds.js), but this placeholder gets a localized label here too.
const MIXED_BREED_VALUE = "Mixed Breed";

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const [viewerUri, setViewerUri] = useState(null);
  const bottomClearance = useBottomClearance();
  const router = useRouter();
  const { t } = useTranslation();

  // Fetch pet from database instead of AsyncStorage
  const {
    data: currentPet,
    isLoading: loadingPet,
    isError: petError,
    refetch: refetchPet,
  } = useCurrentPet();
  // Editing the dog's profile is for the owner and family; a caregiver on a shared dog just sees it.
  const { can } = usePetPermissions();
  const canEditProfile = can("editPetProfile");
  const { data: authUser } = useUser();
  // Grooming sessions for this pet (ticket 2.6) — before/after photos a groomer logged.
  const { data: groomSessions } = useGroomSessions(currentPet?.id);

  // (AUDIT A-27) Removed the mount debug block that logged the full auth-user
  // and pet objects (PII) to client logs.

  // Helper to format weight
  const formatWeight = (weight, weightUnit) => {
    if (!weight) return null;
    return `${decimalToInput(weight)} ${normalizeWeightUnit(weightUnit) || "lbs"}`;
  };

  // Helper to format gender — localized for the two values the picker offers;
  // anything else (legacy/free-form data) falls back to a capitalized raw value.
  const formatGender = (gender) => {
    if (!gender) return null;
    if (gender === "male") return t("profileEdit.genderMale");
    if (gender === "female") return t("profileEdit.genderFemale");
    return gender.charAt(0).toUpperCase() + gender.slice(1);
  };

  const InfoRow = ({ label, value, icon: Icon }) => (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingVertical: SPACING.md + 2,
        borderBottomWidth: 1,
        borderBottomColor: MATERIALS.hairline,
      }}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: RADIUS.control,
          backgroundColor: MATERIALS.surfaceSunken,
          justifyContent: "center",
          alignItems: "center",
          marginRight: SPACING.md + 2,
          borderWidth: 1,
          borderColor: MATERIALS.hairline,
        }}
      >
        <Icon size={18} color={COLORS.coral} />
      </View>
      <View>
        <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, fontWeight: "600" }]}>
          {label}
        </Text>
        <Text
          style={[
            TYPE.body,
            { fontWeight: "700", color: value ? COLORS.warmBrown : COLORS.mutedBrown, marginTop: 1 },
          ]}
        >
          {value || t("onboarding.reviewNotSet")}
        </Text>
      </View>
    </View>
  );

  if (loadingPet) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: COLORS.cream,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <ActivityIndicator size="large" color={COLORS.coral} />
        <Text style={[TYPE.callout, { marginTop: SPACING.md, color: COLORS.mutedBrown }]}>
          {t("dogProfile.loading")}
        </Text>
      </View>
    );
  }

  // A failed pets read must not render a blank "My dog" profile (R4-4-11): error + Retry + Back.
  if (petError && !currentPet) {
    return (
      <View style={{ flex: 1, backgroundColor: COLORS.cream, paddingTop: insets.top }}>
        <PressableScale
          accessibilityLabel={t("common.back")}
          accessibilityRole="button"
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          onPress={() => goBackOr(router, "/(tabs)/more")}
          style={{ padding: SPACING.lg, alignSelf: "flex-start" }}
        >
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </PressableScale>
        <View style={{ flex: 1, justifyContent: "center" }}>
          <ErrorState testID="dog-profile-error" onRetry={() => refetchPet?.()} />
        </View>
      </View>
    );
  }

  // Use database values instead of AsyncStorage
  const petName = currentPet?.name || t("leftoverUi.myDog");
  const petBreed =
    currentPet?.breed === MIXED_BREED_VALUE
      ? t("breedPicker.mixed")
      : breedLabel(t, currentPet?.breed);
  const petAge = formatPetAge(getDisplayAgeParts(currentPet), t);
  const petGender = formatGender(currentPet?.gender);
  const petWeight = formatWeight(currentPet?.weight, currentPet?.weight_unit);
  const petBirthday = formatDisplayDate(currentPet?.birthday) || null;
  const petAdoptionDate = formatDisplayDate(currentPet?.adoption_date) || null;
  const petNotes = currentPet?.notes;
  const petAvatar = currentPet?.avatar_url;

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <View
        style={{
          paddingTop: insets.top,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md + 2,
          backgroundColor: MATERIALS.surface,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottomWidth: 1,
          borderBottomColor: MATERIALS.hairline,
        }}
      >
        <PressableScale accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => goBackOr(router, "/(tabs)/more")}>
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </PressableScale>
        <Text style={[TYPE.headline, { fontWeight: "800", color: COLORS.warmBrown }]}>
          {t("dogProfile.title")}
        </Text>
        {canEditProfile ? (
        <PressableScale accessibilityRole="button" accessibilityLabel={t("common.edit")}
          testID="dog-profile-edit"
          hitSlop={4}
          onPress={() => {
            console.log("[Dog Profile] Edit button tapped");
            router.push("/more/profile-edit");
          }}
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            backgroundColor: MATERIALS.surfaceSunken,
            justifyContent: "center",
            alignItems: "center",
            borderWidth: 1,
            borderColor: MATERIALS.hairline,
          }}
        >
          <Edit size={16} color={COLORS.coral} />
        </PressableScale>
        ) : (
          <View style={{ width: 36, height: 36 }} />
        )}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: bottomClearance + 24 }}
      >
        {/* Hero Section */}
        <View
          style={{
            alignItems: "center",
            paddingVertical: SPACING.xxxl,
            backgroundColor: COLORS.apricot,
          }}
        >
          {petAvatar ? (
            <PressableScale
              accessibilityLabel={t("common.viewPhoto")}
              accessibilityRole="button"
              onPress={() => setViewerUri(petAvatar)}
            >
              <Image
                source={{ uri: petAvatar }}
                style={{
                  width: 140,
                  height: 140,
                  borderRadius: 70,
                  borderWidth: 4,
                  borderColor: "#FFF",
                }}
                contentFit="cover"
              />
            </PressableScale>
          ) : (
            <View
              style={{
                width: 140,
                height: 140,
                borderRadius: 70,
                backgroundColor: "rgba(255,255,255,0.35)",
                justifyContent: "center",
                alignItems: "center",
                borderWidth: 4,
                borderColor: "#FFF",
              }}
            >
              <Dog size={70} color={COLORS.warmBrown} />
            </View>
          )}
          <Text
            style={[TYPE.largeTitle, { color: COLORS.warmBrown, marginTop: SPACING.md + 2 }]}
          >
            {petName}
          </Text>
          {/* A shared dog shows the viewer's role + who shared it ("Family · Shared by Sam"); the owner's own dog shows nothing. */}
          <SharedPetBadge pet={currentPet} align="center" style={{ marginTop: 6 }} />
          {petBreed && (
            <Text
              style={[TYPE.body, { color: COLORS.terracotta, fontWeight: "700", marginTop: 3 }]}
            >
              {petBreed}
            </Text>
          )}
        </View>

        <View style={{ padding: SPACING.lg + 2 }}>
          <Text
            style={[TYPE.overline, { color: COLORS.mutedBrown, marginBottom: SPACING.md }]}
          >
            {t("dogProfile.petInformation")}
          </Text>
          <Card level="sm" style={{ paddingHorizontal: SPACING.lg }}>
            <InfoRow label={t("dogProfile.breed")} value={petBreed} icon={Dog} />
            <InfoRow label={t("dogProfile.age")} value={petAge} icon={Calendar} />
            <InfoRow label={t("dogProfile.gender")} value={petGender} icon={User} />
            <InfoRow label={t("dogProfile.weight")} value={petWeight} icon={Weight} />
            {petBirthday || !petAdoptionDate ? (
              <InfoRow
                label={
                  petBirthday
                    ? t("profileEdit.fieldBirthday")
                    : t("dogProfile.birthdayOrAdoption")
                }
                value={petBirthday}
                icon={Calendar}
              />
            ) : null}
            {petAdoptionDate ? (
              <InfoRow
                label={t("profileEdit.fieldAdoption")}
                value={petAdoptionDate}
                icon={Calendar}
              />
            ) : null}
          </Card>

          <Text
            style={[
              TYPE.overline,
              { color: COLORS.mutedBrown, marginTop: SPACING.xxl - 2, marginBottom: SPACING.md },
            ]}
          >
            {t("dogProfile.notesPreferences")}
          </Text>
          <Card level="none" style={{ padding: SPACING.lg + 2 }}>
            <Text
              style={[TYPE.callout, { color: petNotes ? COLORS.warmBrown : COLORS.mutedBrown, lineHeight: 22 }]}
            >
              {petNotes || t("dogProfile.notesEmpty")}
            </Text>
          </Card>

          {/* Grooming (ticket 2.6) — before/after photos + coat notes a groomer logged.
              Owner-read; empty → empty state, no fake data. Coat/skin notes ALSO live in
              the pet's Health timeline (the existing health-log path). */}
          <Text
            style={[
              TYPE.overline,
              { color: COLORS.mutedBrown, marginTop: SPACING.xxl - 2, marginBottom: SPACING.md },
            ]}
          >
            {t("dogProfile.grooming")}
          </Text>
          <GroomingSection sessions={groomSessions} />
        </View>
      </ScrollView>
      <ImageLightbox uri={viewerUri} onClose={() => setViewerUri(null)} />
    </View>
  );
}

// Renders a pet's grooming sessions (ticket 2.6). Each card shows the groomer, date,
// the before/after photo strips, and the coat/skin note. Empty → a friendly empty state
// (no fake data); the coat/skin notes also appear in the pet's Health timeline.
function GroomingSection({ sessions }) {
  const { t } = useTranslation();
  // (AUDIT_2026-12 A-41) `sessions` is undefined while its own fetch is still in flight (it's
  // not covered by the screen's `loadingPet` gate) — don't flash the empty state for that
  // window, only once we actually know there are no sessions.
  if (sessions === undefined) return null;
  const list = Array.isArray(sessions) ? sessions : [];

  if (list.length === 0) {
    return (
      <Card
        level="none"
        style={{
          padding: SPACING.lg + 2,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACING.md,
        }}
      >
        <Scissors size={20} color={COLORS.mutedBrown} />
        <Text style={[TYPE.callout, { flex: 1, color: COLORS.mutedBrown, lineHeight: 20 }]}>
          {t("dogProfile.groomingEmpty")}
        </Text>
      </Card>
    );
  }

  return (
    <View style={{ gap: SPACING.md + 2 }}>
      {list.map((s) => (
        <GroomSessionCard key={s.id} session={s} />
      ))}
    </View>
  );
}

function formatSessionDate(dateString) {
  if (!dateString) return null;
  try {
    return formatLocalDate(dateString, { month: "long", day: "numeric" });
  } catch {
    return dateString;
  }
}

function GroomSessionCard({ session }) {
  const { t } = useTranslation();
  const before = Array.isArray(session.before_urls) ? session.before_urls : [];
  const after = Array.isArray(session.after_urls) ? session.after_urls : [];
  const dateLabel = formatSessionDate(session.created_at);

  return (
    <Card level="none" style={{ padding: SPACING.lg }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: SPACING.md,
        }}
      >
        <Text
          style={[TYPE.body, { fontWeight: "800", color: COLORS.warmBrown }]}
          numberOfLines={1}
        >
          {session.provider_name || t("dogProfile.groomerFallback")}
        </Text>
        {dateLabel ? (
          <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>{dateLabel}</Text>
        ) : null}
      </View>

      {before.length > 0 || after.length > 0 ? (
        <View style={{ flexDirection: "row", gap: SPACING.md }}>
          <PhotoStrip label={t("dogProfile.before")} urls={before} />
          <PhotoStrip label={t("dogProfile.after")} urls={after} />
        </View>
      ) : null}

      {session.coat_skin_notes ? (
        <Text
          style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "500", lineHeight: 19, marginTop: SPACING.md }]}
        >
          {session.coat_skin_notes}
        </Text>
      ) : null}

      {session.products_used ? (
        <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: SPACING.xs + 2 }]}>
          {t("dogProfile.productsUsed", { products: session.products_used })}
        </Text>
      ) : null}
    </Card>
  );
}

function PhotoStrip({ label, urls }) {
  return (
    <View style={{ flex: 1 }}>
      <Text
        style={[TYPE.overline, { color: COLORS.mutedBrown, marginBottom: SPACING.xs + 2, letterSpacing: 0.4 }]}
      >
        {label.toUpperCase()}
      </Text>
      {urls.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs + 2 }}>
          {urls.map((uri, i) => (
            <Image
              key={`${label}-${i}`}
              source={{ uri }}
              style={{
                width: 64,
                height: 64,
                borderRadius: RADIUS.control,
                backgroundColor: MATERIALS.surfaceSunken,
              }}
              contentFit="cover"
            />
          ))}
        </View>
      ) : (
        <View
          style={{
            height: 64,
            borderRadius: RADIUS.control,
            backgroundColor: MATERIALS.surfaceSunken,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Text style={[TYPE.caption, { color: COLORS.mutedBrown, letterSpacing: 0 }]}>—</Text>
        </View>
      )}
    </View>
  );
}
