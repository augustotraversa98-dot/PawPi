import React from "react";
import { COLORS } from "@/constants/theme";
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { goBackOr } from "@/utils/navigationBack";
import { ErrorState } from "@/components/ui";
import { ArrowLeft } from "lucide-react-native";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { usePetHistory } from "@/hooks/useMemories";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { buildWrapped, wrappedSlides } from "@/utils/memoriesWrapped";
import { MemoryShareButton } from "@/components/Feed/MemoryShareButton";
import { useTranslation } from "react-i18next";
import { translate } from "@/utils/appAlert";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  peach: COLORS.peach,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
};

export default function WrappedScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { data: currentPet, isLoading: petsLoading, isError: petsError, refetch: refetchPets } = useCurrentPet();
  const petId = currentPet?.id;
  const petName = currentPet?.name;

  const { data: history, isLoading, isError, refetch } = usePetHistory(petId);
  // Until a pet is resolved the history query is DISABLED (not loading): that used to show "your Wrapped is growing" on a
  // cold open. Wait for the pets read; a failed load is not "not enough moments yet": show the error + Retry instead.
  const waiting = isLoading || (!petId && petsLoading);
  const failed = (isError && !history) || (!petId && !petsLoading && petsError);
  const today = getLocalPostDateString();
  const wrapped = buildWrapped(currentPet, {
    postDates: (history || []).map((p) => p.post_date),
    today,
  });
  const slides = wrappedSlides(wrapped);

  return (
    <View style={{ flex: 1, backgroundColor: C.cream, paddingTop: insets.top }}>
      <View style={styles.header}>
        <TouchableOpacity testID="wrapped-back" accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => goBackOr(router, "/memories")} style={{ marginRight: 12 }}>
          <ArrowLeft size={22} color={C.warmBrown} />
        </TouchableOpacity>
        <Text numberOfLines={1} style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown, flexShrink: 1 }}>
          {petName
            ? t("screensUi.wrapped.titleWithPet", { name: petName })
            : t("screensUi.wrapped.title")}
        </Text>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40 }}>
        {waiting && <ActivityIndicator color={C.coral} testID="wrapped-loading" />}

        {!waiting && failed ? (
          <ErrorState testID="wrapped-error" onRetry={() => (petId ? refetch() : refetchPets())} />
        ) : null}

        {!waiting && !failed && !wrapped.hasEnough && (
          <View testID="wrapped-empty" style={{ alignItems: "center", padding: 30 }}>
            <Text style={{ fontSize: 44 }}>🌱</Text>
            <Text style={{ fontSize: 17, fontWeight: "800", color: C.warmBrown, marginTop: 14, textAlign: "center" }}>
              {t("screensUi.wrapped.yourWrappedIsGrowing")}
            </Text>
            <Text style={{ fontSize: 13, color: C.mutedBrown, marginTop: 6, textAlign: "center", lineHeight: 19 }}>
              {wrapped.message}
            </Text>
          </View>
        )}

        {!waiting && !failed && wrapped.hasEnough &&
          slides.map((s) => (
            <View key={s.key} testID={`slide-${s.key}`} style={styles.slide}>
              <Text style={{ fontSize: 52, marginBottom: 10 }}>{s.emoji}</Text>
              {s.stat ? (
                <Text style={{ fontSize: 48, fontWeight: "900", color: C.coral, textAlign: "center" }}>{s.stat}</Text>
              ) : null}
              {s.headline ? (
                <Text style={{ fontSize: 24, fontWeight: "900", color: C.warmBrown, textAlign: "center" }}>{s.headline}</Text>
              ) : null}
              <Text style={{ fontSize: 15, fontWeight: "600", color: C.mutedBrown, textAlign: "center", marginTop: 8 }}>
                {s.label || s.sub}
              </Text>
              <View style={{ marginTop: 16 }}>
                <MemoryShareButton
                  petName={petName}
                  label={t("screensUi.wrapped.shareSlide")}
                  card={{
                    emoji: s.emoji,
                    stat: s.stat,
                    statLabel: s.label,
                    headline:
                      s.headline ||
                      t("screensUi.wrapped.titleWithPet", { name: petName || translate("leftoverUi.myPup", "My pup") }),
                    subtitle: s.sub || s.label,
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
  slide: {
    backgroundColor: C.card,
    borderRadius: 22,
    padding: 28,
    marginBottom: 16,
    alignItems: "center",
    borderWidth: 1.5,
    borderColor: C.peach,
  },
};

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
