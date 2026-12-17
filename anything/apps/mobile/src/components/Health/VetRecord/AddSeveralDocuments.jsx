import React, { useRef, useState } from "react";
import { View, Text, Modal, Alert, ActivityIndicator } from "react-native";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Layers } from "lucide-react-native";
import * as DocumentPicker from "expo-document-picker";
import { COLORS, TYPE, RADIUS, SPACING } from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import { useUpload } from "@/utils/useUpload";
import { withFriendlyError } from "@/utils/withFriendlyError";
import { DOCUMENT_UPLOAD_OPTIONS, resolveImageSize } from "@/utils/downscaleImageAsset";
import { resolvePrivateMediaUrl } from "@/utils/privateMedia";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { useAuthStore } from "@/utils/auth/store";
import { getAiDocConsent, setAiDocConsent } from "@/utils/aiDocConsent";
import { AiDocConsentScreen } from "./AiDocConsentScreen";
import { usePageSheetTopInset, useSafeInsetsOrZero } from "@/hooks/useSheetInsets";

// "Add several" — a whole stack of old paperwork in one go (0220). This is what a NEW owner actually has: a folder of
// vaccine cards, lab sheets and visit notes from before PawPi existed.
//
// FRICTION. The one-file sheet asks for a name, a category and a date before it will save. Asked ten times over that
// is the whole reason a stack never gets entered, and nine of those answers are already in the file (its own name)
// or in the paperwork (what it is). So this path asks NOTHING: the button opens the file picker straight away, every
// file keeps its own name, and what each document IS comes out of reading it. Anything the owner wants to correct,
// they correct in the review sheet, where they are already looking at the record.
//
// Each file is stored in Documents first and parked for review second, so a file is never lost to a failed read.
// The one-time AI permission (utils/aiDocConsent) is asked once for the whole stack, never per file; "Not now" still
// uploads and saves every file, it just reads none of them.

const EXT = /\.[^./\\]+$/;
/** The file's own name, without its extension: "Rabies 2024.pdf" → "Rabies 2024". */
export function documentNameFrom(filename) {
  const base = String(filename || "").split(/[\\/]/).pop() || "";
  return base.replace(EXT, "").trim().slice(0, 120) || "Document";
}

export function AddSeveralDocuments({ petId, onSaved }) {
  const { t } = useTranslation();
  // Android draws a pageSheet full-screen under the system bars (hooks/useSheetInsets).
  const sheetTop = usePageSheetTopInset();
  const insets = useSafeInsetsOrZero();
  const queryClient = useQueryClient();
  const [upload] = useUpload();
  const userId = useAuthStore((s) => s.auth?.user?.id);
  // { done, total } while a stack is going up, null otherwise.
  const [progress, setProgress] = useState(null);
  const [askConsent, setAskConsent] = useState(false);
  const pendingFilesRef = useRef(null);
  const runningRef = useRef(false);

  /** Store one file, save its document row, and (when allowed) have it read and parked. Returns true on success. */
  const handleOne = async (asset, read) => {
    const mimeType =
      asset.mimeType || (asset.name?.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/jpeg");
    const filename = asset.name || `vet_doc_${Date.now()}`;
    const size = {
      ...(mimeType.startsWith("image/") ? await resolveImageSize(asset.uri) : {}),
      bytes: asset.size,
    };

    const uploaded = await upload({
      reactNativeAsset: { uri: asset.uri, name: filename, mimeType, width: size.width, height: size.height, size: size.bytes },
      downscale: DOCUMENT_UPLOAD_OPTIONS,
      visibility: "private",
      petId,
    });
    const key = uploaded.key ?? uploaded.url;
    if (uploaded.error || !key) return false;

    const saved = await fetch("/api/vet-record/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        petId,
        name: documentNameFrom(filename),
        // Nothing has been read yet, so the only honest bucket is "other"; what it really is comes out of the
        // proposal, and the owner can retag the file in Documents.
        category: "other",
        documentType: t("health.vetRecord.docCategory.other"),
        fileUrl: key,
        documentDate: getLocalPostDateString(),
      }),
    });
    if (!saved.ok) return false;
    const documentId = (await saved.json().catch(() => ({})))?.document?.id ?? null;

    if (!read) return true;

    // The reader fetches the file server-side, so a private key has to be exchanged for a short-lived signed URL.
    let url = null;
    try {
      url = await resolvePrivateMediaUrl(key);
    } catch {
      return true; // stored and saved; only the reading was missed
    }
    await fetch("/api/vet-record/imports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        petId,
        documentId,
        url,
        filename,
        mimeType: uploaded.mimeType || mimeType,
        aiConsent: true,
      }),
    }).catch(() => null);
    return true;
  };

  const run = async (assets, read) => {
    if (runningRef.current) return;
    runningRef.current = true;
    setProgress({ done: 0, total: assets.length });
    let failed = 0;
    try {
      for (let i = 0; i < assets.length; i += 1) {
        try {
          const ok = await handleOne(assets[i], read);
          if (!ok) failed += 1;
        } catch {
          failed += 1;
        }
        setProgress({ done: i + 1, total: assets.length });
      }
    } finally {
      runningRef.current = false;
      setProgress(null);
      onSaved?.();
      queryClient.invalidateQueries({ queryKey: ["vet-record-imports"] });
    }
    if (failed > 0) {
      Alert.alert(t("health.vetRecord.errorTitle"), t("health.vetRecord.several.someFailed", { count: failed }));
    }
  };

  const pick = withFriendlyError(async () => {
    if (!petId || runningRef.current) return;
    const result = await DocumentPicker.getDocumentAsync({
      type: ["application/pdf", "image/*"],
      copyToCacheDirectory: true,
      multiple: true,
    });
    const assets = (result?.assets ?? []).filter((a) => a?.uri);
    if (result?.canceled || assets.length === 0) return;

    const consent = await getAiDocConsent(userId);
    if (consent === "granted") {
      await run(assets, true);
    } else if (consent === "denied") {
      await run(assets, false);
    } else {
      // Never asked: ask once, for the whole stack, before anything is sent to be read.
      pendingFilesRef.current = assets;
      setAskConsent(true);
    }
  });

  const answerConsent = async (allowed) => {
    const assets = pendingFilesRef.current ?? [];
    pendingFilesRef.current = null;
    setAskConsent(false);
    await setAiDocConsent(userId, allowed);
    if (assets.length > 0) await run(assets, allowed);
  };

  const busy = progress != null;

  return (
    <>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={t("health.vetRecord.several.button")}
        testID="add-several-documents"
        onPress={pick}
        disabled={busy || !petId}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: SPACING.sm,
          borderRadius: RADIUS.control,
          paddingVertical: 14,
          marginBottom: SPACING.lg,
          borderWidth: 1.5,
          borderColor: COLORS.coral,
          borderStyle: "dashed",
          opacity: busy ? 0.7 : 1,
        }}
      >
        {busy ? <ActivityIndicator size="small" color={COLORS.coral} /> : <Layers size={18} color={COLORS.coral} />}
        <Text style={[TYPE.callout, { flexShrink: 1, fontWeight: "800", color: COLORS.coral }]}>
          {busy
            ? t("health.vetRecord.several.progress", { done: progress.done, total: progress.total })
            : t("health.vetRecord.several.button")}
        </Text>
      </PressableScale>

      <Modal visible={askConsent} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => answerConsent(false)}>
        <View style={{ flex: 1, backgroundColor: COLORS.cream, paddingTop: sheetTop, paddingBottom: insets.bottom }}>
          <AiDocConsentScreen onAllow={() => answerConsent(true)} onNotNow={() => answerConsent(false)} />
        </View>
      </Modal>
    </>
  );
}

export default AddSeveralDocuments;
