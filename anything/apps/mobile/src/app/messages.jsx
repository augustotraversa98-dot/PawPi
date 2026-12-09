import React, { useMemo, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Alert,
} from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { X, ArrowLeft, Search, User, Store } from "lucide-react-native";
import { useGuardedRouter } from "@/hooks/useGuardedRouter";
import { useLocalSearchParams } from "expo-router";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/colors";
import { TYPE, RADIUS, SPACING, MATERIALS, BLUR } from "@/constants/theme";
import { Card, PressableScale, GlassSurface, ErrorState } from "@/components/ui";
import { useDMThreads } from "@/hooks/useDMs";
import { useMyThreads } from "@/hooks/useProviders";
import { useSearch, useDebouncedValue } from "@/hooks/useSearch";
import { formatLocalDate } from "@/utils/localeDateTime";
import { localCalendarDaysAgo } from "@/utils/relativeTime";

// Unified Messages hub (ticket 2.40): owner↔owner DMs (people) AND owner↔business
// provider chats, side by side with an All / People / Businesses filter, plus an
// owner search to start a new DM. The two backends stay SEPARATE (dm_threads vs
// message_threads) — this screen only presents them together. No mock data.

// `t` keeps "Yesterday" in the app language (it was hardcoded English in Spanish too).
const formatMessageTime = (timestamp, t) => {
  if (!timestamp) return "";
  const now = new Date();
  const then = new Date(timestamp);
  const diffMins = Math.floor((now - then) / 60000);
  const diffHours = Math.floor((now - then) / 3600000);
  const diffDays = localCalendarDaysAgo(then, now); // calendar days past the first 24 h
  // Under a minute (or a server clock a little ahead of the phone) is "now", never "0m" / "-2m".
  if (diffMins < 1) return t("notifications.justNow");
  // Units come from the catalog ("5m" / "hace 5 min"), not hardcoded English letters (R2-J-14).
  if (diffMins < 60) return t("feed.minutesShort", { count: diffMins });
  if (diffHours < 24) return t("feed.hoursShort", { count: diffHours });
  if (diffDays === 1) return t("notifications.yesterday");
  if (diffDays < 7) return t("feed.daysShort", { count: diffDays });
  return formatLocalDate(then, { day: "numeric", month: "numeric", year: "numeric" });
};

// Normalize a people DM thread + a business provider thread into one row shape.
function dmToItem(th, t) {
  return {
    key: `dm-${th.id}`,
    kind: "people",
    name: th.other_name || t("messagesScreen.petParent"),
    avatar: th.other_avatar_url || "",
    body: th.last_message_body,
    imagePreview: th.last_message_image_url,
    at: th.last_message_at,
    unread: th.unread_count ?? 0,
    open: (router) =>
      router.push({
        pathname: "/chat",
        params: {
          threadId: String(th.id),
          otherUserId: String(th.other_user_id),
          otherName: th.other_name || t("messagesScreen.petParent"),
          otherAvatar: th.other_avatar_url || "",
          otherPetId: th.other_pet_id != null ? String(th.other_pet_id) : "",
        },
      }),
  };
}

function providerToItem(th, t) {
  return {
    key: `biz-${th.id}`,
    kind: "businesses",
    name: th.provider_name || t("messagesScreen.provider"),
    avatar: th.provider_logo_url || "",
    body: th.last_message_body,
    imagePreview: th.last_message_attachment_url,
    at: th.last_message_at,
    unread: th.unread_count ?? 0,
    open: (router) =>
      router.push({
        pathname: "/provider-chat",
        params: {
          threadId: String(th.id),
          providerName: th.provider_name || t("messagesScreen.provider"),
          providerSlug: th.provider_slug || "",
          ownerUserId: String(th.owner_user_id),
        },
      }),
  };
}

export default function MessagesScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useGuardedRouter();
  const FILTERS_I = [
    { key: "all", label: t("messagesScreen.all") },
    { key: "people", label: t("messagesScreen.people") },
    { key: "businesses", label: t("messagesScreen.businesses") },
  ];
  const [searchQuery, setSearchQuery] = useState("");
  // One inbox for people AND businesses: the service screens open it on the Businesses filter
  // (?filter=businesses) instead of a second, business-only inbox with the same threads.
  const { filter: filterParam } = useLocalSearchParams();
  const [filter, setFilter] = useState(
    filterParam === "businesses" || filterParam === "people" ? filterParam : "all",
  );

  const {
    data: dmThreads,
    isLoading: loadingDM,
    isError: dmError,
    refetch: refetchDM,
  } = useDMThreads();
  const {
    data: bizThreads,
    isLoading: loadingBiz,
    isError: bizError,
    refetch: refetchBiz,
  } = useMyThreads();

  // Owner search to start a new DM (reuses the 2.25 search; owners only here).
  const debouncedQuery = useDebouncedValue(searchQuery, 300);
  const { data: searchResults, isFetching: searching } =
    useSearch(debouncedQuery);
  const owners = searchResults?.owners || [];

  const items = useMemo(() => {
    const people = (dmThreads || []).map((th) => dmToItem(th, t));
    const businesses = (bizThreads || []).map((th) => providerToItem(th, t));
    return [...people, ...businesses].sort(
      (a, b) => new Date(b.at || 0) - new Date(a.at || 0),
    );
  }, [dmThreads, bizThreads, t]);

  const q = searchQuery.trim().toLowerCase();
  const filtered = items.filter((it) => {
    if (filter !== "all" && it.kind !== filter) return false;
    if (!q) return true;
    return (
      it.name.toLowerCase().includes(q) ||
      (it.body || "").toLowerCase().includes(q)
    );
  });

  const isLoading = loadingDM || loadingBiz;
  // A failed load with nothing to show is an error + Retry, never "No conversations yet".
  const loadFailed = (dmError || bizError) && items.length === 0;

  // Push immediately; /chat gets-or-creates the 1:1 thread itself and shows a spinner / error (perf audit 2026-10-23,
  // F8.2). It used to await POST /api/dm-threads first, so the tap showed nothing for a round trip.
  const startChatWithOwner = (owner) => {
    setSearchQuery("");
    router.push({
      pathname: "/chat",
      params: {
        otherUserId: String(owner.id),
        otherName: owner.full_name || t("messagesScreen.petParent"),
        otherAvatar: owner.avatar_url || "",
        otherPetId: owner.pets?.[0]?.id != null ? String(owner.pets[0].id) : "",
      },
    });
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <GlassSurface
        intensity={BLUR.thick}
        style={{ borderBottomWidth: 1, borderColor: MATERIALS.glassBorder }}
        contentStyle={{
          paddingTop: insets.top + 6,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: SPACING.md,
          }}
        >
          <PressableScale testID="messages-back" accessibilityLabel={t("common.back")} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => router.back()} accessibilityRole="button">
            <ArrowLeft size={22} color={COLORS.mutedBrown} />
          </PressableScale>
          <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
            {t("messages.title")}
          </Text>
          <View style={{ width: 22 }} />
        </View>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            backgroundColor: MATERIALS.surfaceSunken,
            borderRadius: RADIUS.control,
            paddingHorizontal: SPACING.md,
            paddingVertical: SPACING.md,
            borderWidth: 1,
            borderColor: MATERIALS.hairline,
            gap: SPACING.sm,
          }}
        >
          <Search size={18} color={COLORS.mutedBrown} />
          <TextInput
            accessibilityLabel={t("messagesScreen.searchPlaceholder")}
            style={[TYPE.body, { flex: 1, color: COLORS.warmBrown, padding: 0 }]}
            placeholder={t("messagesScreen.searchPlaceholder")}
            placeholderTextColor={COLORS.mutedBrown}
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoCapitalize="none"
          />
          {searchQuery.length > 0 && (
            <PressableScale accessibilityLabel={t("common.close")} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => setSearchQuery("")} accessibilityRole="button">
              <X size={16} color={COLORS.mutedBrown} />
            </PressableScale>
          )}
        </View>

        {/* All / People / Businesses segmented filter */}
        <View style={{ flexDirection: "row", gap: SPACING.sm, marginTop: SPACING.md }}>
          {FILTERS_I.map((f) => {
            const active = filter === f.key;
            return (
              <PressableScale
                key={f.key}
                onPress={() => setFilter(f.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={{
                  paddingHorizontal: SPACING.lg,
                  paddingVertical: 7,
                  borderRadius: RADIUS.chip,
                  backgroundColor: active ? COLORS.coral : MATERIALS.surfaceSunken,
                  borderWidth: 1,
                  borderColor: active ? COLORS.coral : MATERIALS.hairline,
                }}
              >
                <Text
                  style={[
                    TYPE.subhead,
                    { fontWeight: "700", color: active ? "#FFF" : COLORS.mutedBrown },
                  ]}
                >
                  {f.label}
                </Text>
              </PressableScale>
            );
          })}
        </View>
      </GlassSurface>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {/* Owner search results — tap to start a DM (people only). */}
        {q.length >= 2 && (
          <View style={{ marginTop: SPACING.sm }}>
            <Text
              style={[
                TYPE.overline,
                { color: COLORS.mutedBrown, marginLeft: SPACING.xl, marginBottom: SPACING.xs },
              ]}
            >
              {t("messagesScreen.startNewChat")}
            </Text>
            {searching && owners.length === 0 ? (
              <View style={{ alignItems: "center", paddingVertical: SPACING.lg }}>
                <ActivityIndicator color={COLORS.coral} />
              </View>
            ) : owners.length === 0 ? (
              <Text
                style={[
                  TYPE.subhead,
                  {
                    fontWeight: "500",
                    color: COLORS.mutedBrown,
                    marginLeft: SPACING.xl,
                    marginBottom: SPACING.sm,
                  },
                ]}
              >
                {t("messagesScreen.noOwnersFound")}
              </Text>
            ) : (
              owners.map((owner) => (
                <PressableScale
                  key={`owner-${owner.id}`}
                  testID="owner-result"
                  onPress={() => startChatWithOwner(owner)}
                  accessibilityRole="button"
                  style={{ marginHorizontal: SPACING.lg, marginTop: SPACING.sm }}
                >
                  <Card
                    level="sm"
                    radius={RADIUS.control}
                    style={{
                      padding: SPACING.md,
                      flexDirection: "row",
                      gap: SPACING.md,
                      alignItems: "center",
                    }}
                  >
                    {owner.avatar_url ? (
                      <Image
                        source={{ uri: owner.avatar_url }}
                        style={{ width: 40, height: 40, borderRadius: 20 }}
                      />
                    ) : (
                      <View
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: 20,
                          backgroundColor: COLORS.sand,
                          justifyContent: "center",
                          alignItems: "center",
                        }}
                      >
                        <User size={20} color={COLORS.coral} />
                      </View>
                    )}
                    <Text
                      style={[
                        TYPE.body,
                        { flexShrink: 1, fontWeight: "700", color: COLORS.warmBrown },
                      ]}
                    >
                      {owner.full_name || t("messagesScreen.petParent")}
                    </Text>
                  </Card>
                </PressableScale>
              ))
            )}
          </View>
        )}

        {isLoading ? (
          <View style={{ alignItems: "center", paddingVertical: 60 }}>
            <ActivityIndicator color={COLORS.coral} />
          </View>
        ) : loadFailed ? (
          <ErrorState
            testID="messages-error"
            style={{ paddingVertical: 60 }}
            onRetry={() => {
              if (dmError) refetchDM?.();
              if (bizError) refetchBiz?.();
            }}
          />
        ) : filtered.length === 0 ? (
          <View style={{ alignItems: "center", paddingVertical: 80 }}>
            <Text style={{ fontSize: 48 }}>💬</Text>
            <Text
              style={[
                TYPE.headline,
                { fontWeight: "700", color: COLORS.warmBrown, marginTop: SPACING.lg },
              ]}
            >
              {t("messagesScreen.emptyTitle")}
            </Text>
            <Text
              style={[
                TYPE.callout,
                {
                  color: COLORS.mutedBrown,
                  marginTop: SPACING.sm,
                  textAlign: "center",
                  paddingHorizontal: SPACING.huge,
                },
              ]}
            >
              {t("messagesScreen.emptyBody")}
            </Text>
          </View>
        ) : (
          filtered.map((it) => {
            const unread = it.unread > 0;
            const preview = it.body
              ? it.body
              : it.imagePreview
                ? t("messagesScreen.previewPhoto")
                : t("messagesScreen.previewSayHi");
            return (
              <PressableScale
                key={it.key}
                testID={it.kind === "people" ? "dm-thread" : "biz-thread"}
                onPress={() => it.open(router)}
                accessibilityRole="button"
                style={{ marginHorizontal: SPACING.lg, marginTop: SPACING.md }}
              >
                <Card
                  level="sm"
                  radius={RADIUS.card}
                  borderColor={unread ? COLORS.coral : MATERIALS.hairline}
                  style={{
                    padding: SPACING.lg,
                    flexDirection: "row",
                    gap: SPACING.md,
                    alignItems: "center",
                  }}
                >
                  {it.avatar ? (
                    <Image
                      source={{ uri: it.avatar }}
                      style={{
                        width: 56,
                        height: 56,
                        borderRadius: 28,
                        borderWidth: 2,
                        borderColor: COLORS.coral,
                      }}
                      transition={100}
                    />
                  ) : (
                    <View
                      style={{
                        width: 56,
                        height: 56,
                        borderRadius: 28,
                        backgroundColor: COLORS.sand,
                        justifyContent: "center",
                        alignItems: "center",
                      }}
                    >
                      {it.kind === "businesses" ? (
                        <Store size={24} color={COLORS.coral} />
                      ) : (
                        <User size={24} color={COLORS.coral} />
                      )}
                    </View>
                  )}

                  <View style={{ flex: 1 }}>
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        marginBottom: SPACING.xs,
                      }}
                    >
                      <Text
                        style={[
                          TYPE.headline,
                          {
                            fontWeight: "800",
                            color: COLORS.warmBrown,
                            flex: 1,
                            marginRight: SPACING.sm,
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {it.name}
                      </Text>
                      <Text
                        style={[
                          TYPE.caption,
                          {
                            letterSpacing: 0,
                            color: COLORS.mutedBrown,
                            fontWeight: unread ? "700" : "400",
                          },
                        ]}
                      >
                        {formatMessageTime(it.at, t)}
                      </Text>
                    </View>
                    <Text
                      style={[
                        TYPE.callout,
                        {
                          color: unread ? COLORS.warmBrown : COLORS.mutedBrown,
                          fontWeight: unread ? "700" : "400",
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {preview}
                    </Text>
                  </View>

                  {unread && (
                    <View
                      style={{
                        minWidth: 20,
                        height: 20,
                        borderRadius: 10,
                        paddingHorizontal: SPACING.xs,
                        backgroundColor: COLORS.coral,
                        justifyContent: "center",
                        alignItems: "center",
                      }}
                    >
                      <Text
                        style={[
                          TYPE.caption,
                          { letterSpacing: 0, color: "#FFF", fontWeight: "800" },
                        ]}
                      >
                        {it.unread}
                      </Text>
                    </View>
                  )}
                </Card>
              </PressableScale>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
