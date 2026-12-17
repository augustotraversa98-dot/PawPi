import React, { useRef, useState } from "react";
import { View, Text, Modal, ActivityIndicator, Alert } from "react-native";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, ChevronRight } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import { ReviewProposalModal } from "./ReviewProposalModal";
import { AiDocConsentScreen } from "./AiDocConsentScreen";
import { usePageSheetTopInset, useSafeInsetsOrZero } from "@/hooks/useSheetInsets";
import { useAuthStore } from "@/utils/auth/store";
import { getAiDocConsent, setAiDocConsent } from "@/utils/aiDocConsent";

// The documents PawPi has read and nobody has checked yet (0220). It appears in Medical history only when something
// is actually waiting — an empty inbox shows nothing at all, so the screen does not grow a permanent empty box.
//
// Why it exists: reading a document used to hand its proposal straight to a review sheet, which worked while the
// owner stood there watching ONE file go through. A new owner arrives with a stack, and mail arrives when nobody is
// looking. Both park what was read here, and this is where the owner gets through them.
//
// A document that arrived by MAIL (0221) is listed before it has been read: reading sends the file to Anthropic, and
// whether that is allowed is this person's answer (Apple 5.1.2(i)), which only the app knows. So a `pending` row is
// read when its owner opens it — asking the one-time permission first if they have never answered it.
//
// Nothing here writes a medical record: tapping a row opens the SAME review sheet, which creates each accepted
// record through the same add routes as before. This only marks the row as dealt with afterwards.

export function RecordInboxCard({ petId, onApplied }) {
  const { t } = useTranslation();
  // Android draws a pageSheet full-screen under the system bars (hooks/useSheetInsets).
  const sheetTop = usePageSheetTopInset();
  const insets = useSafeInsetsOrZero();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(null); // the row being reviewed, with its proposal
  const [opening, setOpening] = useState(null); // its id while it is being read / fetched
  const [askConsent, setAskConsent] = useState(false);
  const pendingRowRef = useRef(null);
  const userId = useAuthStore((s) => s.auth?.user?.id);

  const { data } = useQuery({
    queryKey: ["vet-record-imports"],
    queryFn: async () => {
      const response = await fetch("/api/vet-record/imports");
      if (!response.ok) throw new Error("Failed to fetch the documents waiting for review");
      return response.json();
    },
    enabled: !!petId,
  });

  // This dog's waiting documents, plus anything we could not match to a dog yet (forwarded mail).
  const waiting = (data?.imports ?? []).filter(
    (row) => row.pet_id == null || String(row.pet_id) === String(petId),
  );

  const answer = async (id, status) => {
    try {
      await fetch(`/api/vet-record/imports/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
    } finally {
      // Whatever the answer did, the list is stale: a failed PATCH leaves the row waiting, which is the honest state.
      queryClient.invalidateQueries({ queryKey: ["vet-record-imports"] });
    }
  };

  /** Have the server read a document that arrived but has not been read yet. Returns false when it could not be. */
  const readPending = async (row) => {
    const response = await fetch(`/api/vet-record/imports/${row.id}/read`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aiConsent: true }),
    });
    if (response.status === 503) {
      Alert.alert(t("health.vetRecord.addDoc.dormantTitle"), t("health.vetRecord.addDoc.dormant"));
      return false;
    }
    if (!response.ok) return false;
    const read = (await response.json().catch(() => ({})))?.import;
    queryClient.invalidateQueries({ queryKey: ["vet-record-imports"] });
    if (read?.status === "empty") {
      Alert.alert(t("health.vetRecord.addDoc.emptyTitle"), t("health.vetRecord.addDoc.empty"));
      return false;
    }
    return true;
  };

  // justAnswered: the person has just said yes on the permission screen, so their answer is already
  // in hand — asking the store again would race its write and put the screen up a second time.
  const openRow = async (row, justAnswered = false) => {
    // Never read without this person's answer: unanswered → the permission screen, off → the file stays as it is.
    if (row.status === "pending" && !justAnswered) {
      const consent = await getAiDocConsent(userId);
      if (consent !== "granted") {
        pendingRowRef.current = row;
        if (consent === "denied") {
          Alert.alert(t("health.vetRecord.inbox.readingOffTitle"), t("health.vetRecord.inbox.readingOff"));
          pendingRowRef.current = null;
          return;
        }
        setAskConsent(true);
        return;
      }
    }

    setOpening(row.id);
    try {
      if (row.status === "pending" && !(await readPending(row))) return;
      const response = await fetch(`/api/vet-record/imports/${row.id}`);
      if (!response.ok) throw new Error("not found");
      const body = await response.json();
      setOpen({ ...row, proposal: body?.import?.proposal ?? null });
    } catch {
      Alert.alert(t("health.vetRecord.errorTitle"), t("health.vetRecord.inbox.openError"));
    } finally {
      setOpening(null);
    }
  };

  const answerConsent = async (allowed) => {
    const row = pendingRowRef.current;
    pendingRowRef.current = null;
    setAskConsent(false);
    await setAiDocConsent(userId, allowed);
    if (allowed && row) await openRow({ ...row }, true);
  };

  if (waiting.length === 0) return null;

  return (
    <View
      testID="record-inbox"
      style={{
        backgroundColor: COLORS.coral + "12",
        borderRadius: RADIUS.card,
        borderWidth: 1.5,
        borderColor: COLORS.coral,
        padding: SPACING.md,
        marginBottom: SPACING.lg,
        gap: SPACING.sm,
      }}
    >
      <Text style={[TYPE.callout, { fontWeight: "800", color: COLORS.warmBrown }]}>
        {t("health.vetRecord.inbox.title", { count: waiting.length })}
      </Text>
      <Text style={[TYPE.footnote, { color: COLORS.warmBrown }]}>{t("health.vetRecord.inbox.body")}</Text>

      {waiting.map((row) => (
        <PressableScale
          key={row.id}
          accessibilityRole="button"
          accessibilityLabel={t("health.vetRecord.inbox.open", { name: row.filename })}
          testID={`record-inbox-row-${row.id}`}
          onPress={() => openRow(row)}
          disabled={opening != null}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACING.sm,
            backgroundColor: COLORS.card,
            borderRadius: RADIUS.control,
            borderWidth: 1,
            borderColor: MATERIALS.hairline,
            paddingVertical: 12,
            paddingHorizontal: SPACING.sm,
          }}
        >
          <FileText size={18} color={COLORS.coral} />
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={[TYPE.callout, { fontWeight: "700", color: COLORS.warmBrown }]}>
              {row.filename}
            </Text>
            <Text style={[TYPE.caption, { color: COLORS.warmBrown }]}>
              {row.status === "pending"
                ? t("health.vetRecord.inbox.notReadYet")
                : t("health.vetRecord.inbox.records", { count: row.record_count })}
            </Text>
          </View>
          {opening === row.id ? (
            <ActivityIndicator size="small" color={COLORS.coral} />
          ) : (
            <ChevronRight size={18} color={COLORS.warmBrown} />
          )}
        </PressableScale>
      ))}

      <Modal
        visible={askConsent}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => answerConsent(false)}
      >
        <View style={{ flex: 1, backgroundColor: COLORS.cream, paddingTop: sheetTop, paddingBottom: insets.bottom }}>
          <AiDocConsentScreen onAllow={() => answerConsent(true)} onNotNow={() => answerConsent(false)} />
        </View>
      </Modal>

      {open ? (
        <ReviewProposalModal
          visible
          proposal={open.proposal}
          petId={open.pet_id ?? petId}
          onClose={async () => {
            // Closed without adding anything: the row stays in the list, so nothing is quietly lost.
            setOpen(null);
          }}
          onApplied={async () => {
            const id = open.id;
            setOpen(null);
            await answer(id, "applied");
            onApplied?.();
          }}
        />
      ) : null}
    </View>
  );
}

export default RecordInboxCard;
