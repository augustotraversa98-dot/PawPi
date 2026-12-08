// The multi-pet household home (unit E14).
//
// Lists all the household's dogs (owned + co-cared) with each one's ring status + streak at a glance;
// tapping a dog switches the ACTIVE pet (persisted selection — every useCurrentPet consumer follows it,
// so ring / health / profile / feed authoring all respect the tap). Optional opt-in family streak: a
// household flame that advances when EVERY dog's ring closed. Never shames one dog for another.

import React from "react";
import { COLORS } from "@/constants/theme";
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator } from "react-native";
import { Switch } from "@/components/ui/Switch";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Flame, Check, Circle } from "lucide-react-native";
import { useHousehold, useFamilyStreakOptIn } from "@/hooks/useHousehold";
import useSelectedPetStore from "@/store/selectedPetStore";
import { goBackOr } from "@/utils/navigationBack";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  peach: COLORS.peach,
  sageDark: COLORS.sageDark,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
};

export default function HouseholdScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const { data, isLoading, isError, refetch } = useHousehold();
  const familyStreak = useFamilyStreakOptIn();
  const selectedPetId = useSelectedPetStore((s) => s.selectedPetId);
  const setSelectedPetId = useSelectedPetStore((s) => s.setSelectedPetId);

  const dogs = data?.dogs || [];
  const fs = data?.family_streak;
  const showFamilyStreak = (data?.owned_count || 0) >= 2;

  const onSwitch = (petId) => {
    setSelectedPetId(petId); // persisted; reflected across every surface via useCurrentPet
    goBackOr(router, "/(tabs)/more");
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.cream, paddingTop: insets.top }}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} testID="household-back" onPress={() => goBackOr(router, "/(tabs)/more")} style={{ marginRight: 12 }}>
          <ArrowLeft size={22} color={C.warmBrown} />
        </TouchableOpacity>
        <Text style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown }}>{t("household.homeTitle")}</Text>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40 }}>
        {isLoading && <ActivityIndicator color={C.coral} testID="household-loading" />}

        {!isLoading && isError && !data ? (
          // A failed read must not look like "no dogs": say so and offer a retry.
          <View testID="household-error" style={{ alignItems: "center", paddingVertical: 32 }}>
            <Text style={{ fontSize: 15, color: C.mutedBrown, textAlign: "center", lineHeight: 21 }}>
              {t("household.loadError")}
            </Text>
            <TouchableOpacity
              testID="household-retry"
              accessibilityRole="button"
              onPress={() => refetch()}
              style={{ marginTop: 16, backgroundColor: C.coral, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 24 }}
            >
              <Text style={{ color: "#FFF", fontWeight: "800" }}>{t("common.retry")}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {!isLoading && !(isError && !data) && (
          <>
            {/* Family streak (opt-in, 2+ dogs) */}
            {showFamilyStreak ? (
              <View testID="family-streak" style={styles.familyCard}>
                <Flame size={24} color={fs?.opted_in ? C.coral : C.mutedBrown} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.familyTitle}>{t("household.familyStreakTitle")}</Text>
                  <Text style={styles.familyHint}>
                    {fs?.opted_in
                      ? t("household.familyStreakActive", { count: fs?.current ?? 0 })
                      : t("household.familyStreakHint")}
                  </Text>
                </View>
                <Switch
                  testID="family-streak-toggle"
                  accessibilityLabel={t("household.familyStreakTitle")}
                  value={!!fs?.opted_in}
                  onValueChange={(v) => (v ? familyStreak.optIn() : familyStreak.optOut()).then(() => true, () => false)}
                />
              </View>
            ) : null}

            {dogs.length === 0 ? (
              <Text testID="household-empty" style={{ fontSize: 15, color: C.mutedBrown, textAlign: "center", lineHeight: 21, paddingVertical: 32 }}>
                {t("household.emptyBody")}
              </Text>
            ) : (
              <Text style={styles.sectionLabel}>{t("household.dogsLabel")}</Text>
            )}
            {dogs.map((d) => {
              const isActive = d.id === selectedPetId;
              return (
                <TouchableOpacity
                  key={d.id}
                  testID={`household-dog-${d.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isActive }}
                  onPress={() => onSwitch(d.id)}
                  style={[styles.dogRow, isActive && styles.dogRowActive]}
                >
                  <Image source={{ uri: d.avatar_url }} style={styles.dogAvatar} contentFit="cover" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.dogName}>
                      {d.name}
                      {!d.is_mine ? <Text style={styles.coCared}>  {t("household.coCared")}</Text> : null}
                    </Text>
                    <Text style={styles.dogStreak}>
                      {t("household.streakDays", { count: d.streak?.current ?? 0 })}
                    </Text>
                  </View>
                  <View style={styles.ring} testID={`household-ring-${d.id}`}>
                    {d.ring_closed ? (
                      <Check size={18} color={C.sageDark} />
                    ) : (
                      <Circle size={18} color={C.peach} />
                    )}
                  </View>
                </TouchableOpacity>
              );
            })}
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
  familyCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1.5,
    borderColor: C.peach,
  },
  familyTitle: { fontSize: 15, fontWeight: "800", color: C.warmBrown },
  familyHint: { fontSize: 12, color: C.mutedBrown, marginTop: 2 },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "800",
    color: C.mutedBrown,
    letterSpacing: 0.8,
    marginBottom: 12,
  },
  dogRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: C.peach,
  },
  dogRowActive: { borderColor: C.coral, borderWidth: 2 },
  dogAvatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: C.peach },
  dogName: { fontSize: 15, fontWeight: "800", color: C.warmBrown },
  coCared: { fontSize: 12, color: C.sageDark, fontWeight: "700" },
  dogStreak: { fontSize: 12, color: C.mutedBrown, marginTop: 2 },
  ring: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
};

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
