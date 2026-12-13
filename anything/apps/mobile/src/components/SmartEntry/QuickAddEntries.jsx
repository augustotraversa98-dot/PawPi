import React, { useCallback, useEffect, useState } from "react";
import { formatLocalDateTime } from "@/utils/localeDateTime";
import { View, Text, TouchableOpacity } from "react-native";
import { useRouter } from "expo-router";
import { useFocusEffect } from "@react-navigation/native";
import { useTranslation } from "react-i18next";
import { ChevronRight, Trash2 } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { useAuthStore } from "@/utils/auth/store";
import { deleteEntry, readEntries } from "@/utils/smartEntry/drafts";

// The Voice tab's drafts and history (utils/smartEntry/drafts): what was said and not saved yet, to continue or delete, and
// what was saved, to look at again. Records are edited or deleted in Health; deleting here only removes the line.
// Tats: "the voice section will be endless". Each list shows its latest SHOWN rows, one line each, and a "See all (N)" link.
// Tats: "borradores one tab, history another ... we don't want 5 tabs". One card: when both lists have rows, a small
// secondary toggle "Borradores (n) | Historial (n)" switches between them (sand track, not the coral mode tabs above it);
// when only one list has rows there is nothing to pick, so it shows just that list's title.
export const SHOWN = 2;
const HISTORY_MAX = 30;

const card = {
  backgroundColor: MATERIALS.surface,
  borderRadius: RADIUS.card,
  borderWidth: 1,
  borderColor: MATERIALS.hairline,
  padding: SPACING.lg,
  gap: SPACING.sm,
};

const short = (text) => {
  const words = String(text || "").replace(/\s+/g, " ").trim();
  return words.length > 80 ? `${words.slice(0, 79)}…` : words;
};

function EntryRow({ entry, onOpen, onDelete, subtitle }) {
  const { t } = useTranslation();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm, minHeight: 48 }}>
      <TouchableOpacity
        testID={`entry-open-${entry.id}`}
        onPress={() => onOpen(entry)}
        accessibilityRole="button"
        style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: SPACING.sm }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text numberOfLines={1} style={[TYPE.callout, { color: COLORS.warmBrown }]}>“{short(entry.text) || t("voiceHome.entries.noText")}”</Text>
          <Text numberOfLines={1} style={[TYPE.caption, { color: COLORS.mutedBrown }]}>{subtitle}</Text>
        </View>
        <ChevronRight size={18} color={COLORS.mutedBrown} />
      </TouchableOpacity>
      <TouchableOpacity
        testID={`entry-delete-${entry.id}`}
        onPress={() => onDelete(entry)}
        accessibilityRole="button"
        accessibilityLabel={t("voiceHome.entries.delete")}
        hitSlop={10}
        style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}
      >
        <Trash2 size={18} color={COLORS.mutedBrown} />
      </TouchableOpacity>
    </View>
  );
}

function SeeAll({ testID, open, count, onPress }) {
  const { t } = useTranslation();
  return (
    <TouchableOpacity testID={testID} onPress={onPress} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
      <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "800" }]}>
        {open ? t("voiceHome.entries.seeLess") : t("voiceHome.entries.seeAll", { count })}
      </Text>
    </TouchableOpacity>
  );
}

// The secondary toggle: quieter than the coral Conversación · Nota de voz · Escribir picker so the two never compete.
function ListToggle({ value, onChange, drafts, history }) {
  const { t } = useTranslation();
  const tabs = [
    { key: "drafts", label: t("voiceHome.entries.draftsTab", { count: drafts }) },
    { key: "history", label: t("voiceHome.entries.historyTab", { count: history }) },
  ];
  return (
    <View
      testID="voice-tab-lists"
      accessibilityRole="tablist"
      style={{ flexDirection: "row", backgroundColor: COLORS.sand, borderRadius: RADIUS.chip, padding: 3 }}
    >
      {tabs.map(({ key, label }) => {
        const selected = value === key;
        return (
          <TouchableOpacity
            key={key}
            testID={`voice-tab-lists-${key}`}
            onPress={() => onChange(key)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            style={{
              flex: 1,
              minHeight: 36,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: RADIUS.chip,
              backgroundColor: selected ? COLORS.card : "transparent",
              borderWidth: selected ? 1 : 0,
              borderColor: MATERIALS.hairline,
            }}
          >
            <Text numberOfLines={1} style={[TYPE.subhead, { color: selected ? COLORS.warmBrown : COLORS.mutedBrown, fontWeight: "800" }]}>
              {label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export default function QuickAddEntries({ onSaved }) {
  const { t } = useTranslation();
  const router = useRouter();
  const userId = useAuthStore((s) => s.auth?.user?.id);
  const [entries, setEntries] = useState([]);
  const [allDrafts, setAllDrafts] = useState(false);
  const [allHistory, setAllHistory] = useState(false);
  const [list, setList] = useState("drafts");

  const load = useCallback(() => {
    let alive = true;
    readEntries(userId).then((list) => alive && setEntries(list));
    return () => {
      alive = false;
    };
  }, [userId]);
  useFocusEffect(load);

  // 24-hour, day first, in the app language ("12 dic, 18:46"; it showed "6:46 p. m.", QA 2026-12-12 R2-15).
  const when = (ms) => {
    try {
      return formatLocalDateTime(ms, { day: "numeric", month: "short", year: undefined });
    } catch {
      return "";
    }
  };
  const open = (entry) => router.push({ pathname: "/quick-add", params: { draft: entry.id } });
  const remove = async (entry) => {
    await deleteEntry(userId, entry.id);
    setEntries((list) => list.filter((e) => e.id !== entry.id));
  };

  const drafts = entries.filter((e) => e.status !== "submitted");
  const history = entries.filter((e) => e.status === "submitted").slice(0, HISTORY_MAX);
  const hasSaved = history.length > 0;
  useEffect(() => {
    if (onSaved) onSaved(hasSaved);
  }, [hasSaved, onSaved]);
  const shownDrafts = allDrafts ? drafts : drafts.slice(0, SHOWN);
  const shownHistory = allHistory ? history : history.slice(0, SHOWN);
  if (drafts.length === 0 && history.length === 0) return null;
  // Drafts first (they still need the owner); if the chosen list is empty, the other one shows.
  const both = drafts.length > 0 && history.length > 0;
  const showing = both ? list : drafts.length > 0 ? "drafts" : "history";

  return (
    <View testID="voice-tab-entries" style={card}>
      {both ? (
        <ListToggle value={showing} onChange={setList} drafts={drafts.length} history={history.length} />
      ) : (
        <Text style={[TYPE.overline, { color: COLORS.mutedBrown }]}>
          {t(showing === "drafts" ? "voiceHome.entries.draftsTitle" : "voiceHome.entries.historyTitle").toUpperCase()}
        </Text>
      )}
      {showing === "drafts" ? (
        <View testID="voice-tab-drafts" style={{ gap: SPACING.sm }}>
          {shownDrafts.map((entry) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              onOpen={open}
              onDelete={remove}
              subtitle={`${when(entry.updatedAt)} · ${t(entry.review ? "voiceHome.entries.reviewing" : "voiceHome.entries.notReviewed")}`}
            />
          ))}
          {drafts.length > SHOWN && (
            <SeeAll testID="voice-tab-drafts-all" open={allDrafts} count={drafts.length} onPress={() => setAllDrafts((v) => !v)} />
          )}
        </View>
      ) : (
        <View testID="voice-tab-history" style={{ gap: SPACING.sm }}>
          {shownHistory.map((entry) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              onOpen={open}
              onDelete={remove}
              subtitle={`${when(entry.updatedAt)} · ${t("voiceHome.entries.savedCount", { count: (entry.savedIds || []).length })}`}
            />
          ))}
          {history.length > SHOWN && (
            <SeeAll testID="voice-tab-history-all" open={allHistory} count={history.length} onPress={() => setAllHistory((v) => !v)} />
          )}
          <TouchableOpacity
            testID="voice-tab-history-health"
            onPress={() => router.push("/(tabs)/health")}
            accessibilityRole="link"
            style={{ minHeight: 44, justifyContent: "center" }}
          >
            <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "800", textDecorationLine: "underline" }]}>
              {t("voiceHome.entries.editInHealth")}
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}
