// CareRingCard — the full "Rex's Day" ring surface on Health → Today (unit E1).
//
// Shows the ring, a celebrate-the-dog status line (never shame), three tappable segment pills that
// deep-link to the action that closes each one, and rest/vacation controls (a rest-day toggle + a
// pause-until date). A rest/paused day keeps the ring and streak intact — the copy stays gentle.

import React, { useEffect, useState } from "react";
import { Alert, View, Text, Pressable, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { maybeScheduleStreakSave } from "@/utils/engagementNotifications";
import { useDeleteGeneralCheck } from "@/hooks/useHealthReinforcement";
import { Card } from "@/components/ui/Card";
import DateField from "@/components/DateField";
import GeneralCheckModal from "@/components/Health/GeneralCheck/GeneralCheckModal";
import WalkActivityModal from "@/components/Health/WalkActivity/WalkActivityModal";
import { CareRing } from "@/components/Health/CareRing";
import { useCareRing, useSetRestDay, useSetPause, useRepairStreak } from "@/hooks/useCareRing";
import { useGeneralChecks } from "@/hooks/useFetchHealthData";
import { getSuggestedAreas } from "@/data/generalCheckData";
import {
  normalizeRing,
  ringStatusKey,
  segmentDone,
  RING_SEGMENTS,
  streakCount,
  streakIsSafe,
  canRepairStreak,
} from "@/utils/careRing";
import { COLORS } from "@/constants/colors";
import { getLocalPostDateString } from "@/utils/dateUtils";

const SEG_LABEL_KEY = { walk: "segmentWalk", moment: "segmentMoment", care: "segmentCare" };
const SEG_HINT_KEY = { walk: "hintWalk", moment: "hintMoment", care: "hintCare" };

export function CareRingCard({ petId, petName, onPressSegment }) {
  const { t } = useTranslation();
  const name = petName || "";
  const { data } = useCareRing(petId);
  const s = normalizeRing(data);
  const setRest = useSetRestDay(petId);
  const setPause = useSetPause(petId);
  const repairStreak = useRepairStreak(petId);
  const deleteGeneralCheck = useDeleteGeneralCheck(petId); // undo the just-saved check
  // Rotate the quick check's suggested areas by recency, derived from this pet's own
  // general-check history (already scoped to pet_id + owner by the hook). Areas checked
  // today drop to the back so coverage moves day to day.
  const { data: gcData } = useGeneralChecks();
  const suggestedAreas = getSuggestedAreas(gcData?.checks || [], undefined, getLocalPostDateString());
  const [showPause, setShowPause] = useState(false);
  const [checkOpen, setCheckOpen] = useState(false);
  const [walkOpen, setWalkOpen] = useState(false);
  // Holds the id of the general check we just saved, so we can offer Undo even after the
  // ring's Care segment flips to done (which would otherwise hide the block).
  const [justCheckId, setJustCheckId] = useState(null);
  const count = streakCount(data);

  // The "quick check-in" is now a real (light) guided check: pressing the action opens
  // GeneralCheckModal in quick mode. Completing it (Save) records a real general check,
  // which fills the ring's Care segment — no separate "all good" wellness write, so the
  // segment can't be satisfied twice. onSaved hands back the created row for Undo.
  const onCheckSaved = (check) => {
    if (check?.id != null) setJustCheckId(check.id);
  };

  const undoCheck = async () => {
    const id = justCheckId;
    setJustCheckId(null);
    if (id == null) return;
    try {
      await deleteGeneralCheck.mutateAsync(id);
    } catch {
      // If the delete fails the ring stays closed; nothing destructive happened.
    }
  };

  // A segment (a pill, or an arc of the ring) is ALWAYS actionable, whatever the ring's
  // done-count. The Health → Today screen is already "/(tabs)/health", so routing the
  // Walk / Care pills there was a silent no-op — they now open their quick log in place.
  // A completed segment behaves the same way (log another walk / another quick check), so
  // a tap is never swallowed. Moment lives on the feed tab, so it still navigates there.
  // Turning a rest day ON asks first (it was a one-tap link, easy to hit by accident and quiet about it). Turning it
  // off is a plain tap.
  const toggleRestDay = () => {
    if (s.rest_day) {
      setRest.mutate(false);
      return;
    }
    Alert.alert(
      name
        ? t("health.careRing.restConfirmTitle", { name })
        : t("health.careRing.restConfirmTitleGeneric"),
      t("health.careRing.restConfirmBody"),
      [
        { text: t("health.careRing.restConfirmNo"), style: "cancel" },
        { text: t("health.careRing.restConfirmYes"), onPress: () => setRest.mutate(true) },
      ],
    );
  };

  const handleSegment = (seg) => {
    if (seg === "walk") setWalkOpen(true);
    else if (seg === "care") setCheckOpen(true);
    else onPressSegment?.(seg);
  };

  // E5 streak-save: when today's ring is exactly one segment from closing and the streak is at
  // risk, book the single positive evening nudge (guarded by policy + prefs + daily cap inside
  // maybeScheduleStreakSave — it no-ops otherwise). Fire-and-forget; never blocks render.
  useEffect(() => {
    if (!data) return;
    maybeScheduleStreakSave({
      t,
      ring: {
        walkDone: s.walk_done,
        momentDone: s.moment_done,
        careDone: s.care_done,
        ringClosed: s.ring_closed,
        restDay: s.rest_day,
        paused: s.paused,
      },
      streakCount: count,
      petName: name,
      petId,
    }).catch(() => {});
  }, [data, s.walk_done, s.moment_done, s.care_done, s.ring_closed, s.rest_day, s.paused, count, name, petId, t]);

  const statusKey = ringStatusKey(s);
  // Prefer the pause-specific line (with a resume date) when paused; otherwise the status copy.
  const statusText = s.paused
    ? t("health.careRing.paused", { name, date: s.paused_until || "" })
    : t(`health.careRing.${statusKey}`, { name });

  return (
    <Card style={styles.card}>
      <Text style={styles.title}>{name ? t("health.careRing.title", { name }) : t("health.careRing.titleGeneric")}</Text>

      <View style={styles.ringRow}>
        <CareRing
          state={s}
          size={116}
          onPressSegment={handleSegment}
          accessibilityLabel={t(name ? "health.careRing.a11y" : "health.careRing.a11yGeneric", {
            name,
            done: [s.walk_done, s.moment_done, s.care_done].filter(Boolean).length,
          })}
        />
        <View style={styles.side}>
          <Text style={styles.status}>{statusText}</Text>
          <Text style={styles.progress}>{t("health.careRing.progress", { done: [s.walk_done, s.moment_done, s.care_done].filter(Boolean).length })}</Text>
          {streakIsSafe(data) ? (
            <Text style={styles.safe}>{t("health.careRing.streakSafe", { name, count })}</Text>
          ) : null}
        </View>
      </View>

      {canRepairStreak(data) ? (
        <Pressable
          style={styles.repair}
          onPress={() => repairStreak.mutate()}
          accessibilityRole="button"
        >
          <Text style={styles.repairText}>🔥 {t("health.careRing.streakRepairCta")}</Text>
          <Text style={styles.repairHint}>{t("health.careRing.streakRepairHint", { count })}</Text>
        </Pressable>
      ) : null}

      <View style={styles.pills}>
        {RING_SEGMENTS.map((seg) => {
          const done = segmentDone(s, seg);
          return (
            <Pressable
              key={seg}
              onPress={() => handleSegment(seg)}
              accessibilityRole="button"
              accessibilityLabel={t(`health.careRing.${SEG_HINT_KEY[seg]}`)}
              accessibilityState={{ checked: done }}
              style={[styles.pill, done && styles.pillDone]}
            >
              <Text style={[styles.pillText, done && styles.pillTextDone]}>
                {done ? "✓ " : ""}
                {t(`health.careRing.${SEG_LABEL_KEY[seg]}`)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Quick check-in — separated from the segment pills by a divider and styled as a
          distinct outlined action (not a green segment look-alike). Pressing it opens the
          light guided check (GeneralCheckModal, quick mode); completing it fills the Care
          segment. After saving, an Undo affordance deletes the just-created check. */}
      {justCheckId != null ? (
        <>
          <View style={styles.divider} />
          <View style={styles.loggedRow}>
            <Text style={styles.loggedText}>{t("health.careRing.allGoodLogged")}</Text>
            <Pressable
              onPress={undoCheck}
              disabled={deleteGeneralCheck.isPending}
              accessibilityRole="button"
              accessibilityLabel={t("health.careRing.allGoodUndo")}
              hitSlop={8}
            >
              <Text style={styles.undoText}>{t("health.careRing.allGoodUndo")}</Text>
            </Pressable>
          </View>
        </>
      ) : !s.care_done && !s.rest_day && !s.paused ? (
        <>
          <View style={styles.divider} />
          <Pressable
            style={styles.allGood}
            onPress={() => setCheckOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={t("health.careRing.allGoodAction")}
          >
            <Text style={styles.allGoodText}>＋ {t("health.careRing.allGoodAction")}</Text>
            <Text style={styles.allGoodHint}>{t("health.careRing.allGoodActionHint", { name })}</Text>
          </Pressable>
        </>
      ) : null}

      <GeneralCheckModal
        visible={checkOpen}
        mode="quick"
        suggestedAreas={suggestedAreas}
        onClose={() => setCheckOpen(false)}
        onSaved={onCheckSaved}
      />

      {/* Quick walk log, opened by the Walk pill / ring arc. Mounted only while open. */}
      {walkOpen ? <WalkActivityModal visible onClose={() => setWalkOpen(false)} /> : null}

      {/* Rest / vacation mode — always visible, always gentle. */}
      <View style={styles.restRow}>
        {s.paused ? (
          <Pressable onPress={() => setPause.mutate(null)} accessibilityRole="button">
            <Text style={styles.restLink}>{t("health.careRing.resume")}</Text>
          </Pressable>
        ) : (
          <>
            <Pressable
              style={styles.restItem}
              onPress={toggleRestDay}
              accessibilityRole="switch"
              accessibilityState={{ checked: s.rest_day }}
            >
              <Text style={styles.restLink}>
                {s.rest_day ? t("health.careRing.endRest") : t("health.careRing.restToday")}
              </Text>
            </Pressable>
            {/* The "·" travels with the second link, so a wrapped row never ends on a dangling dot. */}
            <View style={styles.restItem}>
              <Text style={styles.dot} accessibilityElementsHidden importantForAccessibility="no">
                ·
              </Text>
              <Pressable
                style={styles.restItem}
                onPress={() => setShowPause((v) => !v)}
                accessibilityRole="button"
                accessibilityState={{ expanded: !!showPause }}
              >
                <Text style={styles.restLink}>{t("health.careRing.pause")}</Text>
              </Pressable>
            </View>
          </>
        )}
      </View>

      {showPause && !s.paused ? (
        <View style={styles.pauseBox}>
          <Text style={styles.pauseHint}>{t("health.careRing.pauseHint", { name })}</Text>
          <DateField
            value={null}
            placeholder={t("health.careRing.pauseTitle", { name })}
            minimumDate={new Date(Date.now() + 24 * 60 * 60 * 1000)}
            onChange={(canonical) => {
              if (canonical && canonical > getLocalPostDateString()) {
                setPause.mutate(canonical);
                setShowPause(false);
              }
            }}
          />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16 },
  title: { fontSize: 16, fontWeight: "800", color: COLORS.warmBrown, marginBottom: 10 },
  ringRow: { flexDirection: "row", alignItems: "center" },
  side: { flex: 1, marginLeft: 16 },
  status: { fontSize: 15, fontWeight: "600", color: COLORS.warmBrown, lineHeight: 20 },
  progress: { marginTop: 6, fontSize: 13, color: COLORS.mutedBrown },
  safe: { marginTop: 6, fontSize: 13, fontWeight: "700", color: COLORS.terracotta },
  repair: { marginTop: 14, backgroundColor: "#FFE7D6", borderRadius: 12, padding: 12 },
  repairText: { fontSize: 14, fontWeight: "800", color: COLORS.terracotta },
  repairHint: { marginTop: 2, fontSize: 12, color: COLORS.mutedBrown },
  pills: { flexDirection: "row", marginTop: 14, gap: 8 },
  pill: {
    flex: 1, paddingVertical: 8, borderRadius: 999, backgroundColor: COLORS.sand,
    alignItems: "center",
  },
  pillDone: { backgroundColor: "#E7F1E4" },
  pillText: { fontSize: 13, fontWeight: "700", color: COLORS.mutedBrown },
  pillTextDone: { color: COLORS.sageDark },
  // NR3: the check-in action is deliberately NOT a green filled look-alike of a done
  // segment — it's an outlined, cream action separated from the pills by a divider.
  divider: { marginTop: 14, height: StyleSheet.hairlineWidth, backgroundColor: COLORS.sand },
  allGood: {
    marginTop: 14, backgroundColor: COLORS.cream, borderRadius: 12, padding: 12,
    alignItems: "center", borderWidth: 1, borderColor: COLORS.sand,
  },
  allGoodText: { fontSize: 14, fontWeight: "800", color: COLORS.terracotta },
  allGoodHint: { marginTop: 2, fontSize: 12, color: COLORS.mutedBrown, textAlign: "center" },
  loggedRow: {
    marginTop: 14, flexDirection: "row", alignItems: "center",
    justifyContent: "space-between",
  },
  loggedText: { fontSize: 14, fontWeight: "800", color: COLORS.sageDark },
  undoText: { fontSize: 14, fontWeight: "700", color: COLORS.coral },
  // Wraps inside the card (never overflows) on narrow screens, long ES copy and large text. iOS + Android.
  restRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", rowGap: 6, marginTop: 14 },
  restItem: { flexDirection: "row", alignItems: "center", flexShrink: 1, maxWidth: "100%" },
  restLink: { flexShrink: 1, fontSize: 13, fontWeight: "600", color: COLORS.coral },
  dot: { marginHorizontal: 8, color: COLORS.mutedBrown },
  pauseBox: { marginTop: 10 },
  pauseHint: { fontSize: 13, color: COLORS.mutedBrown, marginBottom: 8, lineHeight: 18 },
});

export default CareRingCard;
