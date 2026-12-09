import React, { useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, FlatList, ActivityIndicator, RefreshControl } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import * as Location from "expo-location";
import { ArrowLeft, Search, Package, MapPin, X, Pill } from "lucide-react-native";
import Image from "@/components/ui/RemoteImage";
import { COLORS } from "@/constants/colors";
import { TYPE, RADIUS, SPACING, MATERIALS, BLUR } from "@/constants/theme";
import { Card, PressableScale, GlassSurface } from "@/components/ui";
import { useProductSearch } from "@/hooks/useProductSearch";
import { useRefresh } from "@/hooks/useRefresh";
import { parseProductQuery } from "@/utils/productQuery";
import { formatMoney } from "@/utils/money";
import { requestLocationWithRationale } from "@/utils/permissionAlert";

// /shop-search — "dog food in stock near me". The person types or says what they need; parseProductQuery (offline,
// EN + ES) turns it into a kind / pet / brand / words filter shown as removable chips, and GET /api/shop/products/search
// lists what PawPi shops have IN STOCK now, nearest first when location is on. Tapping a result opens the shop.
//
// Params: q = the raw text (from the Shop screen or the talking search), near=1 to ask for location up front.
// Real data only: no shops or stock → the empty state.

export default function ShopSearchScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const params = useLocalSearchParams();
  const initialText = typeof params.q === "string" ? params.q : "";

  const [text, setText] = useState(initialText);
  const [submitted, setSubmitted] = useState(initialText);
  const [removed, setRemoved] = useState({}); // chips the person took off: { kind, species, brand }
  const [coord, setCoord] = useState(null);
  const [locationOff, setLocationOff] = useState(false);

  const parsed = useMemo(() => parseProductQuery(submitted), [submitted]);
  // Not a recognised product ask → search the words as typed.
  const ask = useMemo(() => {
    const base = parsed ?? { kind: null, species: null, brand: null, terms: submitted.trim(), nearMe: false };
    return {
      kind: removed.kind ? null : base.kind,
      species: removed.species ? null : base.species,
      brand: removed.brand ? null : base.brand,
      terms: base.terms,
    };
  }, [parsed, submitted, removed]);

  // Nearest first needs the device location; ask once. Denied → the list still works, unsorted by distance.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await requestLocationWithRationale(Location, t);
        if (status !== "granted") {
          if (active) setLocationOff(true);
          return;
        }
        const pos = await Location.getCurrentPositionAsync({});
        const la = pos?.coords?.latitude;
        const ln = pos?.coords?.longitude;
        if (active && Number.isFinite(la) && Number.isFinite(ln)) setCoord({ lat: la, lng: ln });
        else if (active) setLocationOff(true);
      } catch {
        if (active) setLocationOff(true);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { data: items, isLoading, isError, refetch, fetchStatus } = useProductSearch({
    ...ask,
    lat: coord?.lat,
    lng: coord?.lng,
  });
  const { refreshing, onRefresh } = useRefresh(refetch);
  const hasAsk = Boolean(ask.kind || ask.species || ask.brand || ask.terms);
  const loading = hasAsk && isLoading && fetchStatus !== "idle";

  const submit = () => {
    setRemoved({});
    setSubmitted(text);
  };

  const chips = [
    ask.kind ? { key: "kind", label: t(`shop.search.kind.${ask.kind}`) } : null,
    ask.species ? { key: "species", label: t(`shop.search.species.${ask.species}`) } : null,
    ask.brand ? { key: "brand", label: ask.brand.replace(/\b\w/g, (c) => c.toUpperCase()) } : null,
    coord ? { key: "near", label: t("shop.search.nearMe"), fixed: true } : null,
  ].filter(Boolean);

  const dateText = (iso) => {
    try {
      return new Date(iso).toLocaleDateString(i18n.language?.startsWith("es") ? "es-AR" : "en-US", {
        day: "numeric",
        month: "short",
      });
    } catch {
      return "";
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <GlassSurface
        intensity={BLUR.thick}
        style={{ borderBottomWidth: 1, borderColor: MATERIALS.glassBorder }}
        contentStyle={{ paddingTop: insets.top, paddingHorizontal: SPACING.xl, paddingBottom: SPACING.md }}
      >
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <PressableScale
            accessibilityLabel={t("common.back")}
            accessibilityRole="button"
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            onPress={() => router.back()}
            style={{ marginRight: SPACING.md }}
          >
            <ArrowLeft size={22} color={COLORS.warmBrown} />
          </PressableScale>
          <View style={{ flex: 1 }}>
            <Text style={[TYPE.title, { color: COLORS.warmBrown }]}>{t("shop.search.title")}</Text>
            <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: 1 }]}>{t("shop.search.subtitle")}</Text>
          </View>
        </View>
        <View
          style={{
            marginTop: SPACING.md,
            flexDirection: "row",
            alignItems: "center",
            borderWidth: 1,
            borderColor: COLORS.peach,
            borderRadius: RADIUS.control,
            backgroundColor: COLORS.card,
            paddingHorizontal: SPACING.md,
          }}
        >
          <Search size={18} color={COLORS.mutedBrown} />
          <TextInput
            value={text}
            onChangeText={setText}
            onSubmitEditing={submit}
            returnKeyType="search"
            placeholder={t("shop.search.placeholder")}
            placeholderTextColor={COLORS.mutedBrown}
            accessibilityLabel={t("shop.search.placeholder")}
            style={[TYPE.body, { flex: 1, color: COLORS.warmBrown, paddingVertical: SPACING.sm, marginLeft: SPACING.sm }]}
          />
          <PressableScale accessibilityRole="button" accessibilityLabel={t("shop.search.search")} onPress={submit}>
            <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "700" }]}>{t("shop.search.search")}</Text>
          </PressableScale>
        </View>
        {chips.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm, marginTop: SPACING.sm }}>
            {chips.map((c) => (
              <PressableScale
                key={c.key}
                disabled={c.fixed}
                accessibilityRole="button"
                accessibilityLabel={c.fixed ? c.label : t("shop.search.removeFilter", { label: c.label })}
                onPress={() => setRemoved((r) => ({ ...r, [c.key]: true }))}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: SPACING.md,
                  paddingVertical: 4,
                  borderRadius: RADIUS.chip,
                  borderWidth: 1,
                  borderColor: COLORS.coral,
                  backgroundColor: COLORS.coral + "18",
                }}
              >
                {c.fixed ? <MapPin size={12} color={COLORS.coral} /> : null}
                <Text style={[TYPE.footnote, { color: COLORS.coral, fontWeight: "700" }]}>{c.label}</Text>
                {c.fixed ? null : <X size={12} color={COLORS.coral} />}
              </PressableScale>
            ))}
          </View>
        ) : null}
      </GlassSurface>

      <FlatList
        data={!hasAsk || loading || isError ? [] : items ?? []}
        keyExtractor={(it) => String(it.id)}
        contentContainerStyle={{ padding: SPACING.lg, paddingBottom: 80 }}
        initialNumToRender={8}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={COLORS.coral} colors={[COLORS.coral]} />
        }
        ListHeaderComponent={
          locationOff && hasAsk ? (
            <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginBottom: SPACING.md }]}>
              {t("shop.search.locationOff")}
            </Text>
          ) : null
        }
        renderItem={({ item }) => (
          <ProductResult
            item={item}
            t={t}
            dateText={dateText}
            onPress={() => router.push({ pathname: "/service/provider", params: { slug: item.shop.slug } })}
          />
        )}
        ListEmptyComponent={
          !hasAsk ? (
            <Empty title={t("shop.search.needWhat")} />
          ) : loading ? (
            <View style={{ paddingVertical: 48, alignItems: "center" }}>
              <ActivityIndicator color={COLORS.coral} />
            </View>
          ) : isError ? (
            <Empty title={t("shop.search.error")} />
          ) : (
            <Empty title={t("shop.search.emptyTitle")} body={t("shop.search.emptyBody")} />
          )
        }
      />
    </View>
  );
}

function ProductResult({ item, t, dateText, onPress }) {
  const km = item.shop?.distance_km;
  return (
    <PressableScale accessibilityRole="button" onPress={onPress}>
      <Card
        level="sm"
        radius={RADIUS.card}
        borderColor={COLORS.peach}
        style={{ padding: SPACING.lg, marginBottom: SPACING.md, flexDirection: "row", gap: SPACING.md }}
      >
        {item.image_url ? (
          <Image
            source={{ uri: item.image_url }}
            style={{ width: 56, height: 56, borderRadius: RADIUS.control, backgroundColor: COLORS.sand }}
          />
        ) : (
          <View
            style={{
              width: 56,
              height: 56,
              borderRadius: RADIUS.control,
              backgroundColor: COLORS.sand,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <Package size={24} color={COLORS.coral} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={[TYPE.headline, { color: COLORS.warmBrown }]} numberOfLines={2}>
            {item.name}
          </Text>
          {item.brand ? (
            <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]} numberOfLines={1}>
              {item.brand}
            </Text>
          ) : null}
          <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "800", marginTop: 2 }]}>
            {formatMoney(item.price_cents, item.currency) ?? ""}
          </Text>
          <Text style={[TYPE.footnote, { color: COLORS.warmBrown, marginTop: 2 }]}>
            {t("shop.search.inStock", { count: item.stock_qty })}
            {item.stock_updated_at ? ` · ${t("shop.search.updated", { date: dateText(item.stock_updated_at) })}` : ""}
          </Text>
          {item.is_rx ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 }}>
              <Pill size={12} color={COLORS.terracotta ?? COLORS.coral} />
              <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, flexShrink: 1 }]}>{t("shop.search.rx")}</Text>
            </View>
          ) : null}
          <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: SPACING.xs }]} numberOfLines={1}>
            {item.shop?.name}
            {km != null ? ` · ${t("shop.search.away", { km: km < 10 ? km.toFixed(1) : Math.round(km) })}` : ""}
          </Text>
        </View>
      </Card>
    </PressableScale>
  );
}

function Empty({ title, body }) {
  return (
    <View style={{ paddingVertical: 48, paddingHorizontal: SPACING.xl, alignItems: "center" }}>
      <Package size={32} color={COLORS.mutedBrown} />
      <Text style={[TYPE.headline, { color: COLORS.warmBrown, textAlign: "center", marginTop: SPACING.md }]}>{title}</Text>
      {body ? (
        <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, textAlign: "center", marginTop: SPACING.xs }]}>{body}</Text>
      ) : null}
    </View>
  );
}

export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
