import React, { useRef, useState } from "react";
import { withFriendlyError } from "@/utils/withFriendlyError";
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  Alert,
  Platform,
  ActionSheetIOS,
  Switch,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePageSheetTopInset } from "@/hooks/useSheetInsets";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  X,
  ImagePlus,
  Camera,
  Paperclip,
  FileText,
  CheckCircle2,
} from "lucide-react-native";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { useUpload } from "@/utils/useUpload";
import { alertPermissionRefused } from "@/utils/permissionAlert";
import {
  DOCUMENT_UPLOAD_OPTIONS,
  resolveImageSize,
} from "@/utils/downscaleImageAsset";
import { resolvePrivateMediaUrl } from "@/utils/privateMedia";
import DateField from "@/components/DateField";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { ReviewProposalModal } from "./ReviewProposalModal";
import { AiDocConsentScreen } from "./AiDocConsentScreen";
import { useAuthStore } from "@/utils/auth/store";
import { getAiDocConsent, setAiDocConsent } from "@/utils/aiDocConsent";
import { keyboardFirstBack } from "@/utils/keyboardFirstBack";

// Owner adds a Vet Record document (ticket 2.41; VR-C tagging): name + a canonical CATEGORY
// (vaccine/lab/visit/invoice/other) + the paperwork itself + a date → upload → POST
// /api/vet-record/documents (owner-OR-editor scoped, 0120).
//
// The paperwork can be a real FILE, not just a photo: take a photo, choose a photo from the
// library, or pick a file (PDF or image) via expo-document-picker. Whatever is picked keeps its
// REAL name + mimeType so a PDF uploads as application/pdf and AI reading receives the true type
// (the /api/upload and /extract routes are mime-agnostic).
//
// AI-2 (night-run 2026-08-18d): once the file is stored, PawPi can READ it (AI-1's /extract route,
// which sends it to Anthropic's Claude) and — if it finds records — opens a REVIEW SHEET the owner
// confirms before anything lands in the Medical history. The file is always stored + downloadable
// first; reading is a non-blocking bonus.
//
// The "Let AI read it" switch (`aiRead`) is this person's explicit choice for THIS document/batch:
// off means the file is just attached, no call to AI at all. On still goes through the stored
// permission below before anything is actually sent.
//
// PERMISSION (Apple 5.1.2(i)): the document is read ONLY if this person allowed it
// (utils/aiDocConsent). Never asked → the permission screen, after the save. "Not now" / switched
// off → no call at all, and the status says it was not read. This file is the only caller of /extract.
//
// Picking a photo or file also allows MULTIPLE at once (ticket: combine the add-document entry
// points). Two or more picked → renderBatchForm(), a tag-each-file list (name/category/date), saved
// together through /api/vet-record/documents, then queued for reading through /api/vet-record/imports
// the same way the retired "Add several" button did — this file is now the only caller of /imports.
//
// Graceful states:
//   dormant (no key) → "Document reading isn't switched on yet."
//   empty proposal   → "We saved your file. We couldn't pull structured info from this one."
//   read error       → same honest fallback (file still stored).
const DOC_CATEGORIES = ["vaccine", "lab", "visit", "invoice", "other"];

const hasAnyRecords = (records) =>
  !!records &&
  Object.values(records).some((a) => Array.isArray(a) && a.length > 0);

const EXT = /\.[^./\\]+$/;
/** A picked file's own name, without its extension, as a starting point to tag it: "Rabies 2024.pdf" → "Rabies 2024". */
function nameFromFile(filename) {
  const base = String(filename || "").split(/[\\/]/).pop() || "";
  return base.replace(EXT, "").trim().slice(0, 120) || "Document";
}

export function AddDocumentModal({ visible, onClose, petId, onSaved }) {
  const insets = useSafeAreaInsets();
  // iOS pageSheets already start below the status bar; only Android (full-screen, edge-to-edge) needs it.
  const sheetTop = usePageSheetTopInset();
  const { t } = useTranslation();
  const [upload, { loading: uploading }] = useUpload();
  const queryClient = useQueryClient();

  const [name, setName] = useState("");
  const [category, setCategory] = useState(DOC_CATEGORIES[0]);
  const [documentDate, setDocumentDate] = useState(getLocalPostDateString());
  // This person's explicit choice for this save: read with AI (still gated by the stored
  // permission below) or just attach the file, no AI call at all.
  const [aiRead, setAiRead] = useState(true);
  // Two or more files picked at once: each one tagged here before a single combined save.
  const [batchFiles, setBatchFiles] = useState(null);
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchProgress, setBatchProgress] = useState(null);
  const batchPendingRef = useRef(null);
  const [batchAskConsent, setBatchAskConsent] = useState(false);
  // The picked paperwork: its uri (for upload/preview) plus its REAL name + mimeType so a PDF
  // travels through upload + AI reading as application/pdf, not a fake .jpg.
  const [fileUri, setFileUri] = useState(null);
  const [fileName, setFileName] = useState(null);
  const [fileMimeType, setFileMimeType] = useState(null);
  // Pixel size of a picked image (from the picker, or resolved for the document picker). Without it the
  // upload helper can't tell the photo is oversized and would send the camera original untouched.
  const [fileSize, setFileSize] = useState({});
  // The stored key from a successful upload of the CURRENT file. If the document row then fails to save, a retry
  // reuses it instead of uploading (and orphaning) another copy.
  const uploadedRef = useRef(null);
  const [saving, setSaving] = useState(false);
  const userId = useAuthStore((s) => s.auth?.user?.id);
  // The saved file waiting for the answer on the permission screen.
  const pendingReadRef = useRef(null);
  // Bumped by reset(): a save still in flight when the person closed the sheet must not ask or read.
  const sheetRef = useRef(0);
  // "form" | "consent" | "notRead" | "reading" | "review" | "dormant" | "empty" | "readError"
  const [phase, setPhase] = useState("form");
  const [proposal, setProposal] = useState(null);

  const isPdf =
    fileMimeType === "application/pdf" ||
    (!!fileName && fileName.toLowerCase().endsWith(".pdf"));

  const reset = () => {
    setName("");
    setCategory(DOC_CATEGORIES[0]);
    setDocumentDate(getLocalPostDateString());
    setFileUri(null);
    setFileName(null);
    setFileMimeType(null);
    setFileSize({});
    setAiRead(true);
    setBatchFiles(null);
    setBatchSaving(false);
    setBatchProgress(null);
    batchPendingRef.current = null;
    setBatchAskConsent(false);
    uploadedRef.current = null;
    pendingReadRef.current = null;
    sheetRef.current += 1;
    setPhase("form");
    setProposal(null);
    setSaving(false);
  };

  const close = () => {
    reset();
    onClose?.();
  };

  // F-17: Android hardware Back (onRequestClose) or the X used to drop a picked file / typed name
  // with no warning. Ask first while the form still holds unsaved input; once saved (or while a
  // save is in flight) closing behaves as before.
  const requestClose = () => {
    const dirty =
      phase === "form" &&
      !saving &&
      !batchSaving &&
      (!!fileUri || name.trim().length > 0 || (batchFiles?.length ?? 0) > 0);
    if (!dirty) {
      close();
      return;
    }
    Alert.alert(
      t("health.vetRecord.discardTitle"),
      t("health.vetRecord.discardBody"),
      [
        { text: t("health.vetRecord.keepEditing"), style: "cancel" },
        { text: t("health.vetRecord.discardConfirm"), style: "destructive", onPress: close },
      ],
    );
  };

  // Every picker funnels the chosen paperwork through here so uri/name/mimeType stay in lockstep.
  const applyPicked = (uri, pickedName, mimeType, size = {}) => {
    if (!uri) return;
    uploadedRef.current = null;
    setFileUri(uri);
    setFileName(pickedName || null);
    setFileMimeType(mimeType || null);
    // bytes: the picker's file size, so useUpload can refuse a file over the server cap before uploading (R6-3-06).
    setFileSize({ width: size.width, height: size.height, bytes: size.bytes ?? size.fileSize ?? size.size });
  };

  // One or several files picked together go into the batch tagging list; exactly one keeps the
  // single-file form as before.
  const startBatch = (items) => {
    setBatchFiles(
      items.map((item) => ({
        ...item,
        category: DOC_CATEGORIES[0],
        date: getLocalPostDateString(),
      })),
    );
  };

  // Choose one or several existing photos from the library.
  const pickFromLibrary = withFriendlyError(async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      // Blocked (canAskAgain false) also offers the phone's settings: the system prompt will not show again.
      alertPermissionRefused(permission, {
        title: t("health.vetRecord.addDoc.permissionTitle"),
        body: t("health.vetRecord.addDoc.permissionBody"),
        cancelLabel: t("common.cancel"),
        settingsLabel: t("common.openSettings"),
      });
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.9,
      allowsMultipleSelection: true,
    });
    if (result.canceled || !result.assets?.length) return;
    if (result.assets.length === 1) {
      const a = result.assets[0];
      applyPicked(a.uri, a.fileName || null, a.mimeType || "image/jpeg", a);
      return;
    }
    startBatch(
      result.assets.map((a) => ({
        uri: a.uri,
        name: nameFromFile(a.fileName),
        mimeType: a.mimeType || "image/jpeg",
        bytes: a.fileSize,
      })),
    );
  });

  // Snap a fresh photo of the paperwork with the camera.
  const takePhoto = withFriendlyError(async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      // Blocked (canAskAgain false) also offers the phone's settings: the system prompt will not show again.
      alertPermissionRefused(permission, {
        title: t("health.vetRecord.addDoc.cameraPermissionTitle"),
        body: t("health.vetRecord.addDoc.cameraPermissionBody"),
        cancelLabel: t("common.cancel"),
        settingsLabel: t("common.openSettings"),
      });
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.9 });
    if (!result.canceled && result.assets?.[0]?.uri) {
      const a = result.assets[0];
      applyPicked(a.uri, a.fileName || null, a.mimeType || "image/jpeg", a);
    }
  });

  // Pick one or several real files — PDFs or images — keeping their true names + mimeTypes.
  const pickFile = withFriendlyError(async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: ["application/pdf", "image/*"],
      copyToCacheDirectory: true,
      multiple: true,
    });
    if (result.canceled || !result.assets?.length) return;
    if (result.assets.length === 1) {
      const a = result.assets[0];
      const inferred = a.name?.toLowerCase().endsWith(".pdf")
        ? "application/pdf"
        : "application/octet-stream";
      const pickedMime = a.mimeType || inferred;
      // The document picker doesn't report an image's pixel size; resolve it so a big photo is still downscaled.
      const size = {
        ...(pickedMime.startsWith("image/") ? await resolveImageSize(a.uri) : {}),
        bytes: a.size,
      };
      applyPicked(a.uri, a.name || null, pickedMime, size);
      return;
    }
    startBatch(
      result.assets.map((a) => {
        const inferred = a.name?.toLowerCase().endsWith(".pdf")
          ? "application/pdf"
          : "application/octet-stream";
        return {
          uri: a.uri,
          name: nameFromFile(a.name),
          mimeType: a.mimeType || inferred,
          bytes: a.size,
        };
      }),
    );
  });

  // One entry point: a native chooser offering camera / library / file.
  const openPicker = () => {
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [
            t("health.vetRecord.addDoc.pickCancel"),
            t("health.vetRecord.addDoc.takePhoto"),
            t("health.vetRecord.addDoc.choosePhoto"),
            t("health.vetRecord.addDoc.chooseFile"),
          ],
          cancelButtonIndex: 0,
        },
        (idx) => {
          if (idx === 1) takePhoto();
          else if (idx === 2) pickFromLibrary();
          else if (idx === 3) pickFile();
        },
      );
    } else {
      // Android dialogs show at most 3 buttons (a 4th "Cancel" was silently dropped and Back could not
      // close the dialog), so keep the 3 choices and let Back / a tap outside cancel.
      Alert.alert(
        t("health.vetRecord.addDoc.pickTitle"),
        t("health.vetRecord.addDoc.pickBody"),
        [
          { text: t("health.vetRecord.addDoc.takePhoto"), onPress: takePhoto },
          { text: t("health.vetRecord.addDoc.choosePhoto"), onPress: pickFromLibrary },
          { text: t("health.vetRecord.addDoc.chooseFile"), onPress: pickFile },
        ],
        { cancelable: true },
      );
    }
  };

  const canSave = name.trim().length > 0 && !!fileUri && !saving && !uploading;

  // Ask AI-1's /extract route to read a stored file. Only called once permission is given. WRITES
  // NOTHING — it returns a proposal the owner reviews. Never throws to the caller: the file is saved.
  const runExtraction = async ({ url, filename, mimeType }) => {
    setPhase("reading");
    try {
      const res = await fetch("/api/vet-record/documents/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Pass the REAL mimeType so a PDF is read as application/pdf, not mis-labeled as an image.
        body: JSON.stringify({
          petId,
          url,
          filename,
          mimeType: mimeType || "image/jpeg",
          aiConsent: true,
        }),
      });
      if (res.status === 503) {
        setPhase("dormant");
        return;
      }
      if (!res.ok) {
        setPhase("readError");
        return;
      }
      const data = await res.json().catch(() => ({}));
      const records = data?.proposal?.records;
      if (!hasAnyRecords(records)) {
        setPhase("empty");
        return;
      }
      setProposal(data.proposal);
      setPhase("review");
      // Dismiss THIS sheet; the review sheet (rendered as a sibling) takes over so we never stack
      // two page-sheets. Internal state (proposal/phase) survives — the parent keeps us mounted.
      onClose?.();
    } catch {
      setPhase("readError");
    }
  };

  const readStoredDocument = async ({ storedFile, filename, mimeType }) => {
    setPhase("reading");
    // The extractor fetches the file by URL server-side, so a private key must first be exchanged
    // for a short-lived signed URL (resolved immediately, used within its ~60 s life). A legacy
    // public URL passes through unchanged.
    let extractUrl = storedFile;
    try {
      extractUrl = await resolvePrivateMediaUrl(storedFile);
    } catch {
      // Signing failed → skip extraction; the document is already saved.
      setPhase("readError");
      return;
    }
    await runExtraction({ url: extractUrl, filename, mimeType });
  };

  const allowReading = async () => {
    const pending = pendingReadRef.current;
    if (!pending) return;
    pendingReadRef.current = null;
    setPhase("reading");
    await setAiDocConsent(userId, true);
    await readStoredDocument(pending);
  };

  const declineReading = async () => {
    pendingReadRef.current = null;
    setPhase("notRead");
    await setAiDocConsent(userId, false);
  };

  // A ref, not just `saving` state: two taps in the same frame both see saving=false and would
  // upload the file twice.
  const savingRef = useRef(false);
  const handleSave = async () => {
    if (!canSave || !petId || savingRef.current) return;
    savingRef.current = true;
    try {
      await saveDocument();
    } finally {
      savingRef.current = false;
    }
  };

  const saveDocument = async () => {
    const sheet = sheetRef.current;
    setSaving(true);
    try {
      // Keep the real name + mimeType end-to-end. Fall back to a jpg name/type only when the
      // picker didn't give one (older library assets), never overriding a PDF.
      const mimeType = fileMimeType || "image/jpeg";
      const ext = isPdf ? "pdf" : "jpg";
      const filename = fileName || `vet_doc_${Date.now()}.${ext}`;
      // (AUDIT A-04) A vet document is medical → PRIVATE bucket scoped to this
      // pet. The server returns a KEY (not a public URL); it is persisted in
      // file_url and opened later through the auth-gated streamer.
      // Photos are shrunk before upload (documents keep a larger long edge than feed photos so small print stays
      // readable); PDFs go up as picked. A retry after a failed row save reuses the already-stored file.
      let uploaded = uploadedRef.current;
      if (!uploaded) {
        const uploadResult = await upload({
          reactNativeAsset: {
            uri: fileUri,
            name: filename,
            mimeType,
            width: fileSize.width,
            height: fileSize.height,
            size: fileSize.bytes,
          },
          downscale: DOCUMENT_UPLOAD_OPTIONS,
          visibility: "private",
          petId,
        });
        const key = uploadResult.key ?? uploadResult.url;
        if (uploadResult.error || !key) {
          const uploadError = new Error(uploadResult.error || "Upload failed");
          uploadError.tooLarge = !!uploadResult.tooLarge;
          uploadError.code = uploadResult.code ?? null;
          throw uploadError;
        }
        uploaded = { storedFile: key, mimeType: uploadResult.mimeType };
        uploadedRef.current = uploaded;
      }
      const storedFile = uploaded.storedFile;

      const response = await fetch("/api/vet-record/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          petId,
          name: name.trim(),
          // category is the canonical tidy-history bucket (0121); document_type keeps a
          // human label for back-compat display (mirror the category key).
          category,
          documentType: t(`health.vetRecord.docCategory.${category}`),
          fileUrl: storedFile,
          documentDate: documentDate || null,
        }),
      });
      if (!response.ok) {
        const e = await response.json().catch(() => ({}));
        throw new Error(e.error || "Could not save document");
      }

      // The file is stored — refresh Documents now so it appears regardless of what happens next.
      onSaved?.();
      // Read it as what was actually stored (a downscaled photo is JPEG even if the pick was HEIC).
      const pending = { storedFile, filename, mimeType: uploaded.mimeType || mimeType };
      if (sheetRef.current !== sheet) return; // closed meanwhile: the file is saved, nothing is read
      setSaving(false);
      if (!aiRead) {
        // This person chose to just attach the file: no AI call at all, whatever the stored permission is.
        setPhase("notRead");
        return;
      }
      // Read the choice now, not when the sheet opened, so switching it off applies at once.
      const consent = await getAiDocConsent(userId);
      if (sheetRef.current !== sheet) return;
      if (consent === "granted") {
        await readStoredDocument(pending);
      } else if (consent === "denied") {
        setPhase("notRead");
      } else {
        pendingReadRef.current = pending;
        setPhase("consent");
      }
    } catch (error) {
      setSaving(false);
      Alert.alert(
        t("health.vetRecord.errorTitle"),
        // A file over the 10 MB cap, or a PDF refused for safety, says so instead of the generic "could not save".
        t(
          error?.tooLarge
            ? "health.vetRecord.addDoc.fileTooLarge"
            : error?.code === "pdf_locked"
              ? "health.vetRecord.addDoc.fileLocked"
              : String(error?.code ?? "").startsWith("pdf_")
                ? "health.vetRecord.addDoc.fileBlocked"
                : "health.vetRecord.addDoc.errorBody",
        ),
      );
    }
  };

  // Store one batch item, save its document row with the name/category/date tagged for it, and
  // (when allowed) park it to be read, the same way the single-file flow and the retired "Add
  // several" button each did. Returns true on success.
  const saveBatchItem = async (item, read) => {
    const mimeType = item.mimeType || "image/jpeg";
    const size = {
      ...(mimeType.startsWith("image/") ? await resolveImageSize(item.uri) : {}),
      bytes: item.bytes,
    };
    const uploadResult = await upload({
      reactNativeAsset: {
        uri: item.uri,
        name: item.name,
        mimeType,
        width: size.width,
        height: size.height,
        size: size.bytes,
      },
      downscale: DOCUMENT_UPLOAD_OPTIONS,
      visibility: "private",
      petId,
    });
    const key = uploadResult.key ?? uploadResult.url;
    if (uploadResult.error || !key) return false;

    const response = await fetch("/api/vet-record/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        petId,
        name: item.name.trim() || t("health.vetRecord.addDoc.namePlaceholder"),
        category: item.category,
        documentType: t(`health.vetRecord.docCategory.${item.category}`),
        fileUrl: key,
        documentDate: item.date || null,
      }),
    });
    if (!response.ok) return false;
    const documentId = (await response.json().catch(() => ({})))?.document?.id ?? null;
    if (!read) return true;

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
        filename: item.name,
        mimeType: uploadResult.mimeType || mimeType,
        aiConsent: true,
      }),
    }).catch(() => null);
    return true;
  };

  const runBatch = async (items, read) => {
    setBatchSaving(true);
    setBatchProgress({ done: 0, total: items.length });
    let failed = 0;
    for (let i = 0; i < items.length; i += 1) {
      try {
        const ok = await saveBatchItem(items[i], read);
        if (!ok) failed += 1;
      } catch {
        failed += 1;
      }
      setBatchProgress({ done: i + 1, total: items.length });
    }
    setBatchSaving(false);
    setBatchProgress(null);
    onSaved?.();
    if (read) queryClient.invalidateQueries({ queryKey: ["vet-record-imports"] });
    if (failed > 0) {
      Alert.alert(
        t("health.vetRecord.errorTitle"),
        t("health.vetRecord.addDoc.batchErrorBody", { count: failed }),
      );
    }
    close();
  };

  const handleBatchSave = async () => {
    if (!petId || !batchFiles?.length || batchSaving) return;
    const items = batchFiles;
    if (!aiRead) {
      // Chosen to just attach these files: no AI call, no permission prompt either.
      await runBatch(items, false);
      return;
    }
    const consent = await getAiDocConsent(userId);
    if (consent === "granted") {
      await runBatch(items, true);
    } else if (consent === "denied") {
      await runBatch(items, false);
    } else {
      // Never asked: ask once, for the whole batch, before anything is sent to be read.
      batchPendingRef.current = items;
      setBatchAskConsent(true);
    }
  };

  const answerBatchConsent = async (allowed) => {
    const items = batchPendingRef.current ?? [];
    batchPendingRef.current = null;
    setBatchAskConsent(false);
    await setAiDocConsent(userId, allowed);
    if (items.length > 0) await runBatch(items, allowed);
  };

  // Status screen for the graceful non-review outcomes (dormant / empty / read error).
  const statusScreen = (titleKey, bodyKey) => (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32 }}>
      <CheckCircle2 size={44} color={COLORS.coral} />
      <Text
        style={[
          TYPE.headline,
          { fontWeight: "800", color: COLORS.warmBrown, marginTop: 16, textAlign: "center" },
        ]}
      >
        {t(titleKey)}
      </Text>
      <Text
        style={[
          TYPE.body,
          { color: COLORS.mutedBrown, marginTop: 8, textAlign: "center", lineHeight: 20 },
        ]}
      >
        {t(bodyKey)}
      </Text>
      <TouchableOpacity
        accessibilityRole="button"
        testID="doc-status-done"
        onPress={close}
        style={{
          marginTop: 28,
          backgroundColor: COLORS.coral,
          borderRadius: RADIUS.control,
          height: 50,
          paddingHorizontal: 40,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <Text style={[TYPE.headline, { color: "#FFF", fontWeight: "800" }]}>
          {t("health.vetRecord.addDoc.done")}
        </Text>
      </TouchableOpacity>
    </View>
  );

  const renderBody = () => {
    if (batchAskConsent) {
      return (
        <AiDocConsentScreen
          onAllow={() => answerBatchConsent(true)}
          onNotNow={() => answerBatchConsent(false)}
        />
      );
    }
    if (phase === "consent") {
      return <AiDocConsentScreen onAllow={allowReading} onNotNow={declineReading} />;
    }
    if (phase === "notRead") {
      return statusScreen(
        "health.vetRecord.addDoc.notReadTitle",
        "health.vetRecord.addDoc.notRead",
      );
    }
    if (phase === "reading") {
      return (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32 }}>
          <ActivityIndicator size="large" color={COLORS.coral} />
          <Text
            style={[
              TYPE.headline,
              { fontWeight: "800", color: COLORS.warmBrown, marginTop: 18, textAlign: "center" },
            ]}
          >
            {t("health.vetRecord.addDoc.reading")}
          </Text>
          <Text
            style={[
              TYPE.body,
              { color: COLORS.mutedBrown, marginTop: 8, textAlign: "center", lineHeight: 20 },
            ]}
          >
            {t("health.vetRecord.addDoc.readingHint")}
          </Text>
        </View>
      );
    }
    if (phase === "dormant") {
      return statusScreen(
        "health.vetRecord.addDoc.dormantTitle",
        "health.vetRecord.addDoc.dormant",
      );
    }
    if (phase === "empty") {
      return statusScreen(
        "health.vetRecord.addDoc.emptyTitle",
        "health.vetRecord.addDoc.empty",
      );
    }
    if (phase === "readError") {
      return statusScreen(
        "health.vetRecord.addDoc.readErrorTitle",
        "health.vetRecord.addDoc.readError",
      );
    }
    if (batchFiles) return renderBatchForm();
    return renderForm();
  };

  // One switch, shared by the single-file form and the batch form: read with AI (still gated by
  // the stored permission) or just attach, no AI call at all.
  const aiToggleRow = () => (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        backgroundColor: MATERIALS.surfaceSunken,
        borderRadius: RADIUS.control,
        padding: 14,
        marginTop: SPACING.md,
        marginBottom: SPACING.lg,
        borderWidth: 1,
        borderColor: MATERIALS.hairline,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text style={[TYPE.body, { fontWeight: "700", color: COLORS.warmBrown }]}>
          {t("health.vetRecord.addDoc.aiReadToggle")}
        </Text>
        <Text style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 2, lineHeight: 16 }}>
          {t("health.vetRecord.addDoc.aiReadToggleHint")}
        </Text>
      </View>
      <Switch
        accessibilityLabel={t("health.vetRecord.addDoc.aiReadToggle")}
        testID="doc-ai-read-toggle"
        value={aiRead}
        onValueChange={setAiRead}
        trackColor={{ true: COLORS.coral }}
      />
    </View>
  );

  const renderBatchForm = () => (
    <KeyboardAwareScrollView
      inPageSheet
      style={{ flex: 1 }}
      contentContainerStyle={{ padding: 20, paddingBottom: 60 + insets.bottom }}
    >
      {batchFiles.map((item, index) => {
        const itemIsPdf =
          item.mimeType === "application/pdf" || item.name?.toLowerCase().endsWith(".pdf");
        const setItem = (patch) =>
          setBatchFiles((prev) => prev.map((f, i) => (i === index ? { ...f, ...patch } : f)));
        return (
          <View
            key={`${item.uri}-${index}`}
            style={{
              backgroundColor: "#FFF",
              borderRadius: RADIUS.control,
              borderWidth: 1.5,
              borderColor: MATERIALS.hairline,
              padding: 14,
              marginBottom: SPACING.lg,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 10 }}>
              {itemIsPdf ? (
                <FileText size={22} color={COLORS.coral} />
              ) : (
                <Image source={{ uri: item.uri }} style={{ width: 36, height: 36, borderRadius: 8 }} />
              )}
              <TextInput
                accessibilityLabel={t("health.vetRecord.addDoc.name")}
                testID={`batch-doc-name-${index}`}
                value={item.name}
                onChangeText={(text) => setItem({ name: text })}
                placeholder={t("health.vetRecord.addDoc.namePlaceholder")}
                placeholderTextColor={COLORS.mutedBrown}
                style={{ flex: 1, fontSize: 15, fontWeight: "700", color: COLORS.warmBrown }}
              />
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={t("health.vetRecord.addDoc.batchRemove")}
                testID={`batch-doc-remove-${index}`}
                onPress={() => setBatchFiles((prev) => prev.filter((_, i) => i !== index))}
                hitSlop={8}
              >
                <X size={18} color={COLORS.mutedBrown} />
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
              {DOC_CATEGORIES.map((cat) => {
                const active = item.category === cat;
                return (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    key={cat}
                    testID={`batch-doc-category-${index}-${cat}`}
                    onPress={() => setItem({ category: cat })}
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 6,
                      borderRadius: 14,
                      backgroundColor: active ? COLORS.coral : MATERIALS.surfaceSunken,
                      borderWidth: 1,
                      borderColor: active ? COLORS.coral : MATERIALS.hairline,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: "700",
                        color: active ? "#FFF" : COLORS.mutedBrown,
                      }}
                    >
                      {t(`health.vetRecord.docCategory.${cat}`)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <DateField
              value={item.date}
              onChange={(d) => setItem({ date: d })}
              maximumDate={new Date()}
              fieldStyle={{
                backgroundColor: MATERIALS.surfaceSunken,
                borderRadius: 12,
                padding: 10,
                borderWidth: 1,
                borderColor: MATERIALS.hairline,
              }}
            />
          </View>
        );
      })}

      {aiToggleRow()}

      <TouchableOpacity
        accessibilityRole="button"
        testID="doc-batch-save"
        onPress={handleBatchSave}
        disabled={batchFiles.length === 0 || batchSaving}
        style={{
          backgroundColor: batchFiles.length > 0 && !batchSaving ? COLORS.coral : MATERIALS.surfaceSunken,
          borderRadius: RADIUS.control,
          height: 54,
          flexDirection: "row",
          justifyContent: "center",
          alignItems: "center",
          gap: SPACING.sm,
        }}
      >
        {batchSaving ? (
          <>
            <ActivityIndicator color="#FFF" />
            <Text style={[TYPE.headline, { color: "#FFF", fontWeight: "800" }]}>
              {t("health.vetRecord.addDoc.batchProgress", {
                done: batchProgress?.done ?? 0,
                total: batchProgress?.total ?? batchFiles.length,
              })}
            </Text>
          </>
        ) : (
          <>
            <FileText size={18} color={batchFiles.length > 0 ? "#FFF" : COLORS.mutedBrown} />
            <Text
              style={[
                TYPE.headline,
                { color: batchFiles.length > 0 ? "#FFF" : COLORS.mutedBrown, fontWeight: "800" },
              ]}
            >
              {t("health.vetRecord.addDoc.batchSave", { count: batchFiles.length })}
            </Text>
          </>
        )}
      </TouchableOpacity>
    </KeyboardAwareScrollView>
  );

  const renderForm = () => (
    <KeyboardAwareScrollView
      inPageSheet
      style={{ flex: 1 }}
      contentContainerStyle={{ padding: 20, paddingBottom: 60 + insets.bottom }}
    >
      {/* Paperwork preview — a photo thumbnail, a PDF chip, or the empty prompt. Tapping it
          re-opens the same chooser used by the buttons below. */}
      <TouchableOpacity
        accessibilityRole="button"
        testID="pick-document-photo"
        // With a photo chosen the preview has no text, so name it and say that a tap re-opens
        // the chooser. The PDF and empty states read their own visible label.
        accessibilityLabel={fileUri && !isPdf ? t("health.vetRecord.addDoc.previewPhotoA11y") : undefined}
        accessibilityHint={t("health.vetRecord.addDoc.previewChangeHint")}
        onPress={openPicker}
        activeOpacity={0.9}
        style={{
          height: 180,
          borderRadius: RADIUS.control,
          borderWidth: 2,
          borderStyle: "dashed",
          borderColor: MATERIALS.hairline,
          backgroundColor: MATERIALS.surface,
          justifyContent: "center",
          alignItems: "center",
          marginBottom: SPACING.md,
          overflow: "hidden",
        }}
      >
        {fileUri && !isPdf ? (
          <Image
            source={{ uri: fileUri }}
            style={{ width: "100%", height: "100%" }}
            resizeMode="cover"
          />
        ) : fileUri && isPdf ? (
          <>
            <FileText size={40} color={COLORS.coral} />
            <Text
              numberOfLines={1}
              style={[TYPE.body, { color: COLORS.warmBrown, marginTop: SPACING.sm, fontWeight: "700", paddingHorizontal: 16 }]}
            >
              {fileName || t("health.vetRecord.addDoc.pdfSelected")}
            </Text>
          </>
        ) : (
          <>
            <ImagePlus size={32} color={COLORS.coral} />
            <Text style={[TYPE.body, { color: COLORS.mutedBrown, marginTop: SPACING.sm, fontWeight: "600" }]}>
              {t("health.vetRecord.addDoc.photoPrompt")}
            </Text>
          </>
        )}
      </TouchableOpacity>

      {/* Three explicit source buttons — discoverable, and each drives one picker directly. */}
      <View style={{ flexDirection: "row", gap: 8, marginBottom: SPACING.xl }}>
        {[
          { key: "take-photo", labelKey: "takePhoto", icon: Camera, onPress: takePhoto },
          { key: "choose-photo", labelKey: "choosePhoto", icon: ImagePlus, onPress: pickFromLibrary },
          { key: "choose-file", labelKey: "chooseFile", icon: Paperclip, onPress: pickFile },
        ].map(({ key, labelKey, icon: Icon, onPress }) => (
          <TouchableOpacity
            accessibilityRole="button"
            key={key}
            testID={`doc-${key}`}
            onPress={onPress}
            activeOpacity={0.85}
            style={{
              flex: 1,
              paddingVertical: 12,
              borderRadius: RADIUS.control,
              backgroundColor: MATERIALS.surfaceSunken,
              borderWidth: 1,
              borderColor: MATERIALS.hairline,
              alignItems: "center",
              gap: 6,
            }}
          >
            <Icon size={20} color={COLORS.coral} />
            <Text
              numberOfLines={2}
              style={{ fontSize: 11, fontWeight: "700", color: COLORS.mutedBrown, textAlign: "center" }}
            >
              {t(`health.vetRecord.addDoc.${labelKey}`)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={{ fontSize: 13, fontWeight: "700", color: COLORS.mutedBrown, marginBottom: 6 }}>
        {t("health.vetRecord.addDoc.name")}
      </Text>
      <TextInput
        accessibilityLabel={t("health.vetRecord.addDoc.name")}
        value={name}
        onChangeText={setName}
        placeholder={t("health.vetRecord.addDoc.namePlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        style={{
          backgroundColor: "#FFF",
          borderRadius: 14,
          padding: 14,
          fontSize: 15,
          color: COLORS.warmBrown,
          borderWidth: 2,
          borderColor: name ? COLORS.coral : MATERIALS.hairline,
          marginBottom: 20,
        }}
      />

      <Text style={{ fontSize: 13, fontWeight: "700", color: COLORS.mutedBrown, marginBottom: 8 }}>
        {t("health.vetRecord.addDoc.category")}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 20 }}>
        {DOC_CATEGORIES.map((cat) => {
          const active = category === cat;
          return (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              key={cat}
              testID={`doc-category-${cat}`}
              onPress={() => setCategory(cat)}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 16,
                backgroundColor: active ? COLORS.coral : MATERIALS.surfaceSunken,
                borderWidth: 1,
                borderColor: active ? COLORS.coral : MATERIALS.hairline,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "700",
                  color: active ? "#FFF" : COLORS.mutedBrown,
                }}
              >
                {t(`health.vetRecord.docCategory.${cat}`)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <Text style={{ fontSize: 13, fontWeight: "700", color: COLORS.mutedBrown, marginBottom: 8 }}>
        {t("health.vetRecord.addDoc.date")}
      </Text>
      <DateField
        value={documentDate}
        onChange={setDocumentDate}
        maximumDate={new Date()}
        fieldStyle={{
          backgroundColor: "#FFF",
          borderRadius: 14,
          padding: 14,
          borderWidth: 2,
          borderColor: documentDate ? COLORS.coral : MATERIALS.hairline,
        }}
      />

      {aiToggleRow()}

      {/* Names the AI provider and that reading needs permission; "Privacy Policy" opens the hosted page. */}
      <TouchableOpacity
        accessibilityRole="button"
        testID="doc-save"
        onPress={handleSave}
        disabled={!canSave}
        style={{
          marginTop: SPACING.xxl + SPACING.xs,
          backgroundColor: canSave ? COLORS.coral : MATERIALS.surfaceSunken,
          borderRadius: RADIUS.control,
          height: 54,
          flexDirection: "row",
          justifyContent: "center",
          alignItems: "center",
          gap: SPACING.sm,
        }}
      >
        {saving || uploading ? (
          <ActivityIndicator color="#FFF" />
        ) : (
          <>
            <FileText size={18} color={canSave ? "#FFF" : COLORS.mutedBrown} />
            <Text
              style={[
                TYPE.headline,
                { color: canSave ? "#FFF" : COLORS.mutedBrown, fontWeight: "800" },
              ]}
            >
              {t("health.vetRecord.addDoc.save")}
            </Text>
          </>
        )}
      </TouchableOpacity>
    </KeyboardAwareScrollView>
  );

  return (
    <>
      <Modal
        visible={visible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={keyboardFirstBack(requestClose)}
      >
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
              testID="add-document-close"
              onPress={requestClose}
              accessibilityRole="button"
              accessibilityLabel={t("health.vetRecord.close")}
              hitSlop={{ top: 11, bottom: 11, left: 11, right: 11 }}
            >
              <X size={22} color={COLORS.mutedBrown} />
            </TouchableOpacity>
            <Text style={[TYPE.headline, { fontWeight: "800", color: COLORS.warmBrown }]}>
              {batchFiles
                ? t("health.vetRecord.addDoc.batchTitle", { count: batchFiles.length })
                : t("health.vetRecord.addDoc.title")}
            </Text>
            <View style={{ width: 22 }} />
          </View>

          {renderBody()}
        </View>
      </Modal>

      {/* AI-2: the review sheet — shown as a sibling once reading proposes records. */}
      <ReviewProposalModal
        visible={phase === "review"}
        proposal={proposal}
        petId={petId}
        onClose={reset}
        onApplied={onSaved}
      />
    </>
  );
}

export default AddDocumentModal;
