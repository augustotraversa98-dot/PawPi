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

export default function QuickAddEntries({ onSaved }) {
  const { t } = useTranslation();
  const router = useRouter();
  const userId = useAuthStore((s) => s.auth?.user?.id);
  const [entries, setEntries] = useState([]);
  const [allDrafts, setAllDrafts] = useState(false);
  const [allHistory, setAllHistory] = useState(false);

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

  return (
    <>
      {drafts.length > 0 && (
        <View testID="voice-tab-drafts" style={card}>
          <Text style={[TYPE.overline, { color: COLORS.mutedBrown }]}>{t("voiceHome.entries.draftsTitle").toUpperCase()}</Text>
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
      )}
      {history.length > 0 && (
        <View testID="voice-tab-history" style={card}>
          <Text style={[TYPE.overline, { color: COLORS.mutedBrown }]}>{t("voiceHome.entries.historyTitle").toUpperCase()}</Text>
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
    </>
  );
}
