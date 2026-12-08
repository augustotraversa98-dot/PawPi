import React, { useCallback, useEffect, useState } from "react";
import { Modal, View, Text, TouchableOpacity, FlatList, ActivityIndicator } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { X, Plus, Pencil, Trash2, RotateCcw, History } from "lucide-react-native";
import { usePageSheetTopInset } from "@/hooks/useSheetInsets";
import { COLORS, TYPE, SPACING, MATERIALS } from "@/constants/theme";
import { ErrorState } from "@/components/ui";
import { formatDisplayDate, toValidDate } from "@/utils/canonicalDateTime";
import { memberDisplayName } from "@/utils/sharingLabels";

// Who added, edited and removed each part of the pet's clinical history (GET /api/vet-record/changes, migration 0176),
// newest first. Read-only. Names the person ("You", a family member's name, "Former member"), the clinic, or the shared
// link; what kind of record and which one; which fields changed (never the old or new values); and when.

export const recordChangesKey = (petId) => ["vet-record-changes", petId];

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

const whenLabel = (iso) => {
  const d = toValidDate(iso);
  if (!d) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${formatDisplayDate(d)} · ${hh}:${mm}`;
};

export function RecordChangesModal({ visible, onClose, petId, petName }) {
  const insets = useSafeAreaInsets();
  const sheetTop = usePageSheetTopInset();
  const { t } = useTranslation();

  const fetchPage = useCallback(
    async (before) => {
      const qs = new URLSearchParams({ petId: String(petId), limit: "50" });
      if (before) qs.set("before", String(before));
      const res = await fetch(`/api/vet-record/changes?${qs.toString()}`);
      if (!res.ok) throw new Error("Failed to fetch the change history");
      return res.json();
    },
    [petId],
  );
  // The newest page through the query cache; older pages are added below it as the list is scrolled.
  const q = useQuery({
    queryKey: recordChangesKey(petId),
    queryFn: () => fetchPage(null),
    enabled: visible && petId != null,
    refetchOnMount: "always",
  });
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
    const fields = item.action === "edited" ? changedFieldsLine(t, item.changedFields) : null;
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
          {fields ? (
            <Text style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 2 }}>{fields}</Text>
          ) : null}
          <Text style={{ fontSize: 11, color: COLORS.mutedBrown, marginTop: 4 }}>{whenLabel(item.createdAt)}</Text>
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

        {q.isLoading ? (
          <ActivityIndicator style={{ marginTop: 40 }} color={COLORS.coral} />
        ) : q.isError ? (
          <View style={{ padding: 20 }}>
            <ErrorState onRetry={() => q.refetch()} />
          </View>
        ) : (
          <FlatList
            data={changes}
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
                  {t(available ? "health.vetRecord.changes.empty" : "health.vetRecord.changes.unavailable")}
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
