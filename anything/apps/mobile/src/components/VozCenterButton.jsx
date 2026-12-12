import React from "react";
import { View, Pressable, Platform } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { PawMark } from "@/components/ui/PawMark";
import { COLORS } from "@/constants/colors";
import { iosMajorVersion } from "@/utils/tabBarGlass";

// The centre Voz tab, design A (Tats, 2026-12-12): a coral circle with the cream brand paws, always coral, raised so it
// sits over the top edge of the tab bar. A cream ring separates it from the bar instead of a shadow (brand kit: no shadow
// on the mark). The paws are the verbatim brand SVG via PawMark, at a size whose 1X clear space fits inside the circle
// (circle ≥ 2.08 × mark width), cream on coral (an approved pairing).
export const VOZ_CIRCLE = { outer: 62, ring: 5, mark: 24 };
// How far the raised circle reaches above the top edge of the Android JS bar (dp), rounded up with a little air. A tab
// screen whose last control sits at the bottom centre pads its scroll content by this much on Android, or the circle
// half covers it (Voz "Cancelar", Android QA 2026-12-12, R2-11).
export const VOZ_ANDROID_OVERHANG = 40;

export function VozCircle({ outer = VOZ_CIRCLE.outer, ring = VOZ_CIRCLE.ring, mark = VOZ_CIRCLE.mark, testID }) {
  const inner = outer - ring * 2;
  return (
    <View
      testID={testID}
      style={{
        width: outer,
        height: outer,
        borderRadius: outer / 2,
        backgroundColor: COLORS.cream,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: inner,
          height: inner,
          borderRadius: inner / 2,
          backgroundColor: COLORS.coral,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <PawMark size={mark} color={COLORS.cream} accessibilityLabel="" />
      </View>
    </View>
  );
}

// Where the iOS system tab bar sits, measured from the bottom of the screen (points).
//   iOS 26+: the floating Liquid Glass pill, ~60pt tall, its bottom ~12pt inside the home-indicator inset
//            (measured on an iPhone screenshot, build 1.0.7: bar 762–822pt on an 844pt screen, inset 34).
//   iOS < 26: the classic bar, 49pt tall, flush with the bottom, above the inset.
export function iosTabBarTop(insetBottom, version = Platform.Version) {
  const major = iosMajorVersion(version, "ios");
  if (major === 0 || major >= 26) return Math.max(insetBottom - 12, 8) + 60;
  return insetBottom + 49;
}

// iOS: the system Liquid Glass bar can't host a raised custom button, so its Voz slot is left empty (a transparent
// icon, the "Voz" label stays the system's) and this circle is drawn over it, centred on the bar's top edge.
// box-none: only the circle takes touches; everything around it still reaches the bar and the screen.
export function VozIosOverlay() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const legacy = (() => {
    const major = iosMajorVersion(Platform.Version, "ios");
    return major !== 0 && major < 26;
  })();
  const size = legacy ? { outer: 56, ring: 4, mark: 22 } : VOZ_CIRCLE;
  const top = iosTabBarTop(insets.bottom);
  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", left: 0, right: 0, bottom: top - size.outer / 2, alignItems: "center" }}
    >
      <Pressable
        testID="tab-voice-overlay"
        accessibilityRole="tab"
        accessibilityLabel={t("tabs.voice")}
        hitSlop={4}
        onPress={() => router.navigate("/voice")}
        style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.94 : 1 }] })}
      >
        <VozCircle {...size} />
      </Pressable>
    </View>
  );
}
