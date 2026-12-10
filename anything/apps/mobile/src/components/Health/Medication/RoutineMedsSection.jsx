import React, { useState } from "react";
import { View, Text, TouchableOpacity, Modal, ScrollView, ActivityIndicator, Alert } from "react-native";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, X } from "lucide-react-native";
import { COLORS } from "@/constants/theme";
import { useRoutineMeds, useRoutineMedLogs, usePetDismissals, routineMedsKey } from "@/hooks/useRoutineMeds";
import { buildDoseHistory } from "@/utils/doseHistory";
import { buildFollowUpPayload } from "@/utils/doneToday";
import { usePetPermissions } from "@/hooks/usePetPermissions";
import MedicalCareIssueModal from "@/components/Health/Reminders/MedicalCareIssueModal";
import { formatLocalDate, formatLocalTime } from "@/utils/localeDateTime";
import LoggedByLine from "@/components/Health/LoggedByLine";
import { usePageSheetTopInset, useSafeInsetsOrZero } from "@/hooks/useSheetInsets";

// Routine meds in the medical record: Medicación y cuidados (Medications tab) and the Vet Record Medications tab
// both list the meds the owner set up as routines (ibuprofen, amoxicillin, flea & tick…), next to the ones added
// by hand. Tapping one opens its full dose history: each dose's date, given / skipped / something off, and its notes.
// Everything is read from the routine and the existing dose logs (utils/doseHistory.js); nothing is copied.
//
// Tats, Dec 2026: a treatment that ended (its routine deleted, e.g. a finished antibiotic course) stays here under "Past
// treatments" with its first and last dose, and every logged dose can be corrected later by the owner or family: add or
// edit a note, or change its status (given / something off / skipped) when it was logged wrong. A caregiver only reads.

const C = {
  card: COLORS.card,
  sand: COLORS.sand,
  peach: COLORS.peach,
  mutedBrown: COLORS.mutedBrown,
  warmBrown: COLORS.warmBrown,
  coral: COLORS.coral,
  terracotta: COLORS.terracotta,
  sage: COLORS.sage,
};

const TYPE_ICON = {
  medication: "💊",
  flea_tick: "🛡️",
  deworming: "🪱",
  heartworm: "🫀",
  supplement: "🧪",
  other: "📋",
};
const TYPE_LABEL_KEY = {
  medication: "medication",
  flea_tick: "fleaTick",
  deworming: "deworming",
  heartworm: "heartworm",
  supplement: "supplement",
  other: "other",
};
const STATUS_COLOR = {
  given: COLORS.sage,
  completed: COLORS.sage,
  issue_reported: COLORS.coral,
  skipped: COLORS.mutedBrown,
  note_only: COLORS.terracotta,
};

const typeLabel = (t, type) => t(`routinesUi.medicalCare.type.${TYPE_LABEL_KEY[type] || "other"}`);

function RoutineMedRow({ item, petId, dismissals, onOpen }) {
  const { t } = useTranslation();
  const logsQ = useRoutineMedLogs(petId, item);
  const history = buildDoseHistory(logsQ.data, dismissals, item);
  const sub = [item.dose, typeLabel(t, item.type)].filter(Boolean).join(" · ");
  const { given, skipped, issues } = history.counts;
  return (
    <TouchableOpacity
      testID={`routine-med-${item.key}`}
      onPress={() => onOpen(item)}
      accessibilityRole="button"
      accessibilityLabel={t("health.routineMeds.openA11y", { name: item.name })}
      style={{
        backgroundColor: C.card,
        borderRadius: 12,
        padding: 14,
        marginBottom: 10,
        borderWidth: 1,
        borderColor: C.peach,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        opacity: item.active ? 1 : 0.75,
      }}
    >
      <Text style={{ fontSize: 22 }} numberOfLines={1}>{TYPE_ICON[item.type] || TYPE_ICON.other}</Text>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, fontWeight: "800", color: C.warmBrown }}>
          {item.name}
          {item.active ? "" : ` · ${t(item.ended ? "health.routineMeds.ended" : "health.routineMeds.paused")}`}
        </Text>
        {item.ended && item.firstAt ? (
          <Text testID={`routine-med-period-${item.key}`} style={{ fontSize: 13, color: C.warmBrown, marginTop: 2 }}>
            {t("health.routineMeds.period", {
              from: formatLocalDate(item.firstAt),
              to: formatLocalDate(item.lastAt || item.firstAt),
            })}
          </Text>
        ) : null}
        {sub ? <Text style={{ fontSize: 13, color: C.mutedBrown, marginTop: 2 }}>{sub}</Text> : null}
        <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 4 }}>
          {history.lastGivenAt
            ? `${t("health.routineMeds.lastGiven", { date: formatLocalDate(history.lastGivenAt) })} · ${t(
                "health.routineMeds.countsLine",
                { given, skipped },
              )}`
            : logsQ.isLoading
              ? " "
              : t("health.routineMeds.noDosesYet")}
        </Text>
        {issues > 0 ? (
          <Text style={{ fontSize: 12, color: C.coral, fontWeight: "700", marginTop: 2 }}>
            {t("health.routineMeds.issuesCount", { count: issues })}
          </Text>
        ) : null}
      </View>
      <ChevronRight size={18} color={C.mutedBrown} />
    </TouchableOpacity>
  );
}

const EDIT_STATUSES = ["given", "issue_reported", "skipped"];

async function sendJson(url, method, body) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${method} failed: ${res.status}`);
  return res;
}

/** Pure: the dose a note is saved against (MedicalCareIssueModal's reminder shape), with the notes it already has. */
export function entryAsDose(entry, item, petId) {
  if (!entry || !item) return null;
  return {
    id: `hist_${entry.key}`,
    petId,
    routineId: item.routineId,
    medicalCareItemId: item.itemId,
    careType: item.type ?? null,
    title: item.name,
    dose: entry.dose ?? item.dose ?? null,
    // The same instant as the dose (or, for a skipped day, that day's noon): a note joins its dose in the history.
    scheduledAt: new Date(entry.at).toISOString(),
    type: "medical_care",
    savedNotes: entry.notes || [],
  };
}

export function DoseHistorySheet({ item, petId, dismissals, onClose }) {
  const { t } = useTranslation();
  const sheetTop = usePageSheetTopInset();
  const insets = useSafeInsetsOrZero();
  const queryClient = useQueryClient();
  const { can } = usePetPermissions();
  // Correcting a dose (a note's edit, a status) is the owner's or family's; a caregiver adds logs only (0139).
  const canEdit = can("editMedications");
  const logsQ = useRoutineMedLogs(petId, item);
  const history = buildDoseHistory(logsQ.data, dismissals, item || {});
  const [statusOpenKey, setStatusOpenKey] = useState(null);
  const [savingKey, setSavingKey] = useState(null);
  const [noteKey, setNoteKey] = useState(null);
  const noteEntry = noteKey ? history.entries.find((e) => e.key === noteKey) : null;
  const noteDose = noteEntry ? entryAsDose(noteEntry, item, petId) : null;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["medical-care-logs"] });
    queryClient.invalidateQueries({ queryKey: ["reminder-dismissals"] });
    queryClient.invalidateQueries({ queryKey: ["health", "timeline"] });
    queryClient.invalidateQueries({ queryKey: routineMedsKey(petId) });
  };
  const failed = (err) => {
    console.error("[RoutineMeds] dose edit failed", err);
    Alert.alert(t("common.error"), t("common.couldNotSave"));
  };

  // A logged dose changes its row(s); a skip that was only a dismissed reminder becomes a dose logged for that day.
  const changeStatus = async (entry, status) => {
    if (savingKey || status === entry.status) {
      setStatusOpenKey(null);
      return;
    }
    setSavingKey(entry.key);
    try {
      if (entry.logIds?.length) {
        for (const id of entry.logIds) {
          await sendJson(`/api/health/medical-care-logs?id=${encodeURIComponent(id)}`, "PATCH", { status });
        }
      } else if (status !== "skipped") {
        await sendJson("/api/health/medical-care-logs", "POST", {
          petId,
          routineId: item.routineId,
          medicalCareItemId: item.itemId,
          careType: item.type ?? null,
          name: item.name,
          dose: item.dose ?? null,
          givenAt: new Date(entry.at).toISOString(),
          status,
        });
      }
      setStatusOpenKey(null);
      refresh();
    } catch (err) {
      failed(err);
    } finally {
      setSavingKey(null);
    }
  };

  const handleAddNote = async ({ reactionOrIssue, notes }) => {
    if (!noteDose) return;
    try {
      await sendJson(
        "/api/health/medical-care-logs",
        "POST",
        buildFollowUpPayload(noteDose, { notes, reaction: reactionOrIssue?.reaction }),
      );
    } catch (err) {
      failed(err);
      throw err; // the sheet stays open to retry
    }
    refresh();
    setNoteKey(null);
  };
  const handleEditNote = async (note, { notes, reaction }) => {
    try {
      await sendJson(`/api/health/medical-care-logs?id=${encodeURIComponent(note.id)}`, "PATCH", { notes, reaction });
    } catch (err) {
      failed(err);
      throw err;
    }
    refresh();
  };
  const handleDeleteNote = async (note) => {
    try {
      await sendJson(`/api/health/medical-care-logs?id=${encodeURIComponent(note.id)}`, "DELETE");
    } catch (err) {
      failed(err);
      throw err;
    }
    refresh();
  };

  return (
    <Modal visible={!!item} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: COLORS.cream, paddingTop: sheetTop }}>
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
            <Text style={{ fontSize: 13, fontWeight: "700", color: C.terracotta }}>
              {t("health.routineMeds.historyTitle")}
            </Text>
            <Text style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown }}>{item?.name}</Text>
            {item ? (
              <Text style={{ fontSize: 13, color: C.mutedBrown, marginTop: 2 }}>
                {[item.dose, typeLabel(t, item.type)].filter(Boolean).join(" · ")}
              </Text>
            ) : null}
          </View>
          <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel={t("common.close")}>
            <X size={24} color={C.warmBrown} />
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 + insets.bottom }}>
          {logsQ.isLoading ? (
            <ActivityIndicator color={C.coral} style={{ marginTop: 30 }} />
          ) : logsQ.isError ? (
            <Text style={{ fontSize: 14, color: C.mutedBrown, textAlign: "center", paddingVertical: 30 }}>
              {t("health.routineMeds.loadError")}
            </Text>
          ) : history.entries.length === 0 ? (
            <Text style={{ fontSize: 14, color: C.mutedBrown, textAlign: "center", paddingVertical: 30 }}>
              {t("health.routineMeds.emptyHistory")}
            </Text>
          ) : (
            <>
              <Text style={{ fontSize: 13, color: C.mutedBrown, marginBottom: 12 }}>
                {t("health.routineMeds.countsLine", history.counts)}
                {history.counts.issues > 0
                  ? ` · ${t("health.routineMeds.issuesCount", { count: history.counts.issues })}`
                  : ""}
              </Text>
              {history.entries.map((entry) => (
                <View
                  key={entry.key}
                  testID={`dose-entry-${entry.key}`}
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 12,
                    padding: 14,
                    marginBottom: 10,
                    borderWidth: 1,
                    borderColor: C.peach,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ flex: 1, fontSize: 14, fontWeight: "700", color: C.warmBrown }}>
                      {entry.status === "skipped"
                        ? formatLocalDate(entry.at)
                        : `${formatLocalDate(entry.at)} · ${formatLocalTime(entry.at)}`}
                    </Text>
                    <View
                      style={{
                        backgroundColor: (STATUS_COLOR[entry.status] || C.mutedBrown) + "20",
                        borderRadius: 6,
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                      }}
                    >
                      <Text style={{ fontSize: 11, fontWeight: "700", color: STATUS_COLOR[entry.status] || C.mutedBrown }}>
                        {t(`health.routineMeds.status.${entry.status}`)}
                      </Text>
                    </View>
                  </View>
                  {entry.dose ? (
                    <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 4 }}>{entry.dose}</Text>
                  ) : null}
                  <LoggedByLine name={entry.loggedBy} />
                  {canEdit && statusOpenKey === entry.key ? (
                    <View testID={`dose-status-options-${entry.key}`} style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                      {EDIT_STATUSES.map((status) => {
                        const on = status === entry.status || (status === "given" && entry.status === "completed");
                        return (
                          <TouchableOpacity
                            key={status}
                            testID={`dose-status-${entry.key}-${status}`}
                            onPress={() => changeStatus(entry, status)}
                            disabled={savingKey != null}
                            accessibilityRole="button"
                            accessibilityState={{ selected: on, disabled: savingKey != null }}
                            style={{
                              borderRadius: 999,
                              paddingHorizontal: 12,
                              paddingVertical: 8,
                              minHeight: 36,
                              justifyContent: "center",
                              borderWidth: 1,
                              borderColor: on ? C.coral : C.peach,
                              backgroundColor: on ? C.coral + "1A" : C.card,
                            }}
                          >
                            <Text style={{ fontSize: 13, fontWeight: "700", color: on ? C.coral : C.warmBrown }}>
                              {t(`health.routineMeds.status.${status}`)}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  ) : null}
                  {entry.notes.map((note, i) =>
                    note.text || note.reaction === "yes" ? (
                      <View key={note.id ?? `n${i}`} style={{ marginTop: 6 }}>
                        {note.text ? (
                          <Text style={{ fontSize: 13, color: C.warmBrown }}>
                            {t("health.routineMeds.noteLabel", { text: note.text })}
                          </Text>
                        ) : null}
                        {note.reaction === "yes" ? (
                          <Text style={{ fontSize: 12, color: C.coral, fontWeight: "700" }}>
                            {t("health.routineMeds.reaction")}
                          </Text>
                        ) : null}
                      </View>
                    ) : null,
                  )}
                  {canEdit ? (
                    <View style={{ flexDirection: "row", gap: 16, marginTop: 10, flexWrap: "wrap" }}>
                      {entry.status !== "note_only" ? (
                        <TouchableOpacity
                          testID={`dose-change-${entry.key}`}
                          onPress={() => setStatusOpenKey(statusOpenKey === entry.key ? null : entry.key)}
                          accessibilityRole="button"
                          accessibilityLabel={t("health.routineMeds.changeStatusA11y", { date: formatLocalDate(entry.at) })}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Text style={{ fontSize: 13, fontWeight: "700", color: C.terracotta }}>
                            {t("health.routineMeds.changeStatus")}
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                      <TouchableOpacity
                        testID={`dose-note-${entry.key}`}
                        onPress={() => setNoteKey(entry.key)}
                        accessibilityRole="button"
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Text style={{ fontSize: 13, fontWeight: "700", color: C.terracotta }}>
                          {entry.notes.some((n) => n.id != null && (n.text || n.reaction === "yes"))
                            ? t("health.routineMeds.editNotes", {
                                count: entry.notes.filter((n) => n.text || n.reaction === "yes").length,
                              })
                            : t("health.routineMeds.addNote")}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  ) : null}
                  {savingKey === entry.key ? <ActivityIndicator color={C.coral} style={{ marginTop: 8 }} /> : null}
                </View>
              ))}
            </>
          )}
        </ScrollView>
        {/* Add / edit / delete a note on one dose (the same sheet as "Add a note" in Today). */}
        <MedicalCareIssueModal
          visible={!!noteDose}
          reminder={noteDose}
          followUp
          onEditNote={handleEditNote}
          onDeleteNote={handleDeleteNote}
          onClose={() => setNoteKey(null)}
          onSubmit={handleAddNote}
        />
      </View>
    </Modal>
  );
}

export default function RoutineMedsSection({ petId, style }) {
  const { t } = useTranslation();
  const itemsQ = useRoutineMeds(petId);
  const items = itemsQ.data || [];
  const dismissalsQ = usePetDismissals(petId, items.length > 0);
  const dismissals = dismissalsQ.data || [];
  const [open, setOpen] = useState(null);

  if (!items.length) return null;
  const current = items.filter((item) => !item.ended);
  const past = items.filter((item) => item.ended);
  return (
    <View style={style} testID="routine-meds-section">
      {current.length ? (
        <>
          <Text style={{ fontSize: 13, fontWeight: "800", color: C.terracotta, marginBottom: 2 }}>
            {t("health.routineMeds.sectionTitle")}
          </Text>
          <Text style={{ fontSize: 12, color: C.mutedBrown, marginBottom: 10 }}>
            {t("health.routineMeds.sectionHint")}
          </Text>
        </>
      ) : null}
      {current.map((item) => (
        <RoutineMedRow key={item.key} item={item} petId={petId} dismissals={dismissals} onOpen={setOpen} />
      ))}
      {past.length ? (
        <View testID="routine-meds-past" style={{ marginTop: current.length ? 10 : 0 }}>
          <Text style={{ fontSize: 13, fontWeight: "800", color: C.terracotta, marginBottom: 2 }}>
            {t("health.routineMeds.pastTitle")}
          </Text>
          <Text style={{ fontSize: 12, color: C.mutedBrown, marginBottom: 10 }}>{t("health.routineMeds.pastHint")}</Text>
          {past.map((item) => (
            <RoutineMedRow key={item.key} item={item} petId={petId} dismissals={dismissals} onOpen={setOpen} />
          ))}
        </View>
      ) : null}
      {open ? (
        <DoseHistorySheet item={open} petId={petId} dismissals={dismissals} onClose={() => setOpen(null)} />
      ) : null}
    </View>
  );
}
