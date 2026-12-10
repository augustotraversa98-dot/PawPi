// "Rex's Week" — the weekly digest screen (unit E11).
//
// Shows REAL owner-tz-week stats. The SERVER owns the honest `state` (rich | quiet | empty): a quiet
// or empty week degrades to a gentle, forward line — never a shame frame, never a fabricated number.
// One-tap "Share Rex's week" opens the E4 share card with the real stats.

import React, { useState } from "react";
import { COLORS } from "@/constants/theme";
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from "react-native";
import { Switch } from "@/components/ui/Switch";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { goBackOr } from "@/utils/navigationBack";
import { ErrorState } from "@/components/ui";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Footprints, Sparkles, Heart, Flame, Cake } from "lucide-react-native";
import { useCurrentPet, usePetProfile } from "@/hooks/usePetProfile";
import { useWeeklyDigest, useWeeklyDigestPrefs, useUpdateWeeklyDigestPrefs } from "@/hooks/useWeeklyDigest";
import { MemoryShareButton } from "@/components/Feed/MemoryShareButton";
import {
  momentPhoto,
  weekMomentList,
  resolveShareImage,
  buildWeeklyShareCard,
} from "@/utils/weeklyShareCard";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  peach: COLORS.peach,
  sageDark: COLORS.sageDark,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
};

function StatTile({ icon, value, label, testID }) {
  return (
    <View testID={testID} style={styles.tile}>
      {icon}
      <Text testID={`${testID}-value`} style={styles.tileValue}>{value}</Text>
      <Text style={styles.tileLabel}>{label}</Text>
    </View>
  );
}

export default function WeeklyDigestScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  // Opened from a push / inbox row about one dog (?petId=): show THAT dog, not whichever is active.
  const params = useLocalSearchParams();
  const { data: activePet, isLoading: petsLoading, isError: petsError, refetch: refetchPets } = useCurrentPet();
  const { data: pets } = usePetProfile();
  const askedPet = params?.petId ? (pets?.find((p) => String(p.id) === String(params.petId)) ?? null) : null;
  const currentPet = askedPet ?? activePet;
  const petId = currentPet?.id;
  const petName = currentPet?.name || t("weeklyDigest.petFallback");

  const { data, isLoading, isError, refetch } = useWeeklyDigest(petId);
  // Until a pet is resolved the digest query is DISABLED (not loading, no error, no data): that used to render a made-up
  // "What a week!" with every tile at 0 on a cold open from the push. Wait for the pets read; if it failed, say so.
  const waiting = isLoading || (!petId && petsLoading);
  const failed = (isError && !data) || (!petId && !petsLoading && petsError);
  const { data: prefs } = useWeeklyDigestPrefs();
  const updatePrefs = useUpdateWeeklyDigestPrefs();
  // A failed save used to do nothing visible: the switch just slid back. Say so.
  // The switch moves on tap (optimistic in useUpdateWeeklyDigestPrefs); a failed save puts it back and says so.
  const savePref = (change) =>
    updatePrefs.mutateAsync(change).then(
      () => true,
      () => {
        Alert.alert(t("common.error"), t("weeklyDigest.prefsSaveFailed"));
        return false;
      },
    );

  const state = data?.state || "rich";
  const headline =
    state === "empty"
      ? t("weeklyDigest.headlineEmpty", { name: petName })
      : state === "quiet"
        ? t("weeklyDigest.headlineQuiet", { name: petName })
        : t("weeklyDigest.headlineRich", { name: petName });

  // Share card image: the moment the owner picked, else the week's best, else the most recent,
  // else the pet's profile photo, else nothing (the prompt below asks for a daily moment).
  const [selectedMomentId, setSelectedMomentId] = useState(null);
  const weekMoments = weekMomentList(data?.week_moments);
  const shareImage = resolveShareImage({
    moments: data?.week_moments,
    bestMoment: data?.best_moment,
    selectedId: selectedMomentId,
    avatarUrl: data?.pet?.avatar_url || currentPet?.avatar_url,
  });
  const shareCard = buildWeeklyShareCard({
    data,
    name: petName,
    image: shareImage,
    t,
  });

  return (
    <View style={{ flex: 1, backgroundColor: C.cream, paddingTop: insets.top }}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} testID="weekly-digest-back" onPress={() => goBackOr(router, "/(tabs)")} style={{ marginRight: 12 }}>
          <ArrowLeft size={22} color={C.warmBrown} />
        </TouchableOpacity>
        <Text numberOfLines={1} style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown, flexShrink: 1 }}>
          {t("weeklyDigest.title", { name: petName })}
        </Text>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40 }}>
        {waiting && <ActivityIndicator color={C.coral} testID="weekly-digest-loading" />}

        {/* A failed load used to fall through to the "rich" week copy with every stat at 0 — a made-up week. */}
        {!waiting && failed ? (
          <ErrorState testID="weekly-digest-error" onRetry={() => (petId ? refetch() : refetchPets())} />
        ) : null}

        {!waiting && data && (
          <>
            <View style={styles.hero}>
              <Text testID="weekly-digest-headline" style={styles.heroText}>{headline}</Text>
            </View>

            {/* Real stats — always the true numbers (0 shows honestly). */}
            <View style={styles.tiles}>
              <StatTile
                testID="tile-walks"
                icon={<Footprints size={20} color={C.sageDark} />}
                value={data?.walks ?? 0}
                label={t("weeklyDigest.walks")}
              />
              <StatTile
                testID="tile-ring"
                icon={<Sparkles size={20} color={C.coral} />}
                value={`${data?.ring_days_closed ?? 0}/${data?.ring_days_total ?? 7}`}
                label={t("weeklyDigest.ringDays")}
              />
              <StatTile
                testID="tile-care"
                icon={<Heart size={20} color={C.coral} />}
                value={data?.care_actions ?? 0}
                label={t("weeklyDigest.careActions")}
              />
              <StatTile
                testID="tile-streak"
                icon={<Flame size={20} color={C.coral} />}
                value={data?.streak?.current ?? 0}
                label={t("weeklyDigest.streak")}
              />
            </View>

            {/* Best moment of the week */}
            {data?.best_moment?.image_url ? (
              <View testID="best-moment" style={styles.momentCard}>
                <Text style={styles.sectionLabel}>{t("weeklyDigest.bestMoment")}</Text>
                <Image source={{ uri: data.best_moment.image_url }} style={{ width: "100%", height: 220 }} contentFit="cover" />
                {data.best_moment.caption ? (
                  <Text style={{ padding: 12, fontSize: 13, color: C.mutedBrown }}>{data.best_moment.caption}</Text>
                ) : null}
              </View>
            ) : null}

            {/* Friends' dogs this week (real, public activity only) */}
            {data?.friends?.length > 0 ? (
              <View testID="friends-strip">
                <Text style={styles.sectionLabel}>{t("weeklyDigest.friendsTitle")}</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
                  {data.friends.map((f) => (
                    <View key={f.pet_id} style={styles.friend} testID={`friend-${f.pet_id}`}>
                      <Image source={{ uri: f.avatar_url }} style={styles.friendAvatar} contentFit="cover" />
                      <Text style={styles.friendName} numberOfLines={1}>{f.name}</Text>
                    </View>
                  ))}
                </ScrollView>
              </View>
            ) : null}

            {/* Upcoming milestone preview */}
            {data?.milestone ? (
              <View testID="milestone-preview" style={styles.milestoneCard}>
                <Cake size={22} color={C.coral} />
                <Text style={{ flex: 1, fontSize: 14, fontWeight: "700", color: C.warmBrown }}>
                  {data.milestone.kind === "birthday"
                    ? t("weeklyDigest.milestoneBirthday", { name: petName, days: data.milestone.in_days })
                    : t("weeklyDigest.milestoneGotcha", { name: petName, days: data.milestone.in_days })}
                </Text>
              </View>
            ) : null}

            {/* Share */}
            {shareCard ? (
              <View style={{ alignItems: "center", marginTop: 20 }}>
                <Image
                  testID="share-preview"
                  source={{ uri: shareCard.photoUri }}
                  style={styles.sharePreview}
                  contentFit="cover"
                />
                {weekMoments.length > 1 ? (
                  <View testID="share-picker" style={{ alignSelf: "stretch" }}>
                    <Text style={styles.sectionLabel}>{t("weeklyDigest.sharePickTitle")}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      {weekMoments.map((m) => {
                        const selected = shareImage.momentId === m.post_id;
                        return (
                          <TouchableOpacity
                            key={m.post_id}
                            testID={`share-pick-${m.post_id}`}
                            accessibilityRole="button"
                            accessibilityLabel={t("weeklyDigest.sharePickA11y")}
                            accessibilityState={{ selected }}
                            onPress={() => setSelectedMomentId(m.post_id)}
                            style={[styles.pickThumb, selected && styles.pickThumbSelected]}
                          >
                            <Image
                              source={{ uri: momentPhoto(m) }}
                              style={{ width: "100%", height: "100%" }}
                              contentFit="cover"
                            />
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </View>
                ) : null}
                <View style={{ marginTop: 16 }}>
                  <MemoryShareButton
                    petName={petName}
                    label={t("weeklyDigest.share", { name: petName })}
                    card={shareCard}
                  />
                </View>
              </View>
            ) : (
              <View testID="share-prompt" style={styles.sharePrompt}>
                <Text style={styles.sharePromptTitle}>
                  {t("weeklyDigest.sharePromptTitle", { name: petName })}
                </Text>
                <Text style={styles.sharePromptBody}>
                  {t("weeklyDigest.sharePromptBody", { name: petName })}
                </Text>
                <TouchableOpacity
                  testID="share-prompt-cta"
                  accessibilityRole="button"
                  onPress={() =>
                    router.push({ pathname: "/(tabs)", params: { compose: String(Date.now()) } })
                  }
                  style={styles.sharePromptButton}
                >
                  <Text style={{ fontSize: 14, fontWeight: "800", color: "#FFF" }}>
                    {t("weeklyDigest.sharePromptCta")}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Weekly digest delivery preferences */}
            <Text style={styles.sectionLabel}>{t("weeklyDigest.prefsTitle")}</Text>
            <View style={styles.prefRow}>
              <Text style={styles.prefLabel}>{t("weeklyDigest.pushToggle")}</Text>
              <Switch
                testID="pref-push"
                accessibilityLabel={t("weeklyDigest.pushToggle")}
                value={prefs?.push_enabled ?? true}
                onValueChange={(v) => savePref({ push_enabled: v })}
              />
            </View>
            <View style={styles.prefRow}>
              <Text style={styles.prefLabel}>{t("weeklyDigest.emailToggle")}</Text>
              <Switch
                testID="pref-email"
                accessibilityLabel={t("weeklyDigest.emailToggle")}
                value={prefs?.email_enabled ?? false}
                onValueChange={(v) => savePref({ email_enabled: v })}
              />
            </View>
            <Text style={styles.prefHint}>{t("weeklyDigest.prefsHint")}</Text>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = {
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.peach,
  },
  hero: {
    backgroundColor: C.coral,
    borderRadius: 18,
    padding: 20,
    marginBottom: 16,
  },
  heroText: { fontSize: 18, fontWeight: "900", color: "#FFF", lineHeight: 24 },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: 10, justifyContent: "space-between" },
  tile: {
    width: "48%",
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: C.peach,
    gap: 4,
  },
  tileValue: { fontSize: 24, fontWeight: "900", color: C.warmBrown },
  tileLabel: { fontSize: 12, color: C.mutedBrown },
  momentCard: {
    backgroundColor: C.card,
    borderRadius: 18,
    overflow: "hidden",
    marginTop: 16,
    borderWidth: 1,
    borderColor: C.peach,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "800",
    color: C.mutedBrown,
    letterSpacing: 0.8,
    marginTop: 24,
    marginBottom: 12,
  },
  friend: { width: 72, alignItems: "center", marginRight: 12 },
  friendAvatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: C.peach },
  friendName: { fontSize: 11, color: C.mutedBrown, marginTop: 4, maxWidth: 72 },
  milestoneCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 14,
    marginTop: 16,
    borderWidth: 1.5,
    borderColor: C.peach,
  },
  sharePreview: { width: 160, height: 200, borderRadius: 16, backgroundColor: C.peach },
  pickThumb: {
    width: 56,
    height: 56,
    borderRadius: 12,
    overflow: "hidden",
    marginRight: 10,
    borderWidth: 2,
    borderColor: "transparent",
  },
  pickThumbSelected: { borderColor: C.coral },
  sharePrompt: {
    alignItems: "center",
    marginTop: 20,
    padding: 18,
    borderRadius: 16,
    backgroundColor: C.card,
    borderWidth: 1.5,
    borderColor: C.peach,
  },
  sharePromptTitle: { fontSize: 15, fontWeight: "800", color: C.warmBrown, textAlign: "center" },
  sharePromptBody: { fontSize: 13, color: C.mutedBrown, textAlign: "center", marginTop: 6 },
  sharePromptButton: {
    marginTop: 14,
    backgroundColor: C.coral,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  prefRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: C.card,
    borderRadius: 14,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: C.peach,
  },
  prefLabel: { flexShrink: 1, marginRight: 12, fontSize: 14, color: C.warmBrown, fontWeight: "600" },
  prefHint: { fontSize: 12, color: C.mutedBrown, marginTop: 4 },
};

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
