import { Tabs } from "expo-router";
import { StyleSheet, Text } from "react-native";
import { Home, CalendarClock, MessageSquare, Store } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GlassSurface } from "@/components/ui";
import { COLORS, RADIUS, MATERIALS, ELEVATION, BLUR } from "@/constants/theme";
import "@/i18n"; // ensure i18n is initialized wherever the business tabs render

const BUSINESS_TAB_LABEL_STYLE = { fontSize: 11, fontWeight: "600", letterSpacing: 0.2 };

// Business mode v2 tab shell — the daily hub for a provider/business account: Today · Bookings ·
// Messages · Profile. Shown only in business mode (the post-login gate routes a staff-only account
// here; a both-owner-AND-staff account reaches it from the More menu). Every tab reflects the
// currently-active provider (activeProviderStore); the provider switcher lives in the Today header.
// Deep management (services/products/hours/adoption) stays on the PawPi web dashboard.
//
// Mirrors the pet-app (tabs)/_layout floating glass pill so the two shells read alike.
export default function BusinessLayout() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          marginHorizontal: 16,
          marginBottom: Math.max(insets.bottom, 12),
          height: 62,
          borderRadius: RADIUS.bar,
          backgroundColor: "transparent",
          borderTopWidth: 0,
          borderWidth: 0,
          paddingBottom: 0,
          paddingTop: 8,
          ...ELEVATION.lg,
        },
        tabBarBackground: () => (
          <GlassSurface
            intensity={BLUR.thick}
            style={[
              StyleSheet.absoluteFill,
              {
                borderRadius: RADIUS.bar,
                borderWidth: 1,
                borderColor: MATERIALS.glassBorder,
              },
            ]}
          />
        ),
        tabBarActiveTintColor: COLORS.coral,
        // Muted brand brown (the old off-palette #B5947F was ~2.8:1 on cream; this is ~5:1), as the pet-owner bar.
        tabBarInactiveTintColor: COLORS.mutedBrown,
        tabBarItemStyle: { paddingVertical: 4 },
        tabBarLabelStyle: BUSINESS_TAB_LABEL_STYLE,
        // Fixed 62pt bar: cap the label's font scale and keep it on one line, as the pet-owner bar does
        // (at large system font sizes the label was cut off at the bottom of the pill).
        tabBarLabel: ({ color, children, position }) => (
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.3}
            style={[
              BUSINESS_TAB_LABEL_STYLE,
              { color, textAlign: "center" },
              position === "beside-icon" ? { marginStart: 5 } : null,
            ]}
          >
            {children}
          </Text>
        ),
        tabBarHideOnKeyboard: true,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t("business.tabs.today"),
          tabBarIcon: ({ color }) => <Home color={color} size={23} />,
        }}
      />
      <Tabs.Screen
        name="bookings"
        options={{
          title: t("business.tabs.bookings"),
          tabBarIcon: ({ color }) => <CalendarClock color={color} size={23} />,
        }}
      />
      <Tabs.Screen
        name="messages"
        options={{
          title: t("business.tabs.messages"),
          tabBarIcon: ({ color }) => <MessageSquare color={color} size={23} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t("business.tabs.profile"),
          tabBarIcon: ({ color }) => <Store color={color} size={23} />,
        }}
      />
      {/* Settings (BX3): reachable from the Profile tab, but NOT a visible tab itself.
          Keeping it inside the business group means its back arrow returns to the business
          Profile rather than dropping into the pet-owner feed. */}
      <Tabs.Screen name="settings" options={{ href: null }} />
      {/* Owners' invitations to see a record: reached from Today and from its notification. */}
      <Tabs.Screen name="share-offers" options={{ href: null }} />
      {/* Vet Voice: record a consultation (reached from Today) and edit its summary. */}
      <Tabs.Screen name="visit" options={{ href: null }} />
      <Tabs.Screen name="visit-summary" options={{ href: null }} />
    </Tabs>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
