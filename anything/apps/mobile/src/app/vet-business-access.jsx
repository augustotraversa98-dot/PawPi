import React, { useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Linking,
  Alert,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import {
  X,
  Building2,
  Check,
  ExternalLink,
  FileText,
  Sparkles,
} from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/colors";
import { ErrorState } from "@/components/ui";
import { PRIVACY_POLICY_URL, TERMS_OF_SERVICE_URL } from "@/constants/legal";
import * as DocumentPicker from "expo-document-picker";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import LocationField from "@/components/Map/LocationField";
import { useAuth } from "@/utils/auth/useAuth";
import {
  useMyProviders,
  useCreateProvider,
  useCreateProviderLocation,
  useEnrichProvider,
  useEnrichProviderDocument,
  useUpdateProvider,
  useCreateProviderService,
} from "@/hooks/useProviders";
import useUpload from "@/utils/useUpload";
import { isValidCoord } from "@/utils/walkBuddies";
import {
  toServiceRows,
  rowToServiceBody,
  hasInvalidPrice,
  hasInvalidDuration,
} from "@/utils/enrichmentDraft";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { withAppLanguage } from "@/utils/webLinks";
import { goBackOr } from "@/utils/navigationBack";
import { queryClient } from "@/utils/queryClient";
import { MY_PROVIDERS_QUERY_KEY } from "@/utils/launchQueries";

// The capabilities (services) a business can offer. A provider has MANY capabilities
// (the CORE MODEL — see docs/phase2-tickets/00-README.md), so onboarding is MULTI-select:
// a single business (e.g. a "vet shop") can offer several services at once and then
// surfaces under EVERY one in discovery. We offer ONLY capabilities that have a LIVE
// owner-facing service module (project rule: only feature live capabilities) — NOT
// transport/pharmacy (those modules aren't built yet). telehealth was added by ticket 2.18.
// Mirrors apps/web/src/app/api/utils/providerAuth.js ALLOWED_CAPABILITIES and the web labels.
const capabilities = (t) => [
  { value: "vet", label: t("vetBusinessAccess.capVet"), icon: "🩺" },
  { value: "telehealth", label: t("vetBusinessAccess.capTelehealth"), icon: "📹" },
  { value: "groomer", label: t("vetBusinessAccess.capGroomer"), icon: "✂️" },
  { value: "walker", label: t("vetBusinessAccess.capWalker"), icon: "🦮" },
  { value: "daycare", label: t("vetBusinessAccess.capDaycare"), icon: "🏠" },
  { value: "sitter", label: t("vetBusinessAccess.capSitter"), icon: "🏡" },
  { value: "trainer", label: t("vetBusinessAccess.capTrainer"), icon: "🎓" },
  { value: "shop", label: t("vetBusinessAccess.capShop"), icon: "🛍️" },
  { value: "adoption", label: t("vetBusinessAccess.capAdoption"), icon: "🐶" },
];

// Where to finish setup. Provider management/publishing is web-primary for now, so
// after creating the draft we point owners at the web dashboard. Prefer the public
// app domain; fall back to the dev base URL.
// Opens an external link; a phone with nothing to open it says so instead of an unhandled rejection.
const openLink = (url, t) =>
  Linking.openURL(url).catch(() => Alert.alert(t("vetBusinessAccess.linkOpenError")));

const WEB_BASE = (
  process.env.EXPO_PUBLIC_APP_URL ||
  process.env.EXPO_PUBLIC_BASE_URL ||
  ""
).replace(/\/+$/, "");
const WEB_DASHBOARD_URL = WEB_BASE ? `${WEB_BASE}/provider` : null;

export default function VetBusinessAccessScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { isReady, isAuthenticated, signIn, signUp } = useAuth();

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      {/* Close Button */}
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={t("common.close")}
        // Reached by a deep link there is no screen behind this one (R3-5-02).
        onPress={() => goBackOr(router, "/")}
        style={{
          position: "absolute",
          top: insets.top + 16,
          right: 20,
          zIndex: 10,
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: "#FFF",
          alignItems: "center",
          justifyContent: "center",
          shadowColor: "#000",
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.1,
          shadowRadius: 4,
          elevation: 3,
        }}
      >
        <X size={24} color={COLORS.warmBrown} />
      </TouchableOpacity>

      <KeyboardAwareScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 80,
          paddingBottom: insets.bottom + 40,
          paddingHorizontal: 24,
        }}
        showsVerticalScrollIndicator={false}
      >
        {!isReady ? (
          <View style={{ paddingTop: 80, alignItems: "center" }}>
            <ActivityIndicator color={COLORS.coral} />
          </View>
        ) : isAuthenticated ? (
          <ProviderOnboarding />
        ) : (
          <SignedOutGate signIn={signIn} signUp={signUp} />
        )}
      </KeyboardAwareScrollView>
    </View>
  );
}

// Shown when the visitor isn't logged in yet. A provider can only be created from an
// account (POST /api/providers needs auth), so we invite them to sign in / create one.
// Once the auth modal completes, isAuthenticated flips and the form appears.
//
// EULA gate (Guideline 1.2): this is the SECOND account-creation entry point (alongside the
// owner welcome), so it must gate "Create account" on Terms acceptance identically. The
// checkbox + copy + "One more step" alert mirror welcome.jsx so both entry points match.
// "Log in" stays ungated.
function SignedOutGate({ signIn, signUp }) {
  const { t } = useTranslation();
  const [agreedToTerms, setAgreedToTerms] = useState(false);

  const handleCreateAccount = () => {
    if (!agreedToTerms) {
      Alert.alert(
        t("vetBusinessAccess.oneMoreStepTitle"),
        t("vetBusinessAccess.oneMoreStepBody"),
      );
      return;
    }
    signUp();
  };

  return (
    <View>
      <Header
        title={t("vetBusinessAccess.gateTitle")}
        subtitle={t("vetBusinessAccess.gateSubtitle")}
      />

      {/* Terms acceptance gate (Guideline 1.2) — required, unchecked by default. */}
      <TouchableOpacity
        onPress={() => setAgreedToTerms((v) => !v)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: agreedToTerms }}
        accessibilityLabel={t("vetBusinessAccess.agreeAccessibility")}
        activeOpacity={0.8}
        style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, marginBottom: 24 }}
      >
        <View
          style={{
            width: 24,
            height: 24,
            borderRadius: 7,
            borderWidth: 2,
            borderColor: COLORS.coral,
            backgroundColor: agreedToTerms ? COLORS.coral : "transparent",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {agreedToTerms ? <Check size={16} color="#FFF" /> : null}
        </View>
        <Text style={{ flex: 1, fontSize: 13, color: COLORS.mutedBrown, lineHeight: 19 }}>
          {t("vetBusinessAccess.agreePrefix")}{" "}
          <Text
            style={{ fontWeight: "800", color: COLORS.coral }}
            onPress={
              TERMS_OF_SERVICE_URL ? () => openLink(TERMS_OF_SERVICE_URL, t) : undefined
            }
          >
            {t("vetBusinessAccess.termsOfService")}
          </Text>{" "}
          {t("vetBusinessAccess.and")}{" "}
          <Text
            style={{ fontWeight: "800", color: COLORS.coral }}
            onPress={
              PRIVACY_POLICY_URL ? () => openLink(PRIVACY_POLICY_URL, t) : undefined
            }
          >
            {t("vetBusinessAccess.privacyPolicy")}
          </Text>
          {t("vetBusinessAccess.zeroToleranceSuffix")}
        </Text>
      </TouchableOpacity>

      {/* Create account — gated on the Terms box (mirrors welcome.jsx). */}
      <TouchableOpacity
        onPress={handleCreateAccount}
        accessibilityRole="button"
        accessibilityLabel={t("vetBusinessAccess.createAccount")}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 10,
          backgroundColor: COLORS.coral,
          borderRadius: 18,
          paddingVertical: 18,
          opacity: agreedToTerms ? 1 : 0.5,
          shadowColor: COLORS.coral,
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: 0.3,
          shadowRadius: 12,
          elevation: 6,
        }}
      >
        <Text style={{ fontSize: 17, fontWeight: "800", color: "#FFF" }}>
          {t("vetBusinessAccess.createAccount")}
        </Text>
      </TouchableOpacity>

      <View style={{ height: 16 }} />
      <SecondaryButton label={t("vetBusinessAccess.logIn")} onPress={signIn} />
    </View>
  );
}

// The real onboarding flow for a logged-in user. The "magic onboarding" wizard (ticket 2.83): the
// provider gives a little (name + services + map pin + links + an optional price-list doc), taps
// "Build my profile", and the system PRE-FILLS the rest from the confirm-first enrichment seam (2.21
// + 2.82). They review/edit ONE screen, then save through the existing owner-identity routes.
// Degrades fully: with no enrichment keys, "Build my profile" returns an empty draft and onboarding
// is exactly the manual flow.
function ProviderOnboarding() {
  const { t } = useTranslation();
  const CAPABILITIES = capabilities(t);
  const {
    data: myProvidersData,
    isLoading,
    isError: providersError,
    refetch: refetchProviders,
  } = useMyProviders();
  const myProviders = myProvidersData ?? [];
  const createProvider = useCreateProvider();
  const createLocation = useCreateProviderLocation();
  const enrich = useEnrichProvider();
  const enrichDocument = useEnrichProviderDocument();
  const updateProvider = useUpdateProvider();
  const createService = useCreateProviderService();
  const [upload, { loading: uploading }] = useUpload();
  // R3-5-01: `building` re-renders too late to stop a second tap in the same frame, which created the
  // business twice (or its services twice on the review step).
  const inFlight = useRef(false);

  const [name, setName] = useState("");
  const [selectedCapabilities, setSelectedCapabilities] = useState([]);
  const [bio, setBio] = useState("");
  // Optional price-list/menu document (ticket 2.82) — transient input for the catalog proposal.
  const [doc, setDoc] = useState(null); // { url, filename, mimeType } | null
  const [building, setBuilding] = useState(false);
  // Review phase (confirm-first): the created provider + the proposed, editable draft.
  const [review, setReview] = useState(null); // { provider, description, serviceRows, photos } | null
  // Business location (ticket 2.81) — the shared map pin keeps address + lat/lng in sync. Optional:
  // a manual address still saves when location permission is denied (LocationField's "My location"
  // is the only thing that needs GPS; tap-to-drop + the address line work without it).
  const [location, setLocation] = useState(null); // { lat, lng, address } | null
  // Optional public links (ticket 2.20) — onboarding stays fast; all optional.
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [instagramUrl, setInstagramUrl] = useState("");
  const [facebookUrl, setFacebookUrl] = useState("");
  const [googleMapsUrl, setGoogleMapsUrl] = useState("");

  // Toggle a capability in/out of the selection, preserving CAPABILITIES order so the
  // primary (provider_type) is stable and the summary line reads naturally.
  const toggleCapability = (value) => {
    setSelectedCapabilities((prev) =>
      prev.includes(value)
        ? prev.filter((v) => v !== value)
        : CAPABILITIES.filter((c) => c.value === value || prev.includes(c.value)).map(
            (c) => c.value,
          ),
    );
  };
  const [errorMessage, setErrorMessage] = useState(null);
  const [createdProvider, setCreatedProvider] = useState(null);

  // Pick a price-list/menu document (PDF/Excel/CSV) and upload it to the Storage path; we keep just
  // the URL as transient input for the catalog proposal (ticket 2.82). Best-effort + optional.
  const pickDocument = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "text/csv", "text/comma-separated-values",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/vnd.ms-excel"],
        copyToCacheDirectory: true,
      });
      const asset = res?.assets?.[0];
      if (!asset) return;
      const up = await upload({ reactNativeAsset: asset });
      if (up?.error || !up?.url) {
        // up.error is a raw "Upload failed: 500 <html…>" string: never shown (R3-5-04).
        setErrorMessage(t(up?.tooLarge ? "vetBusinessAccess.fileTooLarge" : "vetBusinessAccess.uploadFailed"));
        return;
      }
      setDoc({ url: up.url, filename: asset.name, mimeType: asset.mimeType });
    } catch (err) {
      setErrorMessage(friendlyErrorMessage(err, "vetBusinessAccess.pickFailed"));
    }
  };

  const handleBuildProfile = async () => {
    setErrorMessage(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage(t("vetBusinessAccess.pleaseEnterName"));
      return;
    }
    if (selectedCapabilities.length === 0) {
      setErrorMessage(t("vetBusinessAccess.pleaseChooseService"));
      return;
    }
    if (inFlight.current) return;
    inFlight.current = true;
    setBuilding(true);
    try {
      const provider = await createProvider.mutateAsync({
        name: trimmedName,
        // provider_type stays required server-side (now display-only per 2.1); send the
        // FIRST/primary selected capability as the type. capabilities[] is the real
        // multi-service set the backend persists into provider_capabilities.
        provider_type: selectedCapabilities[0],
        capabilities: selectedCapabilities,
        bio: bio.trim() || undefined,
        // Optional links (ticket 2.20) — only send non-empty ones. IG/FB carry through (links-only).
        website_url: websiteUrl.trim() || undefined,
        instagram_url: instagramUrl.trim() || undefined,
        facebook_url: facebookUrl.trim() || undefined,
        google_maps_url: googleMapsUrl.trim() || undefined,
      });

      // Persist the map pin (ticket 2.81) as the provider's primary location, if set. Best-effort.
      const hasCoord = location && isValidCoord(location.lat, location.lng);
      if (provider?.id && (hasCoord || location?.address)) {
        try {
          await createLocation.mutateAsync({
            providerId: provider.id,
            name: trimmedName,
            address: location?.address || undefined,
            lat: hasCoord ? location.lat : undefined,
            lng: hasCoord ? location.lng : undefined,
          });
        } catch {
          // swallow — the provider still exists; the owner can add the location on the dashboard.
        }
      }

      // PROPOSE a profile from the links (+ the uploaded document). Both /enrich routes write NOTHING
      // and degrade cleanly: a 503 (no keys) or any failure just yields an empty draft → manual.
      let draftDescription = bio.trim();
      let services = [];
      const photos = [];
      try {
        const { draft } = await enrich.mutateAsync(provider.id);
        if (draft?.description) draftDescription = draftDescription || draft.description;
        if (Array.isArray(draft?.services)) services = services.concat(draft.services);
        if (Array.isArray(draft?.photos)) photos.push(...draft.photos);
      } catch {
        /* enrichment unconfigured / failed → manual */
      }
      if (doc?.url) {
        try {
          const { draft } = await enrichDocument.mutateAsync({
            providerId: provider.id,
            url: doc.url,
            filename: doc.filename,
            mimeType: doc.mimeType,
          });
          if (Array.isArray(draft?.services)) services = services.concat(draft.services);
        } catch {
          /* document enrichment unconfigured / failed → manual */
        }
      }

      const serviceRows = toServiceRows(services);
      // Anything to review? (a proposed description beyond what they typed, or candidate services)
      const hasProposal =
        serviceRows.length > 0 ||
        (draftDescription && draftDescription !== bio.trim());
      if (hasProposal) {
        setReview({ provider, description: draftDescription, serviceRows, photos });
      } else {
        setCreatedProvider(provider);
      }
    } catch (err) {
      setErrorMessage(friendlyErrorMessage(err, "common.somethingWrong"));
    } finally {
      inFlight.current = false;
      setBuilding(false);
    }
  };

  // Apply the reviewed draft through the existing owner routes, then finish (ticket 2.83). The
  // description saves to the provider (bio); each SELECTED service row creates a real provider_service.
  // Best-effort per service so one bad row doesn't abort the rest; the business already exists.
  const saveReviewed = async () => {
    if (!review?.provider?.id) return;
    // An unreadable price or duration is shown on its row; nothing is saved until it is fixed.
    if (review.serviceRows.some((r) => hasInvalidPrice(r) || hasInvalidDuration(r))) return;
    if (inFlight.current) return;
    inFlight.current = true;
    setBuilding(true);
    try {
      const desc = (review.description || "").trim();
      if (desc && desc !== (bio.trim() || "")) {
        try {
          await updateProvider.mutateAsync({ providerId: review.provider.id, bio: desc });
        } catch {
          /* non-fatal — keep going to services */
        }
      }
      for (const row of review.serviceRows.filter((r) => r.selected && r.name.trim())) {
        try {
          await createService.mutateAsync({
            providerId: review.provider.id,
            ...rowToServiceBody(row),
          });
        } catch {
          /* skip a failed row */
        }
      }
      setCreatedProvider(review.provider);
    } finally {
      inFlight.current = false;
      setBuilding(false);
    }
  };

  const setRow = (key, patch) =>
    setReview((prev) =>
      prev
        ? {
            ...prev,
            serviceRows: prev.serviceRows.map((r) =>
              r.key === key ? { ...r, ...patch } : r,
            ),
          }
        : prev,
    );

  if (isLoading) {
    return (
      <View style={{ paddingTop: 80, alignItems: "center" }}>
        <ActivityIndicator color={COLORS.coral} />
      </View>
    );
  }

  // Just created one this session → success state.
  if (createdProvider) {
    return (
      <SuccessState
        providerName={createdProvider.name}
        heading={t("vetBusinessAccess.createdHeading")}
        body={t("vetBusinessAccess.createdBody", { name: createdProvider.name })}
      />
    );
  }

  // Confirm-first review (ticket 2.83) — the provider exists as a draft; show the PROPOSED, editable
  // profile. Rendered BEFORE the myProviders check so the freshly-created business doesn't flip us to
  // the "already set up" state mid-review.
  if (review) {
    return (
      <ReviewStep
        review={review}
        setDescription={(t) => setReview((prev) => (prev ? { ...prev, description: t } : prev))}
        setRow={setRow}
        onSave={saveReviewed}
        saving={building}
      />
    );
  }

  // A failed read of "my businesses" must not offer "create" to someone who already has one — that
  // invited a duplicate business (R4-4-22). Show the error with Retry instead.
  if (providersError && !myProvidersData) {
    return (
      <ErrorState testID="vba-providers-error" onRetry={() => refetchProviders()} style={{ paddingTop: 80 }} />
    );
  }

  // Already owns/works for a provider → reflect that instead of offering "create".
  if (myProviders.length > 0) {
    const primary = myProviders[0];
    return (
      <SuccessState
        providerName={primary?.name}
        heading={t("vetBusinessAccess.allSetHeading")}
        body={
          myProviders.length === 1
            ? t("vetBusinessAccess.allSetSingle", { name: primary?.name })
            : t("vetBusinessAccess.allSetMultiple", { count: myProviders.length })
        }
      />
    );
  }


  return (
    <View>
      <Header
        title={t("vetBusinessAccess.createTitle")}
        subtitle={t("vetBusinessAccess.createSubtitle")}
      />

      {/* Business name */}
      <FieldLabel label={t("vetBusinessAccess.businessName")} required />
      <TextInput
        accessibilityLabel={t("vetBusinessAccess.businessName")}
        value={name}
        onChangeText={setName}
        placeholder={t("vetBusinessAccess.businessNamePlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        style={inputStyle}
      />

      {/* Services offered (multi-select) — a business can offer several at once */}
      <View style={{ height: 24 }} />
      <FieldLabel label={t("vetBusinessAccess.servicesLabel")} required hint={t("vetBusinessAccess.servicesHint")} />
      <View style={{ gap: 12 }}>
        {CAPABILITIES.map((cap) => {
          const selected = selectedCapabilities.includes(cap.value);
          return (
            <TouchableOpacity
              key={cap.value}
              onPress={() => toggleCapability(cap.value)}
              accessibilityRole="checkbox"
              accessibilityLabel={cap.label}
              accessibilityState={{ checked: selected }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: selected ? "#FFF" : COLORS.sand,
                borderRadius: 16,
                padding: 16,
                borderWidth: 2,
                borderColor: selected ? COLORS.coral : "transparent",
              }}
            >
              <Text style={{ fontSize: 24, marginRight: 14 }}>{cap.icon}</Text>
              <Text
                style={{
                  flex: 1,
                  fontSize: 16,
                  fontWeight: "700",
                  color: COLORS.warmBrown,
                }}
              >
                {cap.label}
              </Text>
              {selected && <Check size={22} color={COLORS.coral} />}
            </TouchableOpacity>
          );
        })}
      </View>

      {selectedCapabilities.length > 0 && (
        <Text
          style={{
            marginTop: 12,
            fontSize: 14,
            fontWeight: "600",
            color: COLORS.mutedBrown,
          }}
        >
          {t("vetBusinessAccess.selected")}:{" "}
          {selectedCapabilities
            .map((v) => CAPABILITIES.find((c) => c.value === v)?.label)
            .filter(Boolean)
            .join(", ")}
        </Text>
      )}

      {/* Bio (optional) */}
      <View style={{ height: 24 }} />
      <FieldLabel label={t("vetBusinessAccess.bioLabel")} hint={t("vetBusinessAccess.optional")} />
      <TextInput
        accessibilityLabel={t("vetBusinessAccess.bioLabel")}
        value={bio}
        onChangeText={setBio}
        placeholder={t("vetBusinessAccess.bioPlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        multiline
        style={[inputStyle, { minHeight: 96, textAlignVertical: "top" }]}
      />

      {/* Business location (ticket 2.81) — shared map pin; address + lat/lng stay in sync.
          Optional, and degrades cleanly: a typed address still saves when GPS is denied. */}
      <View style={{ height: 24 }} />
      <LocationField
        testID="business-location"
        label={t("vetBusinessAccess.businessLocation")}
        value={location}
        onChange={setLocation}
      />

      {/* Public links (optional, ticket 2.20) — owners can add or edit these later. */}
      <View style={{ height: 24 }} />
      <FieldLabel label={t("vetBusinessAccess.linksLabel")} hint={t("vetBusinessAccess.optional")} />
      <TextInput
        accessibilityLabel={t("vetBusinessAccess.linksLabel")}
        value={websiteUrl}
        onChangeText={setWebsiteUrl}
        placeholder={t("vetBusinessAccess.websitePlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={inputStyle}
      />
      <View style={{ height: 12 }} />
      <TextInput
        accessibilityLabel={t("vetBusinessAccess.instagramPlaceholder")}
        value={instagramUrl}
        onChangeText={setInstagramUrl}
        placeholder={t("vetBusinessAccess.instagramPlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={inputStyle}
      />
      <View style={{ height: 12 }} />
      <TextInput
        accessibilityLabel={t("vetBusinessAccess.facebookPlaceholder")}
        value={facebookUrl}
        onChangeText={setFacebookUrl}
        placeholder={t("vetBusinessAccess.facebookPlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={inputStyle}
      />
      <View style={{ height: 12 }} />
      <TextInput
        accessibilityLabel={t("vetBusinessAccess.googleMapsPlaceholder")}
        value={googleMapsUrl}
        onChangeText={setGoogleMapsUrl}
        placeholder={t("vetBusinessAccess.googleMapsPlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={inputStyle}
      />

      {/* Optional price-list / menu document (ticket 2.82) — we propose a catalog you review. */}
      <View style={{ height: 24 }} />
      <FieldLabel label={t("vetBusinessAccess.priceListLabel")} hint={t("vetBusinessAccess.priceListHint")} />
      <TouchableOpacity
        onPress={pickDocument}
        disabled={uploading}
        accessibilityRole="button"
        accessibilityState={{ disabled: !!uploading, busy: !!uploading }}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          borderWidth: 2,
          borderColor: COLORS.peach,
          borderStyle: "dashed",
          backgroundColor: COLORS.card,
          borderRadius: 16,
          paddingHorizontal: 16,
          paddingVertical: 14,
        }}
      >
        {uploading ? (
          <ActivityIndicator color={COLORS.coral} />
        ) : (
          <FileText size={18} color={doc ? COLORS.coral : COLORS.mutedBrown} />
        )}
        <Text
          numberOfLines={1}
          style={{ flex: 1, fontSize: 14, color: doc ? COLORS.warmBrown : COLORS.mutedBrown }}
        >
          {doc ? doc.filename : t("vetBusinessAccess.uploadPriceHint")}
        </Text>
        {doc && (
          <Text style={{ fontSize: 13, fontWeight: "700", color: COLORS.coral }}>
            {t("vetBusinessAccess.change")}
          </Text>
        )}
      </TouchableOpacity>

      {errorMessage && (
        <Text
          style={{
            marginTop: 16,
            fontSize: 14,
            fontWeight: "600",
            color: "#B23B30",
          }}
        >
          {errorMessage}
        </Text>
      )}

      <View style={{ height: 28 }} />
      <PrimaryButton
        label={building ? t("vetBusinessAccess.buildingProfile") : t("vetBusinessAccess.buildMyProfile")}
        onPress={handleBuildProfile}
        loading={building}
        icon={<Sparkles size={18} color="#FFF" />}
      />
      <Text
        style={{
          marginTop: 12,
          fontSize: 13,
          color: COLORS.mutedBrown,
          textAlign: "center",
          lineHeight: 19,
        }}
      >
        {t("vetBusinessAccess.buildHint")}
      </Text>
    </View>
  );
}

// The confirm-first review screen (ticket 2.83): the proposed profile, fully editable, before save.
function ReviewStep({ review, setDescription, setRow, onSave, saving }) {
  const { t } = useTranslation();
  const { description, serviceRows, photos } = review;
  const priceBlocksSave = serviceRows.some((row) => hasInvalidPrice(row));
  const durationBlocksSave = serviceRows.some((row) => hasInvalidDuration(row));
  return (
    <View>
      <Header
        title={t("vetBusinessAccess.reviewTitle")}
        subtitle={t("vetBusinessAccess.reviewSubtitle")}
      />

      <FieldLabel label={t("vetBusinessAccess.aboutBusiness")} hint={t("vetBusinessAccess.optional")} />
      <TextInput
        accessibilityLabel={t("vetBusinessAccess.aboutBusiness")}
        value={description}
        onChangeText={setDescription}
        placeholder={t("vetBusinessAccess.bioPlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        multiline
        style={[inputStyle, { minHeight: 96, textAlignVertical: "top" }]}
      />

      {serviceRows.length > 0 && (
        <>
          <View style={{ height: 24 }} />
          <FieldLabel label={t("vetBusinessAccess.proposedServices")} hint={t("vetBusinessAccess.toggleOffHint")} />
          <View style={{ gap: 12 }}>
            {serviceRows.map((row) => (
              <View
                key={row.key}
                style={{
                  backgroundColor: row.selected ? "#FFF" : COLORS.sand,
                  borderRadius: 16,
                  padding: 14,
                  borderWidth: 2,
                  borderColor: row.selected ? COLORS.coral : "transparent",
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <TouchableOpacity
                    onPress={() => setRow(row.key, { selected: !row.selected })}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: row.selected }}
                    accessibilityLabel={row.name || t("vetBusinessAccess.serviceNamePlaceholder")}
                    hitSlop={{ top: 9, bottom: 9, left: 9, right: 9 }}
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: 8,
                      borderWidth: 2,
                      borderColor: COLORS.coral,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: row.selected ? COLORS.coral : "transparent",
                    }}
                  >
                    {row.selected && <Check size={16} color="#FFF" />}
                  </TouchableOpacity>
                  <TextInput
                    accessibilityLabel={t("vetBusinessAccess.serviceNamePlaceholder")}
                    value={row.name}
                    onChangeText={(t) => setRow(row.key, { name: t })}
                    placeholder={t("vetBusinessAccess.serviceNamePlaceholder")}
                    placeholderTextColor={COLORS.mutedBrown}
                    style={[inputStyle, { flex: 1, paddingVertical: 10 }]}
                  />
                </View>
                <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
                  <TextInput
                    accessibilityLabel={t("vetBusinessAccess.pricePlaceholder")}
                    value={row.price}
                    onChangeText={(t) => setRow(row.key, { price: t })}
                    placeholder={t("vetBusinessAccess.pricePlaceholder")}
                    placeholderTextColor={COLORS.mutedBrown}
                    keyboardType="decimal-pad"
                    style={[inputStyle, { flex: 1, paddingVertical: 10 }]}
                  />
                  <TextInput
                    accessibilityLabel={t("vetBusinessAccess.minsPlaceholder")}
                    value={row.duration}
                    onChangeText={(t) => setRow(row.key, { duration: t })}
                    placeholder={t("vetBusinessAccess.minsPlaceholder")}
                    placeholderTextColor={COLORS.mutedBrown}
                    keyboardType="number-pad"
                    style={[inputStyle, { width: 96, paddingVertical: 10 }]}
                  />
                </View>
                {hasInvalidPrice(row) && (
                  <Text testID={`price-error-${row.key}`} style={[priceErrorStyle, { marginTop: 8 }]}>
                    {t("common.invalidAmount")}
                  </Text>
                )}
                {hasInvalidDuration(row) && (
                  <Text testID={`duration-error-${row.key}`} style={[priceErrorStyle, { marginTop: 8 }]}>
                    {t("common.invalidMinutes")}
                  </Text>
                )}
              </View>
            ))}
          </View>
        </>
      )}

      {photos?.length > 0 && (
        <Text style={{ marginTop: 16, fontSize: 13, color: COLORS.mutedBrown }}>
          {t("vetBusinessAccess.candidatePhotos", { count: photos.length })}
        </Text>
      )}

      <View style={{ height: 28 }} />
      {priceBlocksSave && (
        <Text accessibilityRole="alert" style={[priceErrorStyle, { marginBottom: 12 }]}>
          {t("common.invalidAmount")}
        </Text>
      )}
      {durationBlocksSave && (
        <Text accessibilityRole="alert" style={[priceErrorStyle, { marginBottom: 12 }]}>
          {t("common.invalidMinutes")}
        </Text>
      )}
      <PrimaryButton
        label={saving ? t("vetBusinessAccess.saving") : t("vetBusinessAccess.saveAndFinish")}
        onPress={onSave}
        loading={saving}
        icon={<Check size={18} color="#FFF" />}
      />
    </View>
  );
}

// Shared success / already-onboarded panel with the web dashboard hand-off.
function SuccessState({ heading, body, providerName }) {
  const { t } = useTranslation();
  const router = useRouter();
  // The business is set up: take the owner straight into the business app. Before, the only way
  // on was the web dashboard (or the small X back to Welcome, then the launch gate).
  const openBusinessApp = () => {
    queryClient.invalidateQueries({ queryKey: MY_PROVIDERS_QUERY_KEY });
    router.replace("/business");
  };
  return (
    <View>
      <View
        style={{
          alignSelf: "center",
          width: 72,
          height: 72,
          borderRadius: 24,
          backgroundColor: COLORS.peach,
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 20,
        }}
      >
        <Building2 size={34} color={COLORS.terracotta} />
      </View>
      <Text
        style={{
          fontSize: 26,
          fontWeight: "900",
          color: COLORS.warmBrown,
          textAlign: "center",
          marginBottom: 12,
          letterSpacing: -0.5,
        }}
      >
        {heading}
      </Text>
      <Text
        style={{
          fontSize: 16,
          color: COLORS.mutedBrown,
          lineHeight: 24,
          textAlign: "center",
          marginBottom: 28,
        }}
      >
        {body}
      </Text>

      <TouchableOpacity
        testID="vba-open-business-app"
        onPress={openBusinessApp}
        accessibilityRole="button"
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          backgroundColor: COLORS.coral,
          borderRadius: 18,
          paddingVertical: 18,
          marginBottom: 12,
        }}
      >
        <Text style={{ flexShrink: 1, fontSize: 17, fontWeight: "800", color: "#FFF" }}>
          {t("vetBusinessAccess.openBusinessApp")}
        </Text>
        <Building2 size={18} color="#FFF" />
      </TouchableOpacity>

      <TouchableOpacity
        onPress={() => WEB_DASHBOARD_URL && openLink(withAppLanguage(WEB_DASHBOARD_URL), t)}
        disabled={!WEB_DASHBOARD_URL}
        accessibilityRole="link"
        accessibilityState={{ disabled: !WEB_DASHBOARD_URL }}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          backgroundColor: COLORS.card,
          borderWidth: 1.5,
          borderColor: COLORS.coral,
          borderRadius: 18,
          paddingVertical: 16,
          opacity: WEB_DASHBOARD_URL ? 1 : 0.6,
        }}
      >
        <Text style={{ flexShrink: 1, fontSize: 17, fontWeight: "800", color: COLORS.coral }}>
          {t("vetBusinessAccess.openWebDashboard")}
        </Text>
        <ExternalLink size={18} color={COLORS.coral} />
      </TouchableOpacity>

      {WEB_DASHBOARD_URL && (
        <Text
          style={{
            marginTop: 14,
            fontSize: 13,
            color: COLORS.mutedBrown,
            textAlign: "center",
          }}
        >
          {WEB_DASHBOARD_URL}
        </Text>
      )}
    </View>
  );
}

// --- small presentational helpers -------------------------------------------

function Header({ title, subtitle }) {
  return (
    <View style={{ marginBottom: 32 }}>
      <Text
        style={{
          fontSize: 32,
          fontWeight: "900",
          color: COLORS.warmBrown,
          marginBottom: 12,
          letterSpacing: -0.5,
        }}
      >
        {title}
      </Text>
      <Text style={{ fontSize: 16, color: COLORS.mutedBrown, lineHeight: 24 }}>
        {subtitle}
      </Text>
    </View>
  );
}

function FieldLabel({ label, required, hint }) {
  return (
    <Text
      style={{
        fontSize: 15,
        fontWeight: "700",
        color: COLORS.warmBrown,
        marginBottom: 10,
      }}
    >
      {label}
      {required && <Text style={{ color: COLORS.coral }}> *</Text>}
      {hint && (
        <Text style={{ fontWeight: "500", color: COLORS.mutedBrown }}>
          {"  "}
          {hint}
        </Text>
      )}
    </Text>
  );
}

function PrimaryButton({ label, onPress, loading, icon }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={loading}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!loading, busy: !!loading }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        backgroundColor: COLORS.coral,
        borderRadius: 18,
        paddingVertical: 18,
        shadowColor: COLORS.coral,
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.3,
        shadowRadius: 12,
        elevation: 6,
        opacity: loading ? 0.7 : 1,
      }}
    >
      {loading ? <ActivityIndicator color="#FFF" /> : icon}
      <Text style={{ flexShrink: 1, fontSize: 17, fontWeight: "800", color: "#FFF" }}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function SecondaryButton({ label, onPress }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      accessibilityRole="button"
      style={{
        backgroundColor: COLORS.sand,
        borderRadius: 18,
        paddingVertical: 18,
        alignItems: "center",
        borderWidth: 2,
        borderColor: COLORS.coral,
      }}
    >
      <Text style={{ fontSize: 17, fontWeight: "800", color: COLORS.coral }}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

const priceErrorStyle = {
  fontSize: 13,
  fontWeight: "700",
  color: COLORS.terracotta,
};

const inputStyle = {
  borderWidth: 2,
  borderColor: COLORS.peach,
  backgroundColor: COLORS.card,
  borderRadius: 16,
  paddingHorizontal: 16,
  paddingVertical: 14,
  fontSize: 16,
  color: COLORS.warmBrown,
};

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
