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
  Linking,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePageSheetTopInset } from "@/hooks/useSheetInsets";
import { useTranslation } from "react-i18next";
import {
  X,
  ImagePlus,
  Camera,
  Paperclip,
  FileText,
  Sparkles,
  CheckCircle2,
} from "lucide-react-native";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { PRIVACY_POLICY_URL } from "@/constants/legal";
import { withAppLanguage } from "@/utils/webLinks";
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
// PERMISSION (Apple 5.1.2(i)): the document is read ONLY if this person allowed it
// (utils/aiDocConsent). Never asked → the permission screen, after the save. "Not now" / switched
// off → no call at all, and the status says it was not read. This file is the only caller of /extract.
//
// Graceful states:
//   dormant (no key) → "Document reading isn't switched on yet."
//   empty proposal   → "We saved your file. We couldn't pull structured info from this one."
//   read error       → same honest fallback (file still stored).
const DOC_CATEGORIES = ["vaccine", "lab", "visit", "invoice", "other"];

const hasAnyRecords = (records) =>
  !!records &&
  Object.values(records).some((a) => Array.isArray(a) && a.length > 0);

export function AddDocumentModal({ visible, onClose, petId, onSaved }) {
  const insets = useSafeAreaInsets();
  // iOS pageSheets already start below the status bar; only Android (full-screen, edge-to-edge) needs it.
  const sheetTop = usePageSheetTopInset();
  const { t } = useTranslation();
  const [upload, { loading: uploading }] = useUpload();

  const [name, setName] = useState("");
  const [category, setCategory] = useState(DOC_CATEGORIES[0]);
  const [documentDate, setDocumentDate] = useState(getLocalPostDateString());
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
    const dirty = phase === "form" && !saving && (!!fileUri || name.trim().length > 0);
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

  // Choose an existing photo from the library.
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
    });
    if (!result.canceled && result.assets?.[0]?.uri) {
      const a = result.assets[0];
      applyPicked(a.uri, a.fileName || null, a.mimeType || "image/jpeg", a);
    }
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

  // Pick a real file — a PDF or an image — keeping its true name + mimeType.
  const pickFile = withFriendlyError(async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: ["application/pdf", "image/*"],
      copyToCacheDirectory: true,
    });
    if (!result.canceled && result.assets?.[0]?.uri) {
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
    }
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
      // Read the choice now, not when the sheet opened, so switching it off applies at once.
      const consent = await getAiDocConsent(userId);
      if (sheetRef.current !== sheet) return; // closed meanwhile: the file is saved, nothing is read
      setSaving(false);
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
    return renderForm();
  };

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

      {/* Names the AI provider and that reading needs permission; "Privacy Policy" opens the hosted page. */}
      <View
        style={{
          flexDirection: "row",
          gap: 10,
          alignItems: "flex-start",
          backgroundColor: MATERIALS.surfaceSunken,
          borderRadius: 14,
          padding: 14,
          marginTop: 20,
          borderWidth: 1,
          borderColor: MATERIALS.hairline,
        }}
      >
        <Sparkles size={18} color={COLORS.coral} style={{ marginTop: 1 }} />
        <Text style={{ flex: 1, fontSize: 12, color: COLORS.mutedBrown, lineHeight: 17 }}>
          {t("health.vetRecord.addDoc.aiReadNote")}{" "}
          <Text
            testID="doc-privacy-link"
            accessibilityRole={PRIVACY_POLICY_URL ? "link" : undefined}
            onPress={
              PRIVACY_POLICY_URL
                ? () => Linking.openURL(withAppLanguage(PRIVACY_POLICY_URL)).catch(() => {})
                : undefined
            }
            style={
              PRIVACY_POLICY_URL
                ? { textDecorationLine: "underline", fontWeight: "700" }
                : undefined
            }
          >
            {t("health.vetRecord.addDoc.privacyLink")}
          </Text>
          .
        </Text>
      </View>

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
        onRequestClose={requestClose}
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
              {t("health.vetRecord.addDoc.title")}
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
