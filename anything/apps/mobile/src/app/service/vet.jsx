import React from "react";
import { View, Text, ActivityIndicator, FlatList, RefreshControl } from "react-native";
// Network photos: cached, downsampled, retried (see RemoteImage).
import Image from "@/components/ui/RemoteImage";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { goBackOr } from "@/utils/navigationBack";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  Stethoscope,
  ChevronRight,
  MessageSquare,
} from "lucide-react-native";
import { COLORS } from "@/constants/colors";
import {
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  BLUR,
} from "@/constants/theme";
import { Card, PressableScale, GlassSurface } from "@/components/ui";
import { useRefresh } from "@/hooks/useRefresh";
import { useDiscoverProviders } from "@/hooks/useProviders";
import { providerTypeLabel } from "@/utils/providerTypeLabel";
import RatingBadge from "@/components/Providers/RatingBadge";
import ProviderListControls, {
  useProviderListFilter,
} from "@/components/Providers/ProviderListControls";

// Veterinary discovery — browse PUBLISHED vet providers (real data, no mocks).
// Tapping a card opens the provider's public profile (provider.jsx) by slug.
export default function VetScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const { data: providers, isLoading, isError, refetch } =
    useDiscoverProviders("vet");
  const { query, setQuery, sort, setSort, filtered } =
    useProviderListFilter(providers);
  const hasProviders = !!providers && providers.length > 0;
  const { refreshing, onRefresh } = useRefresh(refetch);

  const openProvider = (slug) => {
    // Say the owner came for a vet visit (as grooming / walking do), so the storefront does not ask again.
    router.push({ pathname: "/service/provider", params: { slug, capability: "vet" } });
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <GlassSurface
        intensity={BLUR.thick}
        style={{
          borderBottomWidth: 1,
          borderColor: MATERIALS.glassBorder,
        }}
        contentStyle={{
          paddingTop: insets.top,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md + 2,
          flexDirection: "row",
          alignItems: "center",
        }}
      >
        <PressableScale accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          onPress={() => goBackOr(router, "/(tabs)/services")}
          style={{ marginRight: SPACING.md + 2 }}
        >
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </PressableScale>
        <View style={{ flex: 1 }}>
          <Text style={[TYPE.title, { color: COLORS.warmBrown }]}>
            {t("servicesUi.vet.veterinary")}
          </Text>
          <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: 1 }]}>
            {t("servicesUi.vet.findAndBookAVet")}
          </Text>
        </View>
        {/* Owner ↔ provider Messages inbox (ticket 2.5). */}
        <PressableScale
          accessibilityRole="button"
          onPress={() => router.push({ pathname: "/messages", params: { filter: "businesses" } })}
          accessibilityLabel={t("servicesUi.vet.messages")}
          style={{
            width: 40,
            height: 40,
            borderRadius: RADIUS.chip,
            backgroundColor: COLORS.sand,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <MessageSquare size={20} color={COLORS.coral} />
        </PressableScale>
      </GlassSurface>

      {/* PERF (crash fix): virtualized list. Once the seeded directory populates this screen
          (1,000+ vets), rendering every card in a ScrollView froze/crashed the JS thread; a
          FlatList mounts only what's visible. Controls sit in ListHeaderComponent (passed as an
          element so the search box keeps focus while typing); all states go through
          ListEmptyComponent. */}
      <FlatList
        data={isLoading || !hasProviders ? [] : filtered}
        keyExtractor={(p) => String(p.id)}
        contentContainerStyle={{ padding: SPACING.lg, paddingBottom: 80 }}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={COLORS.coral}
            colors={[COLORS.coral]}
          />
        }
        ListHeaderComponent={
          hasProviders ? (
            <ProviderListControls
              query={query}
              setQuery={setQuery}
              sort={sort}
              setSort={setSort}
            />
          ) : null
        }
        renderItem={({ item }) => (
          <ProviderCard provider={item} onPress={() => openProvider(item.slug)} />
        )}
        ListEmptyComponent={
          isLoading ? (
            <View style={{ paddingVertical: 48, alignItems: "center" }}>
              <ActivityIndicator color={COLORS.coral} />
            </View>
          ) : isError && providers === undefined ? (
            <EmptyState
              title={t("servicesUi.vet.couldnTLoadVets")}
              body={t("leftoverUi.services.errorPullDown")}
            />
          ) : !hasProviders ? (
            <EmptyState
              title={t("servicesUi.vet.noVetsAvailableYet")}
              body={t("leftoverUi.services.vetsJoining")}
            />
          ) : (
            <EmptyState
              title={t("common.noResults")}
              body={t("providers.noMatchBody", { query: query.trim() })}
            />
          )
        }
      />
    </View>
  );
}

function ProviderCard({ provider, onPress }) {
  const { t } = useTranslation();
  return (
    <PressableScale accessibilityRole="button" onPress={onPress} style={{ marginBottom: SPACING.md + 2 }}>
      <Card
        level="sm"
        borderColor={COLORS.peach}
        style={{
          padding: SPACING.lg,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACING.md + 2,
        }}
      >
        {provider.logo_url ? (
          <Image
            source={{ uri: provider.logo_url }}
            style={{ width: 52, height: 52, borderRadius: RADIUS.control - 2, backgroundColor: COLORS.sand }}
          />
        ) : (
          <View
            style={{
              width: 52,
              height: 52,
              borderRadius: RADIUS.control - 2,
              backgroundColor: COLORS.sand,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <Stethoscope size={24} color={COLORS.coral} />
          </View>
        )}

        <View style={{ flex: 1 }}>
          <Text
            style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800" }]}
            numberOfLines={1}
          >
            {provider.name}
          </Text>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: SPACING.sm,
              marginTop: 2,
            }}
          >
            {provider.provider_type ? (
              <Text
                style={[
                  TYPE.footnote,
                  { flexShrink: 1, fontWeight: "700", color: COLORS.coral },
                ]}
              >
                {providerTypeLabel(t, provider.provider_type)}
              </Text>
            ) : null}
            <RatingBadge
              avgRating={provider.avg_rating}
              reviewCount={provider.review_count}
            />
          </View>
          {provider.bio ? (
            <Text
              style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500", marginTop: SPACING.xs }]}
              numberOfLines={2}
            >
              {provider.bio}
            </Text>
          ) : null}
        </View>

        <ChevronRight size={20} color={COLORS.mutedBrown} />
      </Card>
    </PressableScale>
  );
}

function EmptyState({ title, body }) {
  return (
    <Card
      level="none"
      borderColor={COLORS.peach}
      style={{ padding: SPACING.xxl + SPACING.xs, alignItems: "center" }}
    >
      <Stethoscope size={32} color={COLORS.mutedBrown} />
      <Text
        style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800", marginTop: SPACING.md }]}
      >
        {title}
      </Text>
      <Text
        style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500", marginTop: SPACING.xs + 2, textAlign: "center" }]}
      >
        {body}
      </Text>
    </Card>
  );
}
