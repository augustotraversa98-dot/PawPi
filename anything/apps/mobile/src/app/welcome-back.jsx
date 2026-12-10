// "Welcome back — here's what your pack did" (unit E12).
//
// Shown when a lapsed owner returns. WARM, never guilt: it celebrates what's waiting (friends' real
// recent moments, an upcoming milestone) and offers a free one-tap streak repair within the grace
// window. All real — a clean empty state when there's nothing, never fabricated activity.

import React from "react";
import { COLORS } from "@/constants/theme";
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from "react-native";
import { alertError } from "@/utils/appAlert";
import { ErrorState } from "@/components/ui";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { goBackOr } from "@/utils/navigationBack";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Cake, Flame } from "lucide-react-native";
import { useCurrentPet, usePetProfile } from "@/hooks/usePetProfile";
import { useReengagement, useReengagementAction } from "@/hooks/useReengagement";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  peach: COLORS.peach,
  sageDark: COLORS.sageDark,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
};

export default function WelcomeBackScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  // Opened from a push / inbox row about one dog (?petId=): show THAT dog, not whichever is active.
  const params = useLocalSearchParams();
  const { data: activePet } = useCurrentPet();
  const { data: pets } = usePetProfile();
  const askedPet = params?.petId ? (pets?.find((p) => String(p.id) === String(params.petId)) ?? null) : null;
  const currentPet = askedPet ?? activePet;
  const petId = currentPet?.id;
  const petName = currentPet?.name || t("welcomeBack.petFallback");

  const { data, isLoading, isError, refetch } = useReengagement(petId);
  // A failed read used to fall through to the headline + "When Rex's friends post…" with no streak-repair offer: the person
  // opening the win-back push on a bad connection was told nothing had happened and lost the one-tap repair. Say so + Retry.
  const failed = !isLoading && isError && !data;
  const action = useReengagementAction(petId);
  const wb = data?.welcome_back || {};

  // Both used to fail silently (and opt-out did nothing visible even when it worked).
  const onRepair = async () => {
    if (action.isPending) return;
    try {
      await action.repair();
    } catch (e) {
      alertError(e, "common.pleaseTryAgain");
    }
  };
  const onOptOut = async () => {
    if (action.isPending) return;
    try {
      await action.optOut();
      Alert.alert(t("welcomeBack.optedOut"));
      goBackOr(router, "/(tabs)");
    } catch (e) {
      alertError(e, "common.pleaseTryAgain");
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.cream, paddingTop: insets.top }}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} testID="welcome-back-close" onPress={() => goBackOr(router, "/(tabs)")} style={{ marginRight: 12 }}>
          <ArrowLeft size={22} color={C.warmBrown} />
        </TouchableOpacity>
        <Text style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown }}>
          {t("welcomeBack.title", { name: petName })}
        </Text>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40 }}>
        {isLoading && <ActivityIndicator color={C.coral} testID="welcome-back-loading" />}

        {failed ? <ErrorState testID="welcome-back-error" onRetry={() => refetch()} /> : null}

        {!isLoading && !failed && (
          <>
            <View style={styles.hero}>
              <Text testID="welcome-back-headline" style={styles.heroText}>
                {t("welcomeBack.headline", { name: petName })}
              </Text>
            </View>

            {/* One-tap streak repair (free, within the grace window) */}
            {wb.repair_available ? (
              <TouchableOpacity testID="welcome-back-repair" onPress={onRepair} style={styles.repairCard}>
                <Flame size={22} color={C.coral} />
                <Text style={{ flex: 1, fontSize: 14, fontWeight: "700", color: C.warmBrown }}>
                  {t("welcomeBack.repair", { name: petName })}
                </Text>
              </TouchableOpacity>
            ) : null}

            {/* Upcoming milestone */}
            {wb.milestone ? (
              <View testID="welcome-back-milestone" style={styles.milestoneCard}>
                <Cake size={22} color={C.coral} />
                <Text style={{ flex: 1, fontSize: 14, fontWeight: "700", color: C.warmBrown }}>
                  {wb.milestone.kind === "birthday"
                    ? t("welcomeBack.milestoneBirthday", { name: petName, days: wb.milestone.in_days })
                    : t("welcomeBack.milestoneGotcha", { name: petName, days: wb.milestone.in_days })}
                </Text>
              </View>
            ) : null}

            {/* Friends' real recent moments */}
            {wb.friends?.length > 0 ? (
              <View testID="welcome-back-friends">
                <Text style={styles.sectionLabel}>{t("welcomeBack.friendsTitle")}</Text>
                {wb.friends.map((f) => (
                  <View key={f.pet_id} style={styles.friendCard} testID={`wb-friend-${f.pet_id}`}>
                    {f.image_url ? (
                      <Image source={{ uri: f.image_url }} style={{ width: "100%", height: 200 }} contentFit="cover" />
                    ) : null}
                    <Text style={{ padding: 12, fontSize: 14, fontWeight: "700", color: C.warmBrown }}>
                      {t("welcomeBack.friendPosted", { name: f.name })}
                    </Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.empty}>{t("welcomeBack.friendsEmpty", { name: petName })}</Text>
            )}

            {/* Gentle opt-out */}
            <TouchableOpacity testID="welcome-back-optout" accessibilityRole="button" onPress={onOptOut} disabled={action.isPending} style={{ marginTop: 24 }}>
              <Text style={styles.optOut}>{t("welcomeBack.optOut")}</Text>
            </TouchableOpacity>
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
  hero: { backgroundColor: C.coral, borderRadius: 18, padding: 20, marginBottom: 16 },
  heroText: { fontSize: 18, fontWeight: "900", color: "#FFF", lineHeight: 24 },
  repairCard: {
    flexDirection: "row", alignItems: "center", gap: 12,
    backgroundColor: C.card, borderRadius: 16, padding: 16, marginBottom: 12,
    borderWidth: 1.5, borderColor: C.coral,
  },
  milestoneCard: {
    flexDirection: "row", alignItems: "center", gap: 12,
    backgroundColor: C.card, borderRadius: 16, padding: 14, marginBottom: 12,
    borderWidth: 1.5, borderColor: C.peach,
  },
  sectionLabel: {
    fontSize: 12, fontWeight: "800", color: C.mutedBrown, letterSpacing: 0.8,
    marginTop: 12, marginBottom: 12,
  },
  friendCard: {
    backgroundColor: C.card, borderRadius: 18, overflow: "hidden", marginBottom: 14,
    borderWidth: 1, borderColor: C.peach,
  },
  empty: { fontSize: 13, color: C.mutedBrown, marginTop: 12 },
  optOut: { fontSize: 13, color: C.mutedBrown, textAlign: "center", textDecorationLine: "underline" },
};

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
