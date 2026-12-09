// CareRing — the daily "Rex's Day" ring (unit E1, docs/pet-owner-engagement.md).
//
// Three equal arcs (Walk · Moment · Care). A filled arc = that segment is done today; an empty arc is
// a gentle invitation, never a scold. When all three close, a one-time celebratory pop + success
// haptic fire. On a rest/paused day the moon shows and the open arcs soften to a calm sage track, but the
// arcs and the n/3 count still tell the truth about what was logged (the streak is safe either way). Pure RN Animated (no reanimated worklets) + guarded expo-haptics keeps it test-safe.

import React, { useEffect, useRef, useState } from "react";
import { Animated, View, Text, StyleSheet } from "react-native";
import Svg, { Path, Circle } from "react-native-svg";
import { COLORS } from "@/constants/colors";
import { useReducedMotion } from "@/hooks/useAccessibilityPrefs";
import {
  RING_SEGMENTS,
  RING_GAP_DEG,
  SEGMENT_SWEEP_DEG,
  normalizeRing,
  ringClosed,
  isRestOrPaused,
  completedCount,
  ringArcTones,
} from "@/utils/careRing";

const SEGMENT_COLOR = { walk: COLORS.coral, moment: COLORS.apricot, care: COLORS.sageDark };
const TRACK_COLOR = "#EFE2D3"; // faint sand track for an unfinished arc
// An OPEN arc on a rest/paused day: a calm sage-tinted track. Deliberately paler than every filled colour so
// a resting ring never looks finished — a rest day does not repaint what was (or was not) really logged.
const REST_TRACK_COLOR = "#DCE8D8";

function polar(cx, cy, r, angleDeg) {
  const a = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}
function arcPath(cx, cy, r, startDeg, endDeg) {
  const start = polar(cx, cy, r, endDeg);
  const end = polar(cx, cy, r, startDeg);
  const large = endDeg - startDeg <= 180 ? "0" : "1";
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${large} 0 ${end.x} ${end.y}`;
}

// `accessibilityLabel` (e.g. "Rex's care ring, 2 of 3 done") makes the ring one labelled image for screen
// readers; without it the ring is hidden from them (the caller shows the same progress as text).
export function CareRing({ state, size = 120, strokeWidth = 12, onPressSegment, showCenter = true, accessibilityLabel }) {
  const s = normalizeRing(state);
  const closed = ringClosed(s);
  const resting = isRestOrPaused(s);
  const done = completedCount(s);

  const scale = useRef(new Animated.Value(1)).current;
  const prevClosed = useRef(closed);
  const [celebrating, setCelebrating] = useState(false);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    // Fire ONCE on the false -> true transition (closing the ring today).
    if (closed && !prevClosed.current && !resting) {
      setCelebrating(true);
      try {
        // Lazy require so a missing native module can never crash the render.
        const Haptics = require("expo-haptics");
        Haptics.notificationAsync?.(Haptics.NotificationFeedbackType?.Success);
      } catch {}
      // Reduce Motion: keep the haptic + 🎉, skip the bounce.
      if (reduceMotion) {
        setCelebrating(false);
        prevClosed.current = closed;
        return;
      }
      Animated.sequence([
        Animated.spring(scale, { toValue: 1.08, useNativeDriver: true, friction: 4 }),
        Animated.spring(scale, { toValue: 1, useNativeDriver: true, friction: 5 }),
      ]).start(() => setCelebrating(false));
    }
    prevClosed.current = closed;
  }, [closed, resting, scale, reduceMotion]);

  const cx = size / 2;
  const cy = size / 2;
  const r = (size - strokeWidth) / 2;

  const arcTones = ringArcTones(s);
  const segments = RING_SEGMENTS.map((seg, i) => {
    const start = i * (SEGMENT_SWEEP_DEG + RING_GAP_DEG) + RING_GAP_DEG / 2;
    const end = start + SEGMENT_SWEEP_DEG;
    const { tone } = arcTones[i];
    const color = tone === "filled" ? SEGMENT_COLOR[seg] : tone === "rest" ? REST_TRACK_COLOR : TRACK_COLOR;
    return { seg, d: arcPath(cx, cy, r, start, end), color };
  });

  return (
    <Animated.View
      testID="care-ring"
      accessible={!!accessibilityLabel}
      accessibilityRole={accessibilityLabel ? "image" : undefined}
      accessibilityLabel={accessibilityLabel}
      importantForAccessibility={accessibilityLabel ? "yes" : "no-hide-descendants"}
      accessibilityElementsHidden={!accessibilityLabel}
      style={[styles.wrap, { width: size, height: size, transform: [{ scale }] }]}
    >
      <Svg width={size} height={size}>
        {segments.map(({ seg, d, color }) => (
          <Path
            key={seg}
            d={d}
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            fill="none"
            onPress={onPressSegment ? () => onPressSegment(seg) : undefined}
          />
        ))}
        {/* subtle inner disc keeps the center legible over any backdrop */}
        <Circle cx={cx} cy={cy} r={r - strokeWidth} fill="transparent" />
      </Svg>
      {showCenter ? (
        <View style={styles.center} pointerEvents="none">
          <Text style={styles.centerIcon}>{resting ? "🌙" : closed ? "🎉" : "🐾"}</Text>
          <Text style={styles.centerCount}>{done}/3</Text>
        </View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", justifyContent: "center" },
  center: { position: "absolute", alignItems: "center", justifyContent: "center" },
  centerIcon: { fontSize: 22 },
  centerCount: { marginTop: 2, fontSize: 13, fontWeight: "700", color: COLORS.warmBrown },
});

export default CareRing;
