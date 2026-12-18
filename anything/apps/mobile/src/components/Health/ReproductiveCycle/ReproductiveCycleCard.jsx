// ReproductiveCycleCard — Health → Hoy. Shown only for an eligible pet (useCycleEligibility) with at
// least one logged cycle; otherwise nothing renders (no fake/mock data, no empty-state nagging — the
// Registrar tile is the way in). A 4-phase ring for a dog, 2-phase for a cat (phasesForSpecies),
// deliberately NOT the 3-equal-arc Care Ring shape, so the two rings are never confused.
import React from "react";
import { View, Text } from "react-native";
import Svg, { Path, Circle } from "react-native-svg";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/Card";
import { COLORS, TYPE, SPACING, RADIUS } from "@/constants/theme";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { useCycleEligibility, useReproductiveCycles } from "@/hooks/useReproductiveCycle";
import { phasesForSpecies, currentPhase } from "@/utils/reproductiveCycle";

const PHASE_COLORS = {
  proestro: COLORS.coral,
  estro: COLORS.terracotta,
  diestro: COLORS.peach,
  anestro: "#EFE2D3",
  in_heat: COLORS.coral,
  between_heats: "#EFE2D3",
};

function polar(cx, cy, r, angleDeg) {
  const a = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}
function arcPath(cx, cy, r, startDeg, endDeg) {
  const start = polar(cx, cy, r, startDeg);
  const end = polar(cx, cy, r, endDeg);
  const large = endDeg - startDeg <= 180 ? "0" : "1";
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${large} 1 ${end.x} ${end.y}`;
}

function PhaseRing({ species, size = 70, strokeWidth = 9 }) {
  const phases = phasesForSpecies(species);
  const totalDays = phases.reduce((sum, p) => sum + p.days, 0);
  const cx = size / 2;
  const cy = size / 2;
  const r = (size - strokeWidth) / 2;
  let startDeg = 0;
  return (
    <Svg width={size} height={size}>
      {phases.map((phase) => {
        const sweep = (phase.days / totalDays) * 360;
        const d = arcPath(cx, cy, r, startDeg, startDeg + sweep);
        startDeg += sweep;
        return (
          <Path
            key={phase.key}
            d={d}
            stroke={PHASE_COLORS[phase.key] || COLORS.sand}
            strokeWidth={strokeWidth}
            fill="none"
            strokeLinecap="round"
          />
        );
      })}
      <Circle cx={cx} cy={cy} r={r - strokeWidth} fill="transparent" />
    </Svg>
  );
}

export function ReproductiveCycleCard() {
  const { t } = useTranslation();
  const { data: currentPet } = useCurrentPet();
  const eligible = useCycleEligibility();
  const { data: cycles } = useReproductiveCycles(eligible ? currentPet?.id : null);

  if (!eligible) return null;
  const latest = cycles?.[0];
  if (!latest) return null;
  const phase = currentPhase(latest, currentPet?.species);
  if (!phase) return null;

  return (
    <Card
      testID="reproductive-cycle-card"
      padded
      style={{ borderRadius: RADIUS.card }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: SPACING.sm }}>
        <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
          {t("health.reproductiveCycle.cardTitle")}
        </Text>
        <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>
          {t("health.reproductiveCycle.dayOfCycle", { day: phase.dayOfCycle })}
        </Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md }}>
        <PhaseRing species={currentPet?.species} activeKey={phase.key} />
        <View style={{ flex: 1 }}>
          <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginBottom: 2 }]}>
            {t(`health.reproductiveCycle.phase.${phase.key}`)} · {t("health.reproductiveCycle.dayOfPhase", { day: phase.dayOfPhase })}
          </Text>
          <Text style={[TYPE.footnote, { color: COLORS.warmBrown, fontWeight: "700", lineHeight: 17 }]}>
            {t(`health.reproductiveCycle.advice.${phase.key}`)}
          </Text>
        </View>
      </View>
    </Card>
  );
}

export default ReproductiveCycleCard;
