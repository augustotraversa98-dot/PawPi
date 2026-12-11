import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from "react-native";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { X, Check, Bell, Stethoscope } from "lucide-react-native";
import { useRouter } from "expo-router";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { formatDisplayDate } from "@/utils/canonicalDateTime";
import { nextStepFor, reminderRoutine } from "@/utils/documentNextSteps";
import useRoutinesStore from "@/store/routinesStore";

// AI-2 (night-run 2026-08-18d): the REVIEW SHEET. After a document is read by Claude vision
// (AI-1), we show the PROPOSED records grouped by type. Each is pre-filled + editable; the owner
// includes or skips each and taps "Add" — NOTHING is written until they confirm. On confirm we
// create each accepted record through the EXISTING VR-B add routes (owner-OR-Editor gate + 0120
// attribution apply server-side), append a "Digitized from uploaded document" source marker, and
// invalidate the Medical-history queries so the new rows appear. The uploaded file stays in
// Documents (downloadable) regardless. EN+ES.
//
// Next steps (utils/documentNextSteps): under a still-valid vaccine, "Remind me before it's due"; under a medication with a
// clear daily frequency, "Remind me to give it". Both are on by default and are created with the same "Add" tap, so the
// owner never makes a second trip. An expired vaccine offers "Find a vet" instead.

// Each group maps a proposal key to its owner add route, the fields to show (in order), the
// query key to refresh, and which field carries the source marker. Field values arrive already
// in the exact shape the route accepts (AI-1 normalized them to route params).
const GROUPS = [
  {
    key: "vaccinations",
    endpoint: "/api/pet-vaccinations",
    invalidate: "pet-vaccinations",
    markerField: "notes",
    fields: [
      ["name", "fName"],
      ["dateGiven", "fDateGiven"],
      ["expiresOn", "fExpiresOn"],
      ["clinicName", "fClinic"],
      ["notes", "fNotes"],
    ],
  },
  {
    key: "medications",
    endpoint: "/api/health/medications",
    invalidate: "pet-medications",
    markerField: "notes",
    fields: [
      ["name", "fName"],
      ["dose", "fDose"],
      ["frequency", "fFrequency"],
      ["prescribedBy", "fPrescribedBy"],
      ["startDate", "fStartDate"],
      ["notes", "fNotes"],
    ],
  },
  {
    key: "surgeries",
    endpoint: "/api/vet-record/surgeries",
    invalidate: "vet-record-surgeries",
    markerField: "notes",
    requiredDate: "surgeryDate",
    fields: [
      ["procedure", "fProcedure"],
      ["surgeryDate", "fDate"],
      ["surgeon", "fSurgeon"],
      ["clinic", "fClinic"],
      ["notes", "fNotes"],
    ],
  },
  {
    key: "labResults",
    endpoint: "/api/vet-record/lab-results",
    invalidate: "vet-record-lab-results",
    markerField: "notes",
    requiredDate: "testDate",
    fields: [
      ["testName", "fTestName"],
      ["testDate", "fDate"],
      ["results", "fResults"],
      ["orderedBy", "fOrderedBy"],
      ["notes", "fNotes"],
    ],
  },
  {
    key: "allergies",
    endpoint: "/api/vet-record/allergies",
    invalidate: "vet-record-allergies",
    markerField: "notes",
    fields: [
      ["allergen", "fAllergen"],
      ["severity", "fSeverity"],
      ["reaction", "fReaction"],
      ["diagnosedDate", "fDiagnosedDate"],
      ["notes", "fNotes"],
    ],
  },
  {
    key: "conditions",
    endpoint: "/api/vet-record/conditions",
    invalidate: "vet-record-conditions",
    markerField: "notes",
    fields: [
      ["condition", "fCondition"],
      ["status", "fStatus"],
      ["diagnosedDate", "fDiagnosedDate"],
      ["notes", "fNotes"],
    ],
  },
  {
    key: "visitNotes",
    endpoint: "/api/vet-record/notes",
    invalidate: "vet-record-notes",
    markerField: "note",
    requiredDate: "noteDate",
    fields: [
      ["vetName", "fVetName"],
      ["noteDate", "fDate"],
      ["note", "fNote"],
    ],
  },
];

const GROUP_BY_KEY = Object.fromEntries(GROUPS.map((g) => [g.key, g]));

// Flatten the proposal into an editable, ordered item list (one entry per proposed row).
function flatten(records = {}) {
  const items = [];
  for (const g of GROUPS) {
    const rows = Array.isArray(records[g.key]) ? records[g.key] : [];
    rows.forEach((row, i) => {
      const values = {};
      g.fields.forEach(([k]) => {
        values[k] = row?.[k] == null ? "" : String(row[k]);
      });
      items.push({ id: `${g.key}-${i}`, groupKey: g.key, included: true, values });
    });
  }
  return items;
}

export function ReviewProposalModal({ visible, proposal, petId, onClose, onApplied }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const initial = useMemo(() => flatten(proposal?.records), [proposal]);
  const [items, setItems] = useState(initial);
  const [applying, setApplying] = useState(false);
  // itemId → false when the owner switched a suggested reminder off (on by default).
  const [declined, setDeclined] = useState({});
  const router = useRouter();
  const today = getLocalPostDateString();

  useEffect(() => {
    setItems(initial);
    setDeclined({});
  }, [initial]);

  const rv = (k, opts) => t(`health.vetRecord.review.${k}`, opts);

  const includedCount = items.filter((i) => i.included).length;

  const setValue = (id, key, val) =>
    setItems((prev) =>
      prev.map((it) =>
        it.id === id ? { ...it, values: { ...it.values, [key]: val } } : it,
      ),
    );
  const findVet = () => {
    onClose?.();
    router.push({ pathname: "/service/discover", params: { q: rv("vetSearch"), all: "1" } });
  };

  const toggle = (id) =>
    setItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, included: !it.included } : it)),
    );

  const applyOne = async (item) => {
    const g = GROUP_BY_KEY[item.groupKey];
    const body = { petId };
    g.fields.forEach(([k]) => {
      const v = (item.values[k] ?? "").toString().trim();
      body[k] = v.length ? v : null;
    });
    // Routes that need a date (surgery/lab/note) reject a null — fall back to today so a proposal
    // with a missing date still applies rather than 400ing.
    if (g.requiredDate && !body[g.requiredDate]) {
      body[g.requiredDate] = getLocalPostDateString();
    }
    // Source marker so the row reads as digitized-from-a-document, without clobbering owner notes.
    const marker = rv("sourceMarker");
    const existing = body[g.markerField];
    body[g.markerField] = existing ? `${existing} · ${marker}` : marker;

    const res = await fetch(g.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e.error || "apply-failed");
    }
  };

  const handleApply = async () => {
    const chosen = items.filter((i) => i.included);
    if (!chosen.length || applying || !petId) return;
    setApplying(true);
    const touched = new Set();
    let failed = 0;
    for (const item of chosen) {
      try {
        await applyOne(item);
        touched.add(GROUP_BY_KEY[item.groupKey].invalidate);
      } catch {
        failed += 1;
        continue; // its reminder waits for the record
      }
      if (declined[item.id]) continue;
      const routine = reminderRoutine(item.groupKey, item.values, { petId, today });
      if (!routine) continue;
      try {
        await useRoutinesStore.getState().addRoutine(routine);
      } catch {
        failed += 1;
      }
    }
    // Refresh every touched history query + the summary counts so the new rows appear.
    touched.add("vet-record-summary");
    touched.forEach((key) =>
      queryClient.invalidateQueries({ queryKey: [key, petId] }),
    );
    setApplying(false);
    if (failed > 0) {
      Alert.alert(t("health.vetRecord.errorTitle"), rv("applyError"));
    }
    onApplied?.();
    onClose?.();
  };

  // The suggestion under one proposed record (see utils/documentNextSteps), or nothing.
  const renderNextStep = (item) => {
    const step = nextStepFor(item.groupKey, item.values, today);
    if (!step || !item.included) return null;
    if (step.kind === "expired") {
      return (
        <TouchableOpacity
          testID={`find-vet-${item.id}`}
          onPress={findVet}
          accessibilityRole="button"
          style={stepRowStyle}
        >
          <Stethoscope size={16} color={COLORS.coral} />
          <Text style={stepTextStyle}>
            {rv("stepExpired", { date: formatDisplayDate(step.date) })}{" "}
            <Text style={{ color: COLORS.coral, fontWeight: "800" }}>{rv("stepFindVet")}</Text>
          </Text>
        </TouchableOpacity>
      );
    }
    const on = !declined[item.id];
    const label =
      item.groupKey === "vaccinations"
        ? rv("stepRemindVaccine", { date: formatDisplayDate(step.date) })
        : rv("stepRemindMedication", { times: step.times.join(" · ") });
    return (
      <TouchableOpacity
        testID={`remind-${item.id}`}
        onPress={() => setDeclined((prev) => ({ ...prev, [item.id]: on }))}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on }}
        style={stepRowStyle}
      >
        <View
          style={{
            width: 20,
            height: 20,
            borderRadius: 6,
            borderWidth: 1.5,
            borderColor: on ? COLORS.coral : MATERIALS.hairline,
            backgroundColor: on ? COLORS.coral : "transparent",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {on ? <Check size={13} color="#FFF" /> : null}
        </View>
        <Bell size={16} color={on ? COLORS.coral : COLORS.mutedBrown} />
        <Text style={stepTextStyle}>{label}</Text>
      </TouchableOpacity>
    );
  };

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onClose}
      variant="sheet"
      backgroundColor={COLORS.cream}
      contentContainerStyle={{ padding: 20, paddingBottom: 40 }}
      header={(
        <>
          <View
            style={{
              paddingTop: 6,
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
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={t("health.vetRecord.close")}
              hitSlop={{ top: 11, bottom: 11, left: 11, right: 11 }}
            >
              <X size={22} color={COLORS.mutedBrown} />
            </TouchableOpacity>
            <Text style={[TYPE.headline, { fontWeight: "800", color: COLORS.warmBrown }]}>
              {rv("title")}
            </Text>
            <View style={{ width: 22 }} />
          </View>
        </>
      )}
      footer={(
        <>
          {/* Footer actions */}
          <View
            style={{
              padding: 16,
              paddingBottom: 0,
              borderTopWidth: 1,
              borderTopColor: MATERIALS.hairline,
              backgroundColor: MATERIALS.surface,
              gap: 10,
            }}
          >
            <TouchableOpacity
              testID="apply-records"
              onPress={handleApply}
              disabled={includedCount === 0 || applying}
              accessibilityRole="button"
              accessibilityState={{ disabled: includedCount === 0 || applying, busy: applying }}
              style={{
                backgroundColor: includedCount > 0 ? COLORS.coral : MATERIALS.surfaceSunken,
                borderRadius: RADIUS.control,
                height: 52,
                flexDirection: "row",
                justifyContent: "center",
                alignItems: "center",
                gap: 8,
              }}
            >
              {applying ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text
                  style={[
                    TYPE.headline,
                    {
                      fontWeight: "800",
                      color: includedCount > 0 ? "#FFF" : COLORS.mutedBrown,
                    },
                  ]}
                >
                  {includedCount > 0
                    ? rv("addCount", { count: includedCount })
                    : rv("addNone")}
                </Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              onPress={onClose}
              disabled={applying}
              accessibilityRole="button"
              style={{ alignItems: "center", justifyContent: "center", minHeight: 44 }}
            >
              <Text style={{ fontSize: 14, fontWeight: "700", color: COLORS.mutedBrown }}>
                {rv("notNow")}
              </Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    >
        <Text style={[TYPE.body, { color: COLORS.mutedBrown, marginBottom: 12 }]}>
          {rv("subtitle")}
        </Text>

        {GROUPS.map((g) => {
          const groupItems = items.filter((it) => it.groupKey === g.key);
          if (!groupItems.length) return null;
          return (
            <View key={g.key} style={{ marginBottom: SPACING.xl }}>
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "800",
                  color: COLORS.warmBrown,
                  marginBottom: 10,
                  textTransform: "uppercase",
                  letterSpacing: 0.4,
                }}
              >
                {rv(`group${g.key.charAt(0).toUpperCase()}${g.key.slice(1)}`)}
              </Text>

              {groupItems.map((item) => (
                <View
                  key={item.id}
                  testID={`proposed-${item.id}`}
                  style={{
                    backgroundColor: "#FFF",
                    borderRadius: RADIUS.control,
                    padding: 14,
                    marginBottom: 12,
                    borderWidth: 1.5,
                    borderColor: item.included ? COLORS.coral : MATERIALS.hairline,
                    opacity: item.included ? 1 : 0.6,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "flex-end",
                      marginBottom: 6,
                    }}
                  >
                    <TouchableOpacity
                      testID={`toggle-${item.id}`}
                      onPress={() => toggle(item.id)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: !!item.included }}
                      hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        paddingVertical: 4,
                        paddingHorizontal: 10,
                        borderRadius: 14,
                        backgroundColor: item.included
                          ? COLORS.coral + "18"
                          : MATERIALS.surfaceSunken,
                      }}
                    >
                      {item.included ? (
                        <Check size={14} color={COLORS.coral} />
                      ) : null}
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: "700",
                          color: item.included ? COLORS.coral : COLORS.mutedBrown,
                        }}
                      >
                        {item.included ? rv("include") : rv("skip")}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {g.fields.map(([key, labelKey]) => (
                    <View key={key} style={{ marginBottom: 10 }}>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: "700",
                          color: COLORS.mutedBrown,
                          marginBottom: 4,
                        }}
                      >
                        {rv(labelKey)}
                      </Text>
                      <TextInput
                        accessibilityLabel={rv(labelKey)}
                        value={item.values[key]}
                        onChangeText={(txt) => setValue(item.id, key, txt)}
                        editable={item.included}
                        placeholder={rv(labelKey)}
                        placeholderTextColor={COLORS.mutedBrown}
                        style={{
                          backgroundColor: MATERIALS.surfaceSunken,
                          borderRadius: 12,
                          paddingHorizontal: 12,
                          paddingVertical: 10,
                          fontSize: 14,
                          color: COLORS.warmBrown,
                        }}
                      />
                    </View>
                  ))}

                  {renderNextStep(item)}
                </View>
              ))}
            </View>
          );
        })}
    </KeyboardSafeSheet>
  );
}

export default ReviewProposalModal;

const stepRowStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 8,
  marginTop: 4,
  paddingTop: 10,
  borderTopWidth: 1,
  borderTopColor: MATERIALS.hairline,
  minHeight: 44,
};
const stepTextStyle = { flex: 1, fontSize: 13, fontWeight: "700", color: COLORS.warmBrown, lineHeight: 18 };
