import React, { useState, useEffect } from "react";
import { View, Text, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { Utensils } from "lucide-react-native";
import { HEALTH_SECTIONS, HEALTH_SECTION_IDS } from "@/constants/healthSections";

// Import the 4 section components (removed HealthReminders)
import HealthToday from "../../components/Health/HealthToday";
import HealthTrack from "../../components/Health/HealthTrack";
import HealthInsights from "../../components/Health/HealthInsights";
import HealthVetRecord from "../../components/Health/HealthVetRecord";
import { PetSwitcher } from "@/components/Pets/PetSwitcher";
import { RoleLockedCard } from "@/components/Pets/RoleLockedCard";
import SmartEntryButton from "@/components/SmartEntry/SmartEntryButton";
import { usePetPermissions } from "@/hooks/usePetPermissions";
import { FirstFocusGate } from "@/components/FirstFocusGate";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  BLUR,
} from "@/constants/theme";
import { GlassSurface, PressableScale } from "@/components/ui";
import { useTranslation } from "react-i18next";
import { trackFunnel } from "@/telemetry/track";

// Section strip (+ the Insights gate) lives in @/constants/healthSections.
const SECTIONS = HEALTH_SECTIONS;
const SECTION_IDS = HEALTH_SECTION_IDS;

// Nutrition entry point is hidden for now: the /nutrition screen isn't wired
// into the rest of the app yet (the saved plan is surfaced nowhere else and the
// food-recall alerts have no live data feed), so it only confuses owners. The
// screen, route, hooks, and data are all kept intact — flip this to `true` to
// re-enable the header button once the feature is connected.
const SHOW_NUTRITION = false;

function HealthScreenContent() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // Allow deep links (e.g. the Vet-Summary readiness card) to open a specific
  // section: `/(tabs)/health?section=vet-record`. Unknown/absent → "today".
  const params = useLocalSearchParams();
  const paramSection =
    typeof params?.section === "string" && SECTION_IDS.has(params.section)
      ? params.section
      : null;
  const [activeSection, setActiveSection] = useState(paramSection || "today");
  // A caregiver on a shared dog logs and completes things but has no vet record / vaccines / appointments (the server keeps them closed).
  const { can, pet: activePet } = usePetPermissions();

  // Anonymous funnel: health_logging / health_tab (Health opened) and track_open (the Track section shown).
  useEffect(() => {
    trackFunnel("health_logging", "health_tab");
  }, []);
  useEffect(() => {
    if (activeSection === "track") trackFunnel("health_logging", "track_open");
  }, [activeSection]);

  // Sync when the deep-link param changes while the screen is already mounted
  // (navigating to the Health tab from elsewhere doesn't remount it).
  useEffect(() => {
    if (paramSection) setActiveSection(paramSection);
  }, [paramSection]);

  const renderContent = () => {
    switch (activeSection) {
      case "today":
        return <HealthToday />;
      case "track":
        return <HealthTrack />;
      case "insights":
        return <HealthInsights />;
      case "vet-record":
        // While the pets list is still loading `can` is false for everything; do not flash the lock before we know the role.
        return activePet && !can("viewVetRecord") ? (
          <RoleLockedCard petName={activePet.name} testID="vet-record-locked" />
        ) : (
          <HealthVetRecord />
        );
      default:
        return <HealthToday />;
    }
  };

  // Today and Vet Record own their scroll container (each wires its own
  // pull-to-refresh), so they render directly. Track and Insights have no
  // scroller of their own and rely on the shared wrapper below.
  const selfScrolling =
    activeSection === "today" || activeSection === "vet-record";

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      {/* Header */}
      <GlassSurface
        intensity={BLUR.thick}
        style={{ borderBottomWidth: 1, borderColor: MATERIALS.glassBorder }}
        contentStyle={{
          paddingTop: insets.top,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACING.sm,
            marginBottom: SPACING.sm,
          }}
        >
          <Text style={[TYPE.largeTitle, { color: COLORS.coral }]}>
            {t("health.hubTitle")}
          </Text>
          <Text style={{ fontSize: 22 }}>🩺</Text>
          <View style={{ flex: 1 }} />
          {SHOW_NUTRITION && (
            <PressableScale
              testID="nutrition-button"
              onPress={() => router.push("/nutrition")}
              accessibilityRole="button"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                backgroundColor: MATERIALS.glassTintLight,
                borderRadius: RADIUS.chip,
                paddingHorizontal: SPACING.md,
                paddingVertical: 7,
                borderWidth: 1,
                borderColor: MATERIALS.hairline,
              }}
            >
              <Utensils size={15} color={COLORS.coral} />
              <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "800" }]}>
                {t("health.nutritionButton")}
              </Text>
            </PressableScale>
          )}
        </View>

        {/* Compact header (Tats, 2026-12-12: the top took too much room). The pet switcher and Quick add share one
            row (Quick add still renders nothing unless the server turns it on), and the disclaimer is one small muted
            line with no box. It stays on screen: App Store review needs it. */}
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACING.sm }}>
          <PetSwitcher variant="pill" />
          <SmartEntryButton pet={activePet} />
        </View>

        <Text
          testID="health-header-disclaimer"
          style={[TYPE.caption, { color: COLORS.mutedBrown, lineHeight: 16, letterSpacing: 0, marginTop: SPACING.sm }]}
        >
          {t("health.headerDisclaimer")}
        </Text>
      </GlassSurface>

      {/* Top Segmented Navigation */}
      <GlassSurface
        intensity={BLUR.regular}
        style={{ borderBottomWidth: 1, borderColor: MATERIALS.glassBorder }}
        contentStyle={{
          paddingHorizontal: SPACING.sm,
          paddingVertical: SPACING.sm,
        }}
      >
        {/* Four equal segments that always fit (was a horizontal scroll with the indicator hidden:
            "Vet Record" / "Historia clínica" sat off-screen on every phone and nothing hinted at it). */}
        <View style={{ flexDirection: "row", gap: SPACING.xs }}>
          {SECTIONS.map((section) => {
            const isActive = activeSection === section.id;
            const Icon = section.icon;
            return (
              <PressableScale
                key={section.id}
                onPress={() => setActiveSection(section.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: isActive }}
                // Shorter pills with the icon beside the label (Tats, 2026-12-12). The slop keeps a 44pt touch target.
                hitSlop={{ top: 2, bottom: 2 }}
                style={{
                  flex: 1,
                  minHeight: 40,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 5,
                  paddingHorizontal: SPACING.xs,
                  paddingVertical: SPACING.xs,
                  borderRadius: RADIUS.control,
                  backgroundColor: isActive ? COLORS.coral : MATERIALS.glassTintLight,
                  borderWidth: 1,
                  borderColor: isActive ? COLORS.coral : MATERIALS.hairline,
                }}
              >
                <Icon size={16} color={isActive ? "#FFF" : COLORS.terracotta} />
                <Text
                  // One line beside the icon; a long label ("Historia clínica") shrinks to fit rather than wrapping.
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  maxFontSizeMultiplier={1.3}
                  style={[
                    TYPE.footnote,
                    {
                      flexShrink: 1,
                      textAlign: "center",
                      fontWeight: isActive ? "800" : "600",
                      color: isActive ? "#FFF" : COLORS.warmBrown,
                    },
                  ]}
                >
                  {t(section.labelKey)}
                </Text>
              </PressableScale>
            );
          })}
        </View>
      </GlassSurface>

      {/* Content Area */}
      {selfScrolling ? (
        <View style={{ flex: 1 }}>{renderContent()}</View>
      ) : (
        <ScrollView
          style={{ flex: 1 }}
          // Liquid Glass: scroll behind the translucent iOS 26 tab bar; the native
          // tab controller insets the last row so it clears the bar (replaces the
          // old hard-coded paddingBottom). iOS-only; ignored on Android.
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ paddingBottom: SPACING.xxl }}
          showsVerticalScrollIndicator={false}
        >
          {renderContent()}
        </ScrollView>
      )}
    </View>
  );
}

// Mounted (and so fetching) only once the tab has been opened for the first time — see
// hooks/useHasBeenFocused. Keeps this tab's reads out of the app-launch burst.
export default function HealthScreen() {
  return (
    <FirstFocusGate backgroundColor={COLORS.cream}>
      <HealthScreenContent />
    </FirstFocusGate>
  );
}
