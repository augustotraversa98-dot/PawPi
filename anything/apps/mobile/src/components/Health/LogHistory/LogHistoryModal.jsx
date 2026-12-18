// Registrar > Historial (Tats, Dec 2026: "on the meals, walks, or everything that is logged, for the owner to find it easy
// and adjust it, add notes"). The dog's last 30 days of logs, grouped by day, filtered by kind. Tapping one opens its note
// (Agregar / Editar / Eliminar) and "Eliminar registro" for an entry logged by mistake. Everything written here reaches
// "Crear resumen veterinario" (the owner's notes section).
//
// Then (Tats, Dec 2026): a search box (type a meal, a kind, a day or a word from a note) and, while voice logging is live,
// "Cambiar algo con la voz" (HistoryVoiceEdit): say the change, see it on its entry, accept or reject it.
//
// Then (Tats, Dec 2026, build 50): "Editar registro" corrects the entry itself (EditLogSheet), and an entry that was
// corrected says "Última edición: <date> <time>" on its row and in its sheet (stamped by the database, 0208).
//
// Plain fetch on open (no query cache): the sheet stays mounted with Registrar, and only reads while it is visible.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, ActivityIndicator, Alert } from "react-native";
import { Search, X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import CareNoteSheet from "@/components/Health/CareNoteSheet";
import HistoryVoiceEdit from "@/components/Health/LogHistory/HistoryVoiceEdit";
import EditLogSheet from "@/components/Health/LogHistory/EditLogSheet";
import { COLORS } from "@/constants/theme";
import { formatLocalDate, formatLocalTime } from "@/utils/localeDateTime";
import {
  HISTORY_FILTERS,
  groupHistory,
  historyAsCareEntry,
  historyDetail,
  historyEditedLine,
  historyIcon,
  historyMatches,
  historyNote,
  historyTitle,
} from "@/utils/logHistory";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  peach: COLORS.peach,
  terracotta: COLORS.terracotta,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
  sand: COLORS.sand,
};

export const HISTORY_DAYS = 30;

// The query cache, when the app has one (a screen test may render Registrar without a provider).
function useOptionalQueryClient() {
  try {
    return useQueryClient();
  } catch {
    return null;
  }
}

export default function LogHistoryModal({ visible, petId, petName, onClose }) {
  const { t } = useTranslation();
  const queryClient = useOptionalQueryClient();
  const [entries, setEntries] = useState([]);
  const [canEdit, setCanEdit] = useState(false);
  const [state, setState] = useState("idle"); // idle | loading | ready | error
  const [filter, setFilter] = useState("all");
  const [openKey, setOpenKey] = useState(null);
  const [query, setQuery] = useState("");
  const [editingEntry, setEditingEntry] = useState(false);
  const fmt = { date: formatLocalDate, time: formatLocalTime };

  const load = useCallback(async () => {
    if (!petId) return;
    setState("loading");
    try {
      const res = await fetch(`/api/health/log-history?petId=${encodeURIComponent(petId)}&days=${HISTORY_DAYS}`);
      if (!res.ok) throw new Error(`History failed: ${res.status}`);
      const body = await res.json();
      setEntries(Array.isArray(body?.entries) ? body.entries : []);
      setCanEdit(!!body?.canEdit);
      setState("ready");
    } catch (err) {
      console.warn("[LogHistory] load failed", err?.message);
      setState("error");
    }
  }, [petId]);

  useEffect(() => {
    if (visible) load();
    else {
      setOpenKey(null);
      setEditingEntry(false);
      setFilter("all");
      setQuery("");
    }
  }, [visible, load]);

  const dayLabel = (day) => {
    const [y, m, d] = day.split("-").map(Number);
    return formatLocalDate(new Date(y, m - 1, d, 12), { weekday: "long", day: "numeric", month: "long" });
  };

  // Type to search (Tats, Dec 2026): the words the owner sees on each entry, plus its day ("martes", "9 de diciembre").
  const searching = query.trim().length > 0;
  const groups = useMemo(() => {
    const found = searching
      ? entries.filter((e) => historyMatches(e, query, t, formatLocalDate(e.at, { weekday: "long", day: "numeric", month: "long" })))
      : entries;
    return groupHistory(found, filter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, filter, query, searching]);
  const open = entries.find((e) => `${e.type}:${e.id}` === openKey) ?? null;

  const change = async (entry, method, body) => {
    try {
      const res = await fetch(
        `/api/health/log-history?type=${encodeURIComponent(entry.type)}&id=${encodeURIComponent(entry.id)}`,
        {
          method,
          headers: { "Content-Type": "application/json" },
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
      );
      if (!res.ok) throw new Error(`${method} failed: ${res.status}`);
    } catch (err) {
      console.error("[LogHistory] change failed", err);
      Alert.alert(t("common.error"), t("common.couldNotSave"));
      throw err; // the note sheet stays open to retry
    }
    // Today ("Hecho hoy"), the Care Ring and the trackers read the same logs.
    queryClient?.invalidateQueries({ queryKey: ["health"] });
    if (petId != null) queryClient?.invalidateQueries({ queryKey: ["care-ring", petId] });
  };

  const saveNote = async (careEntry, notes) => {
    const entry = entries.find((e) => `${e.type}:${e.id}` === careEntry.key);
    if (!entry) return;
    await change(entry, "PATCH", { notes });
    setEntries((list) => list.map((e) => (e === entry ? { ...e, notes } : e)));
  };
  const deleteNote = (careEntry) => saveNote(careEntry, null);
  // A change the owner said and then accepted (HistoryVoiceEdit): the same PATCH as the note sheet.
  const applyVoiceEdit = async (edit) => {
    const entry = entries.find((e) => e.type === edit.type && String(e.id) === String(edit.id));
    if (!entry) throw new Error("entry not loaded");
    const notes = edit.note ?? null;
    await change(entry, "PATCH", { notes });
    setEntries((list) => list.map((e) => (e === entry ? { ...e, notes } : e)));
  };
  // "Editar registro": the fields (server answers the corrected entry, with editedAt once 0208 is applied) and the note
  // (its own PATCH, utils/logNote) now save together from the one sheet.
  const saveFields = async (entry, fields, notes) => {
    let updated = null;
    let body = null;
    try {
      if (fields) {
        const res = await fetch(
          `/api/health/log-history?type=${encodeURIComponent(entry.type)}&id=${encodeURIComponent(entry.id)}`,
          { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields }) },
        );
        body = await res.json().catch(() => null);
        if (!res.ok) throw new Error(body?.error || `PATCH failed: ${res.status}`);
        if (body?.entry && body.entry.id != null) updated = body.entry;
      }
      if (notes !== undefined) {
        const res = await fetch(
          `/api/health/log-history?type=${encodeURIComponent(entry.type)}&id=${encodeURIComponent(entry.id)}`,
          { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notes }) },
        );
        body = await res.json().catch(() => null);
        if (!res.ok) throw new Error(body?.error || `PATCH failed: ${res.status}`);
        updated = { ...updated, notes };
      }
    } catch (err) {
      console.error("[LogHistory] edit failed", err);
      Alert.alert(t("common.error"), body?.code && body?.error ? body.error : t("common.couldNotSave"));
      throw err; // the edit sheet stays open to retry
    }
    setEntries((list) => list.map((e) => (e === entry || (e.type === entry.type && e.id === entry.id) ? { ...e, ...(updated || {}) } : e)));
    setEditingEntry(false);
    queryClient?.invalidateQueries({ queryKey: ["health"] });
    if (petId != null) queryClient?.invalidateQueries({ queryKey: ["care-ring", petId] });
  };
  const deleteEntry = async (careEntry) => {
    const entry = entries.find((e) => `${e.type}:${e.id}` === careEntry.key);
    if (!entry) return;
    await change(entry, "DELETE");
    setEntries((list) => list.filter((e) => e !== entry));
    setOpenKey(null);
  };

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onClose}
      variant="sheet"
      backgroundColor={C.cream}
      contentContainerStyle={{ padding: 20, paddingBottom: 40 }}
      header={({ requestClose }) => (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            padding: 20,
            borderBottomWidth: 1,
            borderBottomColor: C.peach,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: "800", color: C.warmBrown, marginBottom: 4 }}>
              {t("health.logHistory.title")}
            </Text>
            <Text style={{ fontSize: 13, color: C.mutedBrown }}>
              {t("health.logHistory.subtitle", { pet: petName || "", days: HISTORY_DAYS })}
            </Text>
          </View>
          <TouchableOpacity
            accessibilityLabel={t("common.close")}
            accessibilityRole="button"
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            onPress={requestClose}
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: C.sand,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <X size={20} color={C.warmBrown} />
          </TouchableOpacity>
        </View>
      )}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          backgroundColor: C.card,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: C.peach,
          paddingHorizontal: 12,
          marginBottom: 12,
        }}
      >
        <Search size={18} color={C.mutedBrown} />
        <TextInput
          testID="log-history-search"
          value={query}
          onChangeText={setQuery}
          placeholder={t("health.logHistory.searchPlaceholder")}
          placeholderTextColor={C.mutedBrown}
          accessibilityLabel={t("health.logHistory.searchLabel")}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          clearButtonMode="never"
          style={{ flex: 1, minHeight: 44, fontSize: 15, color: C.warmBrown }}
        />
        {searching ? (
          <TouchableOpacity
            testID="log-history-search-clear"
            accessibilityRole="button"
            accessibilityLabel={t("health.logHistory.searchClear")}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            onPress={() => setQuery("")}
          >
            <X size={18} color={C.mutedBrown} />
          </TouchableOpacity>
        ) : null}
      </View>

      {canEdit && queryClient ? (
        <HistoryVoiceEdit petId={petId} petName={petName} entries={entries} onApply={applyVoiceEdit} />
      ) : null}

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
        {HISTORY_FILTERS.map((f) => {
          const selected = filter === f.key;
          return (
            <TouchableOpacity
              key={f.key}
              testID={`log-history-filter-${f.key}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setFilter(f.key)}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 16,
                backgroundColor: selected ? C.terracotta : C.card,
                borderWidth: 1,
                borderColor: selected ? C.terracotta : C.peach,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: "700", color: selected ? "#FFF" : C.warmBrown }}>
                {t(`health.logHistory.filters.${f.key}`)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {state === "loading" && entries.length === 0 ? <ActivityIndicator color={C.terracotta} /> : null}
      {state === "error" ? (
        <View style={{ alignItems: "center", gap: 8 }}>
          <Text style={{ fontSize: 14, color: C.mutedBrown }}>{t("health.logHistory.loadError")}</Text>
          <TouchableOpacity accessibilityRole="button" onPress={load}>
            <Text style={{ fontSize: 14, fontWeight: "700", color: C.terracotta }}>{t("common.retry")}</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {state === "ready" && groups.length === 0 ? (
        <Text testID="log-history-empty" style={{ fontSize: 14, color: C.mutedBrown, textAlign: "center" }}>
          {searching
            ? t("health.logHistory.emptySearch", { query: query.trim(), days: HISTORY_DAYS })
            : t(filter === "all" ? "health.logHistory.empty" : "health.logHistory.emptyFilter", { days: HISTORY_DAYS })}
        </Text>
      ) : null}

      {groups.map((g) => (
        <View key={g.day} style={{ marginBottom: 16 }}>
          <Text
            style={{
              fontSize: 12,
              fontWeight: "800",
              color: C.mutedBrown,
              marginBottom: 8,
              textTransform: "uppercase",
              letterSpacing: 0.6,
            }}
          >
            {dayLabel(g.day)}
          </Text>
          {g.entries.map((e) => {
            const title = historyTitle(e, t);
            const detail = historyDetail(e);
            const note = historyNote(e);
            const edited = historyEditedLine(e, t, fmt);
            const key = `${e.type}:${e.id}`;
            return (
              <TouchableOpacity
                key={key}
                testID={`log-history-entry-${key}`}
                accessibilityRole="button"
                accessibilityLabel={t(note ? "health.logHistory.openWithNoteA11y" : "health.logHistory.openA11y", {
                  title,
                })}
                onPress={() => setOpenKey(key)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  backgroundColor: C.card,
                  borderRadius: 12,
                  padding: 12,
                  marginBottom: 8,
                  borderWidth: 1,
                  borderColor: C.peach,
                }}
              >
                <Text style={{ fontSize: 20 }}>{historyIcon(e)}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, fontWeight: "700", color: C.warmBrown }}>{title}</Text>
                  <Text style={{ fontSize: 12, color: C.mutedBrown }}>
                    {[formatLocalTime(e.at, { hour: "2-digit", minute: "2-digit" }), detail || null]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {note ? (
                    <Text style={{ fontSize: 13, color: C.warmBrown, marginTop: 2 }} numberOfLines={2}>
                      {t("health.todayView.doneNote", { note })}
                    </Text>
                  ) : null}
                  {edited ? (
                    <Text testID={`log-history-edited-${key}`} style={{ fontSize: 11, color: C.mutedBrown, marginTop: 2 }}>
                      {edited}
                    </Text>
                  ) : null}
                </View>
                <Text style={{ fontSize: 13, fontWeight: "700", color: C.terracotta }}>
                  {t(note ? "health.todayView.viewNote" : canEdit ? "health.todayView.addNote" : "health.logHistory.view")}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ))}

      <CareNoteSheet
        visible={!!open && !editingEntry}
        entry={historyAsCareEntry(open)}
        title={historyTitle(open, t)}
        subtitle={open ? historyDetail(open) || null : null}
        history={null}
        readOnly={!canEdit}
        onSave={saveNote}
        onDelete={deleteNote}
        onDeleteEntry={deleteEntry}
        onEditEntry={canEdit ? () => setEditingEntry(true) : undefined}
        editedLine={historyEditedLine(open, t, fmt)}
        onClose={() => setOpenKey(null)}
      />
      <EditLogSheet
        visible={!!open && editingEntry}
        entry={open}
        title={[historyTitle(open, t), historyDetail(open) || null].filter(Boolean).join(" · ")}
        onSave={saveFields}
        onClose={() => setEditingEntry(false)}
      />
    </KeyboardSafeSheet>
  );
}
