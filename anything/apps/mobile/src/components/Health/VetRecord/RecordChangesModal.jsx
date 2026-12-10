import React, { useCallback, useEffect, useState } from "react";
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  ScrollView,
  ActivityIndicator,
  Alert,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { X, Plus, Pencil, Trash2, RotateCcw, History, Search, Undo2 } from "lucide-react-native";
import { usePageSheetTopInset } from "@/hooks/useSheetInsets";
import { COLORS, TYPE, SPACING, MATERIALS } from "@/constants/theme";
import { ErrorState } from "@/components/ui";
import { formatDisplayDate, toValidDate } from "@/utils/canonicalDateTime";
import { memberDisplayName } from "@/utils/sharingLabels";

// Who added, edited and removed each part of the pet's clinical history (GET /api/vet-record/changes, migration 0176),
// newest first. Names the person ("You", a family member's name, "Former member"), the clinic, or the shared link; what
// kind of record and which one; what an edit changed, from what to what ("Ordered by: Dra. Reyes → Dra. Reyes Maria",
// 0180; older entries name the fields only); and when. Search and filters by kind of record, and an edit can be
// reverted (POST /api/vet-record/changes/revert), which the database refuses when the entry changed again since.

// Every list of the pet (any search or filter) starts with this, so invalidating it refreshes them all.
export const recordChangesKey = (petId) => ["vet-record-changes", petId];

// The kinds of record the list can be narrowed to, in the order the Historia clínica shows them.
const TYPE_FILTERS = [
  "vaccination",
  "medication",
  "allergy",
  "condition",
  "surgery",
  "lab_result",
  "vet_note",
  "document",
  "medical_profile",
];

const ACTION_ICON = { added: Plus, edited: Pencil, removed: Trash2, restored: RotateCcw };

// Column → a word the owner knows. Anything not listed is shown with spaces instead of underscores.
const FIELD_KEYS = {
  allergen: "allergen",
  severity: "severity",
  reaction: "reaction",
  diagnosed_date: "diagnosedDate",
  notes: "notes",
  condition: "condition",
  status: "status",
  procedure: "procedure",
  surgery_date: "date",
  test_date: "date",
  note_date: "date",
  date_given: "date",
  surgeon: "surgeon",
  clinic: "clinic",
  clinic_name: "clinic",
  complications: "complications",
  recovery: "recovery",
  test_name: "name",
  name: "name",
  results: "results",
  ordered_by: "orderedBy",
  note: "note",
  vet_name: "vetName",
  dose: "dose",
  frequency: "frequency",
  start_date: "startDate",
  end_date: "endDate",
  expires_on: "expiresOn",
  reminder_enabled: "reminder",
  lot: "lot",
  prescribed_by: "prescribedBy",
  document_type: "documentType",
  category: "category",
  document_date: "date",
  file_url: "file",
  microchip_id: "microchip",
  spayed_neutered_status: "spayNeuter",
  spayed_neutered_date: "spayNeuter",
  primary_vet_name: "usualVet",
  primary_clinic_name: "usualVet",
  vet_phone: "usualVet",
  vet_email: "usualVet",
  emergency_contact_name: "emergencyContact",
  emergency_contact_phone: "emergencyContact",
  insurance_provider: "insurance",
  insurance_policy_number: "insurance",
  medical_notes: "medicalNotes",
  appointment_id: "visit",
};

export function changeWho(t, c) {
  if (c.byMe) return t("health.vetRecord.changes.you");
  if (c.actorKind === "vet") return c.providerName || t("health.vetRecord.changes.aClinic");
  if (c.actorKind === "shared_link") {
    return memberDisplayName(t, c.linkAuthorName) || t("health.vetRecord.changes.someoneWithLink");
  }
  if (c.actorKind === "system") return t("health.vetRecord.changes.automatic");
  if (c.actorGone) return t("sharedDog.formerMember");
  return (
    memberDisplayName(t, c.actorName) ||
    t(c.actorKind === "owner" ? "health.vetRecord.changes.theOwner" : "health.vetRecord.changes.aFamilyMember")
  );
}

export function changeLine(t, c) {
  const type = t(`health.vetRecord.changes.type.${c.recordType}`, { defaultValue: c.recordType });
  const what = c.recordLabel ? t("health.vetRecord.changes.whatNamed", { type, label: c.recordLabel }) : type;
  // "You" gets its own sentence: Spanish conjugates the verb ("Agregaste", not "Vos agregó").
  if (c.byMe) return t(`health.vetRecord.changes.actionYou.${c.action}`, { what });
  return t(`health.vetRecord.changes.action.${c.action}`, { who: changeWho(t, c), what });
}

export function changedFieldsLine(t, fields) {
  if (!Array.isArray(fields) || fields.length === 0) return null;
  const words = [];
  for (const f of fields) {
    const key = FIELD_KEYS[f];
    const word = key
      ? t(`health.vetRecord.changes.field.${key}`, { defaultValue: f.replace(/_/g, " ") })
      : f.replace(/_/g, " ");
    if (!words.includes(word)) words.push(word);
  }
  return t("health.vetRecord.changes.changedFields", { fields: words.join(", ") });
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}(T00:00:00(\.0+)?(Z|[+-]00:?00)?)?$/;

/** One value as the owner reads it: a date as a date, yes/no, "empty" for nothing, long text cut short. */
export function changeValueText(t, v) {
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) {
    return t("health.vetRecord.changes.emptyValue");
  }
  if (typeof v === "boolean") return t(v ? "health.vetRecord.changes.yes" : "health.vetRecord.changes.no");
  if (typeof v === "string" && DATE_ONLY.test(v)) {
    const shown = formatDisplayDate(v.slice(0, 10));
    if (shown) return shown;
  }
  const text = typeof v === "object" ? JSON.stringify(v) : String(v);
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 80 ? `${flat.slice(0, 79)}…` : flat;
}

const fieldWord = (t, f) => {
  const key = FIELD_KEYS[f];
  return key
    ? t(`health.vetRecord.changes.field.${key}`, { defaultValue: f.replace(/_/g, " ") })
    : f.replace(/_/g, " ");
};

/**
 * An edit as "field: old → new" lines (0180). Fields whose values were not kept (an entry older than 0180, or a value
 * too long to copy) come back in `rest`, for the "Changed: …" line.
 */
export function changedValueLines(t, fields, values) {
  const lines = [];
  const rest = [];
  for (const f of Array.isArray(fields) ? fields : []) {
    const v = values && typeof values === "object" ? values[f] : null;
    if (v && Object.prototype.hasOwnProperty.call(v, "old") && Object.prototype.hasOwnProperty.call(v, "new")) {
      const word = fieldWord(t, f);
      lines.push({
        field: f,
        text: t("health.vetRecord.changes.valueLine", {
          field: word.charAt(0).toUpperCase() + word.slice(1),
          from: changeValueText(t, v.old),
          to: changeValueText(t, v.new),
        }),
      });
    } else {
      rest.push(f);
    }
  }
  return { lines, rest };
}

const REVERT_ERRORS = {
  changed_since: "health.vetRecord.changes.revertChangedSince",
  vet_entry: "health.vetRecord.changes.revertVetEntry",
  record_gone: "health.vetRecord.changes.revertGone",
};

const whenLabel = (iso) => {
  const d = toValidDate(iso);
  if (!d) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${formatDisplayDate(d)} · ${hh}:${mm}`;
};

export function RecordChangesModal({ visible, onClose, petId, petName, onReverted }) {
  const insets = useSafeAreaInsets();
  const sheetTop = usePageSheetTopInset();
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  // Search (words in the entry's name or in what an edit changed) and one kind of record. The words wait a moment
  // after the last key so each letter does not fetch.
  const [search, setSearch] = useState("");
  const [q2, setQ2] = useState("");
  const [type, setType] = useState(null);
  useEffect(() => {
    const id = setTimeout(() => setQ2(search.trim()), 300);
    return () => clearTimeout(id);
  }, [search]);
  const filtered = !!q2 || !!type;

  const fetchPage = useCallback(
    async (before) => {
      const qs = new URLSearchParams({ petId: String(petId), limit: "50" });
      if (before) qs.set("before", String(before));
      if (type) qs.set("type", type);
      if (q2) qs.set("q", q2);
      const res = await fetch(`/api/vet-record/changes?${qs.toString()}`);
      if (!res.ok) throw new Error("Failed to fetch the change history");
      return res.json();
    },
    [petId, type, q2],
  );
  // The newest page through the query cache; older pages are added below it as the list is scrolled.
  const q = useQuery({
    queryKey: [...recordChangesKey(petId), { type, q: q2 }],
    queryFn: () => fetchPage(null),
    enabled: visible && petId != null,
    refetchOnMount: "always",
  });

  const [reverting, setReverting] = useState(null);
  const revert = async (item) => {
    setReverting(item.id);
    try {
      const res = await fetch("/api/vet-record/changes/revert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changeId: item.id }),
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        Alert.alert(
          t("health.vetRecord.changes.revertFailedTitle"),
          t(REVERT_ERRORS[e.code] || "health.vetRecord.changes.revertFailed"),
        );
        return;
      }
      queryClient.invalidateQueries({ queryKey: recordChangesKey(petId) });
      onReverted?.(item);
    } catch {
      Alert.alert(t("health.vetRecord.changes.revertFailedTitle"), t("health.vetRecord.changes.revertFailed"));
    } finally {
      setReverting(null);
    }
  };
  const confirmRevert = (item) => {
    const { lines } = changedValueLines(t, item.changedFields, item.changedValues);
    // Undo reads backwards: each field goes from what it is now back to what it was.
    const undo = (item.changedFields || [])
      .map((f) => {
        const v = item.changedValues?.[f];
        if (!v) return null;
        const word = fieldWord(t, f);
        return t("health.vetRecord.changes.valueLine", {
          field: word.charAt(0).toUpperCase() + word.slice(1),
          from: changeValueText(t, v.new),
          to: changeValueText(t, v.old),
        });
      })
      .filter(Boolean);
    Alert.alert(
      t("health.vetRecord.changes.revertTitle"),
      [t("health.vetRecord.changes.revertBody"), ...(undo.length ? undo : lines.map((l) => l.text))].join("\n"),
      [
        { text: t("health.vetRecord.cancel"), style: "cancel" },
        { text: t("health.vetRecord.changes.revert"), onPress: () => revert(item) },
      ],
    );
  };
  const [older, setOlder] = useState({ changes: [], nextBefore: undefined, loading: false });
  // A fresh first page starts the list again.
  useEffect(() => {
    setOlder({ changes: [], nextBefore: undefined, loading: false });
  }, [q.data]);
  const nextBefore = older.nextBefore === undefined ? q.data?.nextBefore : older.nextBefore;
  const loadOlder = async () => {
    if (!nextBefore || older.loading) return;
    setOlder((o) => ({ ...o, loading: true }));
    try {
      const page = await fetchPage(nextBefore);
      setOlder((o) => ({
        changes: [...o.changes, ...(page?.changes || [])],
        nextBefore: page?.nextBefore ?? null,
        loading: false,
      }));
    } catch {
      setOlder((o) => ({ ...o, loading: false }));
    }
  };

  const changes = [...(q.data?.changes || []), ...older.changes];
  const available = q.data?.available !== false;

  const renderItem = ({ item }) => {
    const Icon = ACTION_ICON[item.action] || Pencil;
    const edited = item.action === "edited";
    const { lines, rest } = edited ? changedValueLines(t, item.changedFields, item.changedValues) : { lines: [], rest: [] };
    const fields = edited ? changedFieldsLine(t, rest) : null;
    return (
      <View
        testID={`record-change-${item.id}`}
        style={{
          flexDirection: "row",
          gap: 12,
          paddingVertical: 12,
          borderBottomWidth: 1,
          borderBottomColor: MATERIALS.hairline,
        }}
      >
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 15,
            backgroundColor: item.action === "removed" ? MATERIALS.surfaceSunken : COLORS.coral + "20",
            alignItems: "center",
            justifyContent: "center",
            marginTop: 2,
          }}
        >
          <Icon size={15} color={item.action === "removed" ? COLORS.mutedBrown : COLORS.coral} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 14, fontWeight: "700", color: COLORS.warmBrown }}>{changeLine(t, item)}</Text>
          {lines.map((l) => (
            <Text
              key={l.field}
              testID={`record-change-${item.id}-${l.field}`}
              style={{ fontSize: 12, color: COLORS.warmBrown, marginTop: 2, lineHeight: 17 }}
            >
              {l.text}
            </Text>
          ))}
          {fields ? (
            <Text style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 2 }}>{fields}</Text>
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 4 }}>
            <Text style={{ fontSize: 11, color: COLORS.mutedBrown }}>{whenLabel(item.createdAt)}</Text>
            {item.revertable ? (
              <TouchableOpacity
                testID={`record-change-revert-${item.id}`}
                onPress={() => confirmRevert(item)}
                disabled={reverting != null}
                accessibilityRole="button"
                accessibilityLabel={t("health.vetRecord.changes.revertA11y", { what: changeLine(t, item) })}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 32, paddingHorizontal: 4 }}
              >
                {reverting === item.id ? (
                  <ActivityIndicator size="small" color={COLORS.coral} />
                ) : (
                  <Undo2 size={14} color={COLORS.coral} />
                )}
                <Text style={{ fontSize: 12, fontWeight: "700", color: COLORS.coral }}>
                  {t("health.vetRecord.changes.revert")}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </View>
    );
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
        <View
          style={{
            paddingTop: sheetTop + 6,
            paddingHorizontal: 20,
            paddingBottom: 14,
            backgroundColor: MATERIALS.surface,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            borderBottomWidth: 1,
            borderBottomColor: MATERIALS.hairline,
          }}
        >
          <TouchableOpacity
            testID="record-changes-close"
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={t("health.vetRecord.close")}
            hitSlop={{ top: 11, bottom: 11, left: 11, right: 11 }}
          >
            <X size={22} color={COLORS.mutedBrown} />
          </TouchableOpacity>
          <Text style={[TYPE.headline, { fontWeight: "800", color: COLORS.warmBrown, flexShrink: 1 }]} numberOfLines={1}>
            {petName
              ? t("health.vetRecord.changes.titleFor", { name: petName })
              : t("health.vetRecord.changes.title")}
          </Text>
          <View style={{ width: 22 }} />
        </View>

        <View
          style={{
            paddingHorizontal: 20,
            paddingTop: 12,
            paddingBottom: 8,
            backgroundColor: COLORS.cream,
            borderBottomWidth: 1,
            borderBottomColor: MATERIALS.hairline,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              backgroundColor: MATERIALS.surface,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: MATERIALS.hairline,
              paddingHorizontal: 12,
              minHeight: 44,
            }}
          >
            <Search size={16} color={COLORS.mutedBrown} />
            <TextInput
              testID="record-changes-search"
              value={search}
              onChangeText={setSearch}
              placeholder={t("health.vetRecord.changes.searchPlaceholder")}
              placeholderTextColor={COLORS.mutedBrown}
              accessibilityLabel={t("health.vetRecord.changes.searchPlaceholder")}
              returnKeyType="search"
              autoCorrect={false}
              style={{ flex: 1, fontSize: 15, color: COLORS.warmBrown, paddingVertical: 10 }}
            />
            {search ? (
              <TouchableOpacity
                onPress={() => setSearch("")}
                accessibilityRole="button"
                accessibilityLabel={t("health.vetRecord.changes.clearSearch")}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <X size={16} color={COLORS.mutedBrown} />
              </TouchableOpacity>
            ) : null}
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 8, paddingTop: 10, paddingBottom: 2 }}
          >
            {[null, ...TYPE_FILTERS].map((k) => {
              const active = type === k;
              return (
                <TouchableOpacity
                  key={k || "all"}
                  testID={`record-changes-filter-${k || "all"}`}
                  onPress={() => setType(k)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active, checked: active }}
                  style={{
                    paddingHorizontal: 12,
                    minHeight: 34,
                    justifyContent: "center",
                    borderRadius: 17,
                    backgroundColor: active ? COLORS.coral : MATERIALS.surface,
                    borderWidth: 1,
                    borderColor: active ? COLORS.coral : MATERIALS.hairline,
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: "700", color: active ? "#FFF" : COLORS.mutedBrown }}>
                    {t(k ? `health.vetRecord.changes.filter.${k}` : "health.vetRecord.changes.filter.all")}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {q.isLoading ? (
          <ActivityIndicator style={{ marginTop: 40 }} color={COLORS.coral} />
        ) : q.isError ? (
          <View style={{ padding: 20 }}>
            <ErrorState onRetry={() => q.refetch()} />
          </View>
        ) : (
          <FlatList
            data={changes}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            keyExtractor={(c) => String(c.id)}
            renderItem={renderItem}
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40 + insets.bottom }}
            ListHeaderComponent={
              <Text style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 14, marginBottom: 4, lineHeight: 17 }}>
                {t("health.vetRecord.changes.intro")}
              </Text>
            }
            ListEmptyComponent={
              <View style={{ alignItems: "center", paddingVertical: SPACING.xl, gap: 8 }}>
                <History size={28} color={COLORS.mutedBrown} />
                <Text style={{ fontSize: 14, color: COLORS.mutedBrown, textAlign: "center" }}>
                  {t(
                    !available
                      ? "health.vetRecord.changes.unavailable"
                      : filtered
                        ? "health.vetRecord.changes.noMatches"
                        : "health.vetRecord.changes.empty",
                  )}
                </Text>
              </View>
            }
            onEndReached={loadOlder}
            onEndReachedThreshold={0.4}
            ListFooterComponent={
              older.loading ? <ActivityIndicator style={{ marginVertical: 16 }} color={COLORS.coral} /> : null
            }
          />
        )}
      </View>
    </Modal>
  );
}

export default RecordChangesModal;
