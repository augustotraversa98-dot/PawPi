import React from "react";
import {
  View,
  Text,
  ActivityIndicator,
} from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft, MessageSquare } from "lucide-react-native";
import { useRouter } from "expo-router";
import { COLORS } from "@/constants/colors";
import { TYPE, RADIUS, SPACING, MATERIALS, BLUR } from "@/constants/theme";
import { Card, PressableScale, GlassSurface, ErrorState } from "@/components/ui";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import { useMyThreads } from "@/hooks/useProviders";
import { useTranslation } from "react-i18next";
import { formatLocalDate } from "@/utils/localeDateTime";
import { localCalendarDaysAgo } from "@/utils/relativeTime";

// Owner-side Messages screen (Phase 2 ticket 2.5): the list of owner ↔ provider
// conversations. Real data only (the participant-scoped /api/threads), empty state
// when there are none. Tapping a thread opens the conversation (provider-chat).
//
// This is DISTINCT from the existing social-pet "messages"/"chat" screens (pet-friend
// chat) — owner↔provider messaging is its own surface.
// `t` keeps "now" / "Yesterday" in the app language (they were hardcoded English).
function formatTime(ts, t) {
  if (!ts) return "";
  const then = new Date(ts);
  const now = new Date();
  const diffMs = now - then;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = localCalendarDaysAgo(then, now); // calendar days past the first 24 h
  if (diffMins < 1) return t("notifications.justNow");
  // Units come from the catalog ("5m" / "hace 5 min"), not hardcoded English letters (R2-J-14).
  if (diffMins < 60) return t("feed.minutesShort", { count: diffMins });
  if (diffHours < 24) return t("feed.hoursShort", { count: diffHours });
  if (diffDays === 1) return t("notifications.yesterday");
  if (diffDays < 7) return t("feed.daysShort", { count: diffDays });
  return formatLocalDate(then, { day: "numeric", month: "numeric", year: "numeric" });
}

export default function ProviderMessagesScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { data: threads, isLoading, isError, refetch } = useMyThreads();
  const list = threads ?? [];

  const openThread = (thread) => {
    router.push({
      pathname: "/provider-chat",
      params: {
        threadId: String(thread.id),
        providerName: thread.provider_name || t("servicesUi.shared.provider"),
        providerSlug: thread.provider_slug || "",
        ownerUserId: String(thread.owner_user_id),
      },
    });
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <GlassSurface
        intensity={BLUR.thick}
        style={{ borderBottomWidth: 1, borderColor: MATERIALS.glassBorder }}
        contentStyle={{
          paddingTop: insets.top,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md,
          flexDirection: "row",
          alignItems: "center",
        }}
      >
        <PressableScale
          onPress={() => router.back()}
          accessibilityLabel={t("common.back")}
          accessibilityRole="button"
          style={{ marginRight: SPACING.md }}
        >
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </PressableScale>
        <Text style={[TYPE.title2, { color: COLORS.warmBrown }]}>
          {t("servicesUi.providerMessages.messages")}
        </Text>
      </GlassSurface>

      {isLoading ? (
        <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
          <ActivityIndicator color={COLORS.coral} />
        </View>
      ) : isError && list.length === 0 ? (
        // A failed load is an error + Try again, not "No conversations yet" (that empty state is
        // not scrollable, so it could not even be pulled to refresh).
        <View style={{ flex: 1, justifyContent: "center" }}>
          <ErrorState testID="provider-messages-error" onRetry={() => refetch()} />
        </View>
      ) : list.length === 0 ? (
        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            padding: 40,
          }}
        >
          <MessageSquare size={40} color={COLORS.mutedBrown} />
          <Text
            style={[
              TYPE.headline,
              { fontWeight: "800", color: COLORS.warmBrown, marginTop: SPACING.md },
            ]}
          >
            {t("servicesUi.providerMessages.noConversationsYet")}
          </Text>
          <Text
            style={[
              TYPE.subhead,
              {
                fontWeight: "500",
                color: COLORS.mutedBrown,
                marginTop: SPACING.sm,
                textAlign: "center",
              },
            ]}
          >
            {t("servicesUi.providerMessages.messageAVetOrService")}
          </Text>
        </View>
      ) : (
        <RefreshableScrollView
          refetch={refetch}
          contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 20 }}
        >
          {list.map((thread) => (
            <PressableScale
              key={thread.id}
              onPress={() => openThread(thread)}
              accessibilityRole="button"
              style={{ marginBottom: SPACING.md }}
            >
              <Card
                level="sm"
                radius={RADIUS.card}
                borderColor={thread.unread_count > 0 ? COLORS.coral : MATERIALS.hairline}
                style={{
                  padding: SPACING.md,
                  flexDirection: "row",
                  gap: SPACING.md,
                }}
              >
              {thread.provider_logo_url ? (
                <Image
                  source={{ uri: thread.provider_logo_url }}
                  style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: COLORS.sand }}
                />
              ) : (
                <View
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 14,
                    backgroundColor: COLORS.sand,
                    justifyContent: "center",
                    alignItems: "center",
                  }}
                >
                  <MessageSquare size={22} color={COLORS.coral} />
                </View>
              )}
              <View style={{ flex: 1, justifyContent: "center" }}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <Text
                    style={[
                      TYPE.body,
                      { fontWeight: "800", color: COLORS.warmBrown, flex: 1 },
                    ]}
                    numberOfLines={1}
                  >
                    {thread.provider_name || t("servicesUi.shared.provider")}
                  </Text>
                  <Text
                    style={[
                      TYPE.caption,
                      { letterSpacing: 0, fontWeight: "500", color: COLORS.mutedBrown },
                    ]}
                  >
                    {formatTime(thread.last_message_at, t)}
                  </Text>
                </View>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginTop: SPACING.xs,
                  }}
                >
                  <Text
                    style={[
                      TYPE.subhead,
                      {
                        color: thread.unread_count > 0 ? COLORS.warmBrown : COLORS.mutedBrown,
                        fontWeight: thread.unread_count > 0 ? "700" : "400",
                        flex: 1,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {thread.last_message_body ||
                      (thread.last_message_attachment_url
                        ? t("servicesUi.providerMessages.photo")
                        : t("servicesUi.providerMessages.noMessagesYet"))}
                  </Text>
                  {thread.unread_count > 0 && (
                    <View
                      style={{
                        backgroundColor: COLORS.coral,
                        borderRadius: 10,
                        minWidth: 20,
                        paddingHorizontal: SPACING.xs,
                        paddingVertical: 2,
                        alignItems: "center",
                      }}
                    >
                      <Text
                        style={[
                          TYPE.caption,
                          { letterSpacing: 0, color: "#FFF", fontWeight: "800" },
                        ]}
                      >
                        {thread.unread_count}
                      </Text>
                    </View>
                  )}
                </View>
              </View>
              </Card>
            </PressableScale>
          ))}
        </RefreshableScrollView>
      )}
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
