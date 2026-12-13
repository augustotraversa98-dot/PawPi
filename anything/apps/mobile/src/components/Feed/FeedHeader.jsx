import React from "react";
import { View, Text } from "react-native";
import { Bell, Search, MessageCircle } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGuardedRouter } from "@/hooks/useGuardedRouter";
import { useTranslation } from "react-i18next";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS, BLUR } from "@/constants/theme";
import { GlassSurface, PressableScale, PawMark } from "@/components/ui";
import useSocialPetStore from "@/store/socialPetStore";
import { PetSwitcher } from "@/components/Pets/PetSwitcher";
import { useAllCareAccessGrants } from "@/hooks/useCareAccessGrants";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { StreakChip } from "@/components/Health/StreakChip";
import { useUnreadNotificationCount } from "@/hooks/useNotifications";
import { bellBadgeCount, bellBadgeLabel } from "@/utils/bellBadge";

// A small glassy icon button used for the header actions (search/messages/bell).
// Icon-only, so each one needs a spoken name (they were announced as just "button").
function HeaderIconButton({ onPress, accessibilityLabel, testID, children }) {
  return (
    <PressableScale
      onPress={onPress}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={4}
      style={{
        padding: 9,
        backgroundColor: MATERIALS.glassTintLight,
        borderRadius: RADIUS.control,
        borderWidth: 1,
        borderColor: MATERIALS.hairline,
        position: "relative",
      }}
    >
      {children}
    </PressableScale>
  );
}

export function FeedHeader() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useGuardedRouter();
  const unreadReminderCount = useSocialPetStore(
    (state) => state.unreadNotificationCount,
  );
  // Pending care-access requests also live in the bell (see notifications.jsx),
  // so they count toward the badge — an access request should never go unseen.
  const { data: currentPet } = useCurrentPet();
  const { data: careGrants } = useAllCareAccessGrants();
  const pendingAccessCount = (careGrants || []).filter(
    (g) => g.status === "pending",
  ).length;
  // Real server notifications (bookings, adoption decisions, lost-pet alerts...) count too (notifications v2).
  const { data: dbUnreadCount } = useUnreadNotificationCount();
  const unreadNotificationCount = bellBadgeCount({
    reminders: unreadReminderCount,
    pendingAccess: pendingAccessCount,
    dbUnread: dbUnreadCount,
  });

  return (
    <GlassSurface
      intensity={BLUR.thick}
      style={{
        borderBottomWidth: 1,
        borderColor: MATERIALS.glassBorder,
      }}
      contentStyle={{
        paddingTop: insets.top,
        paddingHorizontal: SPACING.xl,
        paddingBottom: SPACING.md,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        {/* Left side may shrink: at larger font sizes on a 360pt phone it pushed the bell off-screen. */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm, flexShrink: 1, marginRight: SPACING.sm }}>
          {/* The wordmark is never truncated (brand kit): with Android "Large font" or "Display size: large" on a narrow
              phone it read "Paw…" or "P…" (Android QA, 2026-12-12). It keeps its size up to 1.2x and, when the row is too
              narrow, shrinks to fit instead of being cut. The streak chip beside it gives way first. */}
          <Text
            testID="feed-header-wordmark"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
            maxFontSizeMultiplier={1.2}
            ellipsizeMode="clip"
            style={[TYPE.largeTitle, { color: COLORS.coral, flexShrink: 1, minWidth: 64 }]}
          >
            PawPi
          </Text>
          <PawMark size={24} color={COLORS.coral} />
          {/* Ring-close streak (E2) — renders nothing at 0 */}
          <StreakChip petId={currentPet?.id} />
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
          <HeaderIconButton testID="feed-header-search" accessibilityLabel={t("search.title")} onPress={() => router.push("/search")}>
            <Search size={20} color={COLORS.terracotta} />
          </HeaderIconButton>

          <HeaderIconButton testID="feed-header-messages" accessibilityLabel={t("messages.title")} onPress={() => router.push("/messages")}>
            <MessageCircle size={20} color={COLORS.terracotta} />
          </HeaderIconButton>

          <HeaderIconButton
            testID="feed-header-notifications"
            accessibilityLabel={
              unreadNotificationCount > 0
                ? `${t("notifications.title")}, ${bellBadgeLabel(unreadNotificationCount)}`
                : t("notifications.title")
            }
            onPress={() => router.push("/notifications")}
          >
            <Bell size={20} color={COLORS.terracotta} />
            {unreadNotificationCount > 0 && (
              <View
                style={{
                  position: "absolute",
                  top: 4,
                  right: 4,
                  backgroundColor: COLORS.coral,
                  borderRadius: 10,
                  minWidth: 18,
                  height: 18,
                  justifyContent: "center",
                  alignItems: "center",
                  borderWidth: 2,
                  borderColor: COLORS.card,
                }}
              >
                <Text style={{ color: "#FFF", fontSize: 10, fontWeight: "800" }}>
                  {bellBadgeLabel(unreadNotificationCount)}
                </Text>
              </View>
            )}
          </HeaderIconButton>
        </View>
      </View>

      <View style={{ marginTop: SPACING.md }}>
        <PetSwitcher variant="pill" />
      </View>
    </GlassSurface>
  );
}
