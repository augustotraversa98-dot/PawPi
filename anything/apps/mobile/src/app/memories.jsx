import React from "react";
import { COLORS } from "@/constants/theme";
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator } from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ChevronRight, Sparkles } from "lucide-react-native";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { usePetHistory } from "@/hooks/useMemories";
import { usePostingStreak } from "@/hooks/useFeedPosts";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { onThisDay, detectMilestones } from "@/utils/memoriesWrapped";
import { MemoryShareButton } from "@/components/Feed/MemoryShareButton";
import { goBackOr } from "@/utils/navigationBack";
import { ErrorState } from "@/components/ui";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  peach: COLORS.peach,
  sand: COLORS.sand,
  sageDark: COLORS.sageDark,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
};

export default function MemoriesScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { data: currentPet, isLoading: petsLoading, isError: petsError, refetch: refetchPets } = useCurrentPet();
  const petId = currentPet?.id;
  const petName = currentPet?.name;

  const { data: history, isLoading, isError, refetch } = usePetHistory(petId);
  // Until a pet is resolved the history query is DISABLED (not loading): that used to read "no memories" on a cold open.
  // Wait for the pets read; a failed one (or a failed history load) is not "no memories today": show the error + Retry.
  const waiting = isLoading || (!petId && petsLoading);
  const failed = (isError && !history) || (!petId && !petsLoading && petsError);
  const { streak } = usePostingStreak(petId);

  const today = getLocalPostDateString();
  const memories = onThisDay(history || [], today);
  const milestones = detectMilestones(currentPet, {
    postDates: (history || []).map((p) => p.post_date),
    currentStreak: streak || 0,
    today,
  });

  return (
    <View style={{ flex: 1, backgroundColor: C.cream, paddingTop: insets.top }}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} testID="memories-back" onPress={() => goBackOr(router, "/(tabs)/more")} style={{ marginRight: 12 }}>
          <ArrowLeft size={22} color={C.warmBrown} />
        </TouchableOpacity>
        <Text style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown }}>{t("memoriesScreen.title")}</Text>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40 }}>
        {/* Wrapped entry */}
        <TouchableOpacity
          testID="open-wrapped"
          accessibilityRole="button"
          onPress={() => router.push("/wrapped")}
          style={styles.wrappedBanner}
        >
          <Sparkles size={24} color="#FFF" />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 16, fontWeight: "900", color: "#FFF" }}>
              {petName ? t("memoriesScreen.wrappedTitle", { name: petName }) : t("memoriesScreen.wrappedTitleGeneric")}
            </Text>
            <Text style={{ fontSize: 12, color: "#FFF", opacity: 0.9, marginTop: 2 }}>
              {t("memoriesScreen.wrappedSubtitle")}
            </Text>
          </View>
          <ChevronRight size={20} color="#FFF" />
        </TouchableOpacity>

        {/* Milestones */}
        {milestones.length > 0 && (
          <>
            <Text style={styles.sectionLabel}>{t("memoriesScreen.todaysCelebrations")}</Text>
            {milestones.map((m) => (
              <View key={m.key} testID={`milestone-${m.key}`} style={styles.milestoneCard}>
                <Text style={{ fontSize: 38 }}>{m.emoji}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 16, fontWeight: "800", color: C.warmBrown }}>{m.title}</Text>
                  <Text style={{ fontSize: 13, color: C.mutedBrown, marginTop: 2 }}>{m.subtitle}</Text>
                </View>
                <MemoryShareButton
                  petName={petName}
                  label={t("common.share")}
                  card={{ emoji: m.emoji, headline: m.title, subtitle: m.subtitle }}
                />
              </View>
            ))}
          </>
        )}

        {/* On this day */}
        <Text style={styles.sectionLabel}>{t("memoriesScreen.onThisDay")}</Text>
        {waiting && <ActivityIndicator color={C.coral} testID="memories-loading" />}
        {!waiting && failed ? (
          <ErrorState testID="memories-error" onRetry={() => (petId ? refetch() : refetchPets())} />
        ) : null}
        {!waiting && !failed && memories.length === 0 && (
          <Text style={{ fontSize: 13, color: C.mutedBrown }}>
            {t("memoriesScreen.empty")}
          </Text>
        )}
        {memories.map((m) => (
          <View key={m.id} testID={`memory-${m.id}`} style={styles.memoryCard}>
            <Image source={{ uri: m.image_url }} style={{ width: "100%", height: 240 }} contentFit="cover" />
            <View style={{ padding: 14, flexDirection: "row", alignItems: "center" }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: "800", color: C.warmBrown }}>
                  {t("memoriesScreen.yearsAgo", { count: m.yearsAgo })}
                </Text>
                {m.caption ? (
                  <Text style={{ fontSize: 13, color: C.mutedBrown, marginTop: 2 }}>{m.caption}</Text>
                ) : null}
              </View>
              <MemoryShareButton
                petName={petName}
                label={t("common.share")}
                card={{
                  photoUri: m.image_url,
                  headline: `${petName || t("memoriesScreen.myPup")} · ${t("memoriesScreen.yearsAgo", { count: m.yearsAgo })}`,
                  subtitle: t("memoriesScreen.onThisDayLower"),
                }}
              />
            </View>
          </View>
        ))}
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
  wrappedBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: C.coral,
    borderRadius: 18,
    padding: 18,
    marginBottom: 8,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "800",
    color: C.mutedBrown,
    letterSpacing: 0.8,
    marginTop: 24,
    marginBottom: 12,
  },
  milestoneCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1.5,
    borderColor: C.peach,
  },
  memoryCard: {
    backgroundColor: C.card,
    borderRadius: 18,
    overflow: "hidden",
    marginBottom: 14,
    borderWidth: 1,
    borderColor: C.peach,
  },
};

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
