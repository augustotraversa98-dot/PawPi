// PackStreaksCard — shared "pack" streaks with a dog friend (unit E7).
//
// Shows active pack flames (🔥 count + partner) with a friendly "boop" nudge when the friend hasn't
// closed their ring yet, pending invites to accept, and a way to start a new pack by a friend's
// friend picked from a typeahead of their friends. Copy celebrates the run — a broken streak surfaces the best run, never blame.

import React, { useState } from "react";
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/Card";
import {
  usePackStreaks,
  useRequestPackStreak,
  useAcceptPackStreak,
  useBoopPackStreak,
  useEndPackStreak,
} from "@/hooks/usePackStreaks";
import PackFriendPicker from "@/components/Health/PackFriendPicker";
import { COLORS } from "@/constants/colors";

export function PackStreaksCard({ petId }) {
  const { t } = useTranslation();
  const { data: packs = [] } = usePackStreaks(petId);
  const request = useRequestPackStreak(petId);
  const accept = useAcceptPackStreak(petId);
  const boop = useBoopPackStreak(petId);
  const end = useEndPackStreak(petId);
  const router = useRouter();
  // The friend picked in the typeahead. Free text that isn't a selected friend is never submitted.
  const [selected, setSelected] = useState(null);
  const [note, setNote] = useState(null);
  // Which pack's Boop/Cancel is in flight — scopes the spinner to that one row, not every row.
  const [boopingId, setBoopingId] = useState(null);
  const [cancellingId, setCancellingId] = useState(null);

  const active = packs.filter((p) => p.status === "active");
  // Pending invites I can accept (I'm the receiver → is_requester false).
  const invites = packs.filter((p) => p.status === "pending" && !p.is_requester);
  const outgoing = packs.filter((p) => p.status === "pending" && p.is_requester);

  const doRequest = async () => {
    if (!selected) {
      setNote(t("packStreaks.pickHint"));
      return;
    }
    setNote(null);
    try {
      await request.request(selected);
      setNote(t("packStreaks.requested", { name: selected.name }));
      setSelected(null);
    } catch (e) {
      const code = e?.data?.code;
      if (code === "already_exists") {
        setNote(t("packStreaks.alreadyExists", { name: selected.name }));
      } else if (code === "not_a_friend") {
        setNote(t("packStreaks.notAFriend"));
      } else {
        setNote(t("packStreaks.requestFailed"));
      }
    }
  };

  const doBoop = async (id) => {
    setNote(null);
    setBoopingId(id);
    try {
      const res = await boop.boop(id);
      setNote(res?.result === "sent" ? t("packStreaks.booped") : t("packStreaks.boopSkip"));
    } catch {
      setNote(t("packStreaks.boopSkip"));
    } finally {
      setBoopingId(null);
    }
  };

  const doCancel = async (p) => {
    setNote(null);
    setCancellingId(p.id);
    try {
      await end.end(p.id);
      setNote(t("packStreaks.cancelled", { name: p.partner_pet_name }));
    } catch {
      setNote(t("packStreaks.requestFailed"));
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <Card style={styles.card}>
      <Text style={styles.title}>{t("packStreaks.title")}</Text>
      <Text style={styles.subtitle}>{t("packStreaks.subtitle")}</Text>

      {active.map((p) => (
        <View key={p.id} style={styles.streakBox}>
          <View style={styles.flameBadge}>
            <Text style={styles.flameEmoji}>🔥</Text>
            <Text style={styles.flameCount}>{p.current_count}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.partnerName}>{p.partner_pet_name}</Text>
            <Text style={styles.daysLabel}>{t("packStreaks.days", { count: p.current_count })}</Text>
            {p.longest_count > p.current_count ? (
              <Text style={styles.best}>
                {t("packStreaks.bestRun", { count: p.longest_count, name: p.partner_pet_name })}
              </Text>
            ) : null}
          </View>
          {p.boop_available ? (
            <Pressable
              style={styles.boop}
              onPress={() => doBoop(p.id)}
              disabled={boopingId === p.id}
              accessibilityRole="button"
              accessibilityLabel={t("packStreaks.boop")}
            >
              {boopingId === p.id ? (
                <ActivityIndicator size="small" color={COLORS.terracotta} />
              ) : (
                <Text style={styles.boopText}>👉 {t("packStreaks.boop")}</Text>
              )}
            </Pressable>
          ) : null}
        </View>
      ))}

      {invites.map((p) => (
        <View key={p.id} style={styles.row}>
          <Text style={[styles.flame, { flex: 1 }]}>
            {t("packStreaks.invite", { name: p.partner_pet_name })}
          </Text>
          <Pressable
            style={styles.accept}
            onPress={() => accept.accept(p.id)}
            accessibilityRole="button"
          >
            <Text style={styles.acceptText}>{t("packStreaks.accept")}</Text>
          </Pressable>
        </View>
      ))}

      {outgoing.map((p) => (
        <View key={p.id} style={styles.row}>
          <Text style={[styles.pending, { flex: 1, marginTop: 0 }]}>
            {t("packStreaks.pending", { name: p.partner_pet_name })}
          </Text>
          <Pressable
            style={styles.cancel}
            onPress={() => doCancel(p)}
            disabled={cancellingId === p.id}
            accessibilityRole="button"
            accessibilityLabel={t("packStreaks.cancel")}
          >
            {cancellingId === p.id ? (
              <ActivityIndicator size="small" color={COLORS.mutedBrown} />
            ) : (
              <Text style={styles.cancelText}>{t("packStreaks.cancel")}</Text>
            )}
          </Pressable>
        </View>
      ))}

      {active.length === 0 && invites.length === 0 ? (
        <Text style={styles.empty}>{t("packStreaks.empty")}</Text>
      ) : null}

      {/* Start a new pack with a friend: pick from a typeahead of your friends */}
      <View style={styles.addRow}>
        <View style={{ flex: 1 }}>
          <PackFriendPicker
            petId={petId}
            selected={selected}
            onSelect={(friend) => {
              setNote(null);
              setSelected(friend);
            }}
            onClear={() => setSelected(null)}
            onFindFriends={() => router.push("/search")}
            disabled={request.isPending}
          />
        </View>
        <Pressable
          style={[styles.startBtn, !selected && { opacity: 0.55 }]}
          onPress={doRequest}
          disabled={request.isPending}
          accessibilityRole="button"
          accessibilityState={{ disabled: !selected || request.isPending }}
          testID="pack-start"
        >
          {request.isPending ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <Text style={styles.startText}>{t("packStreaks.start")}</Text>
          )}
        </Pressable>
      </View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16 },
  title: { fontSize: 16, fontWeight: "800", color: COLORS.warmBrown },
  subtitle: { marginTop: 2, fontSize: 12, color: COLORS.mutedBrown, marginBottom: 10 },
  row: { flexDirection: "row", alignItems: "center", marginTop: 10, gap: 10 },
  flame: { fontSize: 14, fontWeight: "700", color: COLORS.warmBrown },
  best: { marginTop: 2, fontSize: 12, color: COLORS.terracotta, fontWeight: "600" },
  // The "boxing" treatment: the shared flame count sits in its own bordered box, like a streak badge.
  streakBox: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
    gap: 12,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: COLORS.peach,
    backgroundColor: COLORS.sand,
  },
  flameBadge: {
    width: 52,
    height: 52,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: COLORS.coral,
    backgroundColor: COLORS.cream,
    alignItems: "center",
    justifyContent: "center",
  },
  flameEmoji: { fontSize: 18, lineHeight: 20 },
  flameCount: { fontSize: 15, fontWeight: "800", color: COLORS.terracotta },
  partnerName: { fontSize: 14, fontWeight: "800", color: COLORS.warmBrown },
  daysLabel: { fontSize: 12, color: COLORS.mutedBrown, marginTop: 1 },
  boop: { backgroundColor: "#FFE7D6", borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14, minWidth: 76, alignItems: "center" },
  boopText: { fontSize: 13, fontWeight: "800", color: COLORS.terracotta },
  accept: { backgroundColor: COLORS.coral, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 16 },
  acceptText: { fontSize: 13, fontWeight: "800", color: "#FFF" },
  pending: { marginTop: 10, fontSize: 13, color: COLORS.mutedBrown },
  cancel: { borderWidth: 1, borderColor: COLORS.mutedBrown, borderRadius: 999, paddingVertical: 6, paddingHorizontal: 12, minWidth: 72, alignItems: "center" },
  cancelText: { fontSize: 12, fontWeight: "700", color: COLORS.mutedBrown },
  empty: { marginTop: 8, fontSize: 13, color: COLORS.mutedBrown, lineHeight: 18 },
  addRow: { flexDirection: "row", alignItems: "flex-start", marginTop: 14, gap: 8 },
  startBtn: { backgroundColor: COLORS.coral, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16, minHeight: 44, justifyContent: "center" },
  startText: { color: "#FFF", fontWeight: "800", fontSize: 14 },
  note: { marginTop: 8, fontSize: 12, color: COLORS.terracotta, fontWeight: "600" },
});

export default PackStreaksCard;
