import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { View, Text, TextInput, Modal, Alert, Platform } from "react-native";
// Network photos: cached, downsampled, retried (see RemoteImage).
import Image from "@/components/ui/RemoteImage";
import { Video, ResizeMode } from "expo-av";
import {
  PawPrint,
  ChevronRight,
  X,
  MessageSquare,
  Check,
  MapPin,
  Heart,
  Store,
} from "lucide-react-native";
import MapLocationView from "@/components/Map/MapLocationView";
import { usePageSheetTopInset, useSafeInsetsOrZero } from "@/hooks/useSheetInsets";
import { COLORS } from "@/constants/colors";
import { TYPE, RADIUS, SPACING, MATERIALS, BLUR } from "@/constants/theme";
import { Card, PressableScale, GlassSurface } from "@/components/ui";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import { ModerationMenu } from "@/components/moderation/ModerationMenu";
import {
  useApplyForAdoption,
  useStartThread,
  useAdoptionCheckout,
  useDonationOptions,
  useAdoptionFavorites,
  useToggleAdoptionFavorite,
} from "@/hooks/useProviders";
import { PhotoBoard } from "./AdoptionPhotoBoard";
import { isValidCoord } from "@/utils/walkBuddies";
import { formatMoney, parseMoneyToCents } from "@/utils/money";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { openUrlOrAlert } from "@/utils/openExternalUrl";
import * as Clipboard from "expo-clipboard";

// SHARED adoption listing views (ticket 2.97). The adoptable-dog card + the full detail/apply
// modal, extracted verbatim from the Adoption browse screen (app/service/adoption.jsx) so the
// SAME design + apply flow renders in BOTH the standalone browse AND the business storefront's
// Adoption tab. No parallel design — one implementation, imported by both surfaces.

export function money(cents, currency = "ARS", t) {
  if (cents == null) return "";
  if (cents === 0) return t ? t("adoption.listing.free") : "Free";
  return formatMoney(cents, currency);
}

export function ageLabel(years, months, t) {
  const y = years || 0;
  const m = months || 0;
  if (!y && !m) return t ? t("adoption.listing.ageUnknown") : "Age unknown";
  const parts = [];
  // "2y 3m" was English shorthand in Spanish too: "2 años 3 meses" / "2 yrs 3 mo".
  if (y) parts.push(t ? t("adoption.listing.ageYears", { count: y }) : `${y}y`);
  if (m) parts.push(t ? t("adoption.listing.ageMonths", { count: m }) : `${m}m`);
  return parts.join(" ");
}

// Listing values are stored as enum keys ("male", "xlarge", "up_to_date", "high"). Show them in the
// app language; an unknown value stays as stored (never a raw i18n key).
export function enumLabel(t, group, value) {
  if (value == null || value === "") return null;
  const key = `adoption.${group}.${value}`;
  const label = t ? t(key) : key;
  return typeof label === "string" && label !== key ? label : String(value).replace(/_/g, " ");
}

export function Chip({ label }) {
  return (
    <View
      style={{
        backgroundColor: COLORS.coral + "14",
        borderRadius: RADIUS.chip,
        paddingHorizontal: SPACING.sm + 2,
        paddingVertical: 4,
      }}
    >
      <Text style={[TYPE.caption, { fontWeight: "700", color: COLORS.coral, letterSpacing: 0 }]}>{label}</Text>
    </View>
  );
}

// The dog-profile card (ticket 2.86): the cover photo on TOP, then — BELOW it, so the dog is fully
// visible (NOT overlaid) — the name, a basic-info row (age · size · gender), the distance, and a
// "See more" button into the full pet page (Tats 2026-12-13: the store shows only the main photo + main details). `grid` renders the compact half-width variant for the browse grid.
export function DogProfileCard({ listing, onPress, grid = false }) {
  const { t } = useTranslation();
  const photo = Array.isArray(listing.photo_urls) ? listing.photo_urls[0] : null;
  const photoH = grid ? 140 : 180;
  const info = [
    ageLabel(listing.age_years, listing.age_months, t),
    enumLabel(t, "size", listing.size),
    enumLabel(t, "gender", listing.gender),
  ]
    .filter(Boolean)
    .join(" · ");
  const km = listing.distance_km;
  return (
    <PressableScale accessibilityRole="button" onPress={onPress}>
      <Card
        level="sm"
        radius={grid ? RADIUS.md : RADIUS.card}
        borderColor={COLORS.peach}
        style={{ marginBottom: SPACING.md + 2, overflow: "hidden" }}
      >
        <View>
          {photo ? (
            <Image source={{ uri: photo }} style={{ width: "100%", height: photoH, backgroundColor: COLORS.sand }} />
          ) : (
            <View
              style={{
                width: "100%",
                height: photoH,
                backgroundColor: COLORS.sand,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <PawPrint size={grid ? 30 : 40} color={COLORS.coral} />
            </View>
          )}
          {listing.is_urgent ? (
            <View
              testID={`urgent-${listing.id}`}
              style={{
                position: "absolute",
                top: SPACING.sm,
                left: SPACING.sm,
                backgroundColor: "#C2410C",
                borderRadius: RADIUS.chip,
                paddingHorizontal: SPACING.md - 2,
                paddingVertical: 4,
              }}
            >
              <Text style={[TYPE.caption, { color: "#fff", fontWeight: "800", letterSpacing: 0 }]}>{t("adoption.listing.urgent")}</Text>
            </View>
          ) : null}
        </View>

        <View style={{ padding: grid ? SPACING.md : SPACING.lg }}>
          <Text
            style={[grid ? TYPE.headline : TYPE.title2, { color: COLORS.warmBrown }]}
            numberOfLines={1}
          >
            {listing.name}
          </Text>
          <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: 2 }]} numberOfLines={2}>
            {info || t("adoption.listing.detailsInside")}
          </Text>
          {km != null ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: SPACING.sm }}>
              <MapPin size={12} color={COLORS.mutedBrown} />
              <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>
                {km < 1 ? t("adoption.listing.lessThan1km") : t("adoption.listing.kmAway", { km: Math.round(km) })}
              </Text>
            </View>
          ) : null}
          {/* The store shows the main photo + main details only; everything else lives inside the pet page. */}
          <View
            testID={`see-more-${listing.id}`}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 2,
              marginTop: SPACING.md,
              paddingVertical: SPACING.sm,
              borderRadius: RADIUS.control,
              backgroundColor: COLORS.coral + "14",
            }}
          >
            <Text style={[TYPE.subhead, { flexShrink: 1, fontWeight: "800", color: COLORS.coral }]} numberOfLines={1}>
              {t("adoption.listing.seeMore")}
            </Text>
            <ChevronRight size={16} color={COLORS.coral} />
          </View>
        </View>
      </Card>
    </PressableScale>
  );
}

// The four apply-button states driven by the viewer's OWN application (ticket 2.95). A pre-existing
// application (from the browse read's my_application_status) DISABLES the CTA with a status-aware
// label instead of re-arming "Apply to adopt" — declined included (no re-apply). i18n EN+ES.
const APPLIED_STATUSES = ["submitted", "under_review", "approved", "declined"];
function applicationStatusLabel(t, status) {
  if (status === "approved") return t("adoption.apply.approved");
  if (status === "declined") return t("adoption.apply.declined");
  return t("adoption.apply.reviewing"); // submitted | under_review
}

export function ListingDetailModal({ data, onClose, router, hideShelterLink = false }) {
  const { t } = useTranslation();
  const sheetTop = usePageSheetTopInset();
  const { bottom: bottomInset } = useSafeInsetsOrZero();
  const listing = data?.listing;
  const place = data?.place;
  const apply = useApplyForAdoption();
  const { mutate: startThread, isPending: startingThread } = useStartThread();
  const checkout = useAdoptionCheckout();
  // Which ways this place takes donations (Mercado Pago and/or its own transfer details). Neither → no button.
  const { data: donation } = useDonationOptions(place?.id);
  const [transferCopied, setTransferCopied] = useState(false);
  const copyTransfer = async () => {
    try {
      await Clipboard.setStringAsync(donation?.transfer ?? "");
      setTransferCopied(true);
    } catch {
      Alert.alert(t("adoption.listing.donateTransferTitle"), t("common.pleaseTryAgain"));
    }
  };
  // Foster-vs-adopt intent (ticket 2.57) — only shown when the listing allows BOTH.
  const [placement, setPlacement] = useState("adopt");
  // Clear submitted/confirmation state (ticket 2.95): once the application posts, the CTA turns
  // into a persistent "Application sent" confirmation instead of re-arming for a duplicate apply.
  const [submitted, setSubmitted] = useState(false);
  // Per-listing application questions (adoption applications v2). The shelter configures an
  // ordered list of questions on the listing; render one input per question and store the
  // responses (keyed by index) so they submit into adoption_applications.answers. A listing with
  // no questions (or a pre-migration listing where the field is absent) → apply works as before.
  const questions = Array.isArray(listing?.application_questions)
    ? listing.application_questions.filter((q) => typeof q === "string" && q.trim())
    : [];
  const [responses, setResponses] = useState({});

  // The viewer's own application on THIS listing, read straight off the browse row
  // (my_application_status). A fresh apply this session (`submitted`) keeps its own "Application
  // sent" confirmation; otherwise an existing server status disables the CTA (declined = no
  // re-apply — the server also 409s it).
  const serverStatus = APPLIED_STATUSES.includes(listing?.my_application_status)
    ? listing.my_application_status
    : null;
  const canApply = !submitted && !serverStatus;

  // Reset the per-listing state whenever a different dog opens in the modal.
  useEffect(() => {
    setSubmitted(false);
    setPlacement("adopt");
    setResponses({});
  }, [listing?.id]);

  const doApply = async () => {
    try {
      const requestedPlacement =
        listing.placement_type === "foster"
          ? "foster"
          : listing.placement_type === "both"
            ? placement
            : null;
      // Self-describing answers: [{ question, answer }] captures the question text at submit time
      // (robust if the shelter later edits the questions). The provider review renders these
      // directly. No questions → an empty array (unchanged behavior).
      const answers = questions.map((q, i) => ({
        question: q,
        answer: (responses[i] ?? "").trim(),
      }));
      await apply.mutateAsync({
        listing_id: listing.id,
        answers,
        requested_placement: requestedPlacement,
      });
      setSubmitted(true);
      Alert.alert(
        t("adoption.listing.applicationSentTitle"),
        t("adoption.listing.applicationSentBody", { name: listing.name }),
      );
    } catch (e) {
      Alert.alert(t("adoption.listing.applyErrorTitle"), friendlyErrorMessage(e, "common.pleaseTryAgain"));
    }
  };

  const doChat = () => {
    if (startingThread) return;
    startThread(
      { providerId: place.id },
      {
        onSuccess: (res) => {
          const thread = res?.thread;
          if (!thread) return;
          onClose();
          router.push({
            pathname: "/provider-chat",
            params: {
              threadId: String(thread.id),
              providerName: place.name || t("adoption.listing.shelter"),
              ownerUserId: String(thread.owner_user_id),
            },
          });
        },
        onError: (e) => Alert.alert(t("adoption.listing.chatErrorTitle"), friendlyErrorMessage(e, "adoption.listing.pleaseTryAgain")),
      },
    );
  };

  // Donation amount. iOS asks in a native prompt; Android has no prompt dialog (RN's Alert.prompt is a
  // silent no-op there), so it gets an inline amount field under the button instead.
  const [donateOpen, setDonateOpen] = useState(false);
  const [donateText, setDonateText] = useState("");
  const submitDonation = (val) => {
    const { cents } = parseMoneyToCents(val);
    if (cents > 0) doPay("donation", cents);
    else Alert.alert(t("adoption.listing.donateTitle"), t("common.invalidAmount"));
  };

  const doPay = async (kind, amountCents) => {
    try {
      const res = await checkout.mutateAsync({
        provider_id: place.id,
        kind,
        amount_cents: amountCents,
        source_ref: `adoption-listing-${listing.id}`,
      });
      if (res.checkoutUrl) {
        openUrlOrAlert(res.checkoutUrl);
        Alert.alert(t("adoption.listing.paymentStartedTitle"), t("adoption.listing.paymentStartedBody"));
      } else {
        Alert.alert(t("adoption.listing.thankYouTitle"), t("adoption.listing.paymentProcessingBody"));
      }
    } catch (e) {
      if (e?.code === "already_paid") {
        // The adoption fee was paid already (a second tap, or another phone): the server refused a second charge.
        Alert.alert(t("payments.alreadyPaidTitle"), t("payments.alreadyPaidBody"));
        return;
      }
      // Surfaces the backend's 503 "payments not configured" message verbatim.
      Alert.alert(t("adoption.listing.paymentsUnavailableTitle"), friendlyErrorMessage(e, "adoption.listing.pleaseTryAgainLater"));
    }
  };

  return (
    <Modal
      visible={!!data}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      {listing ? (
        <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
          <GlassSurface
            intensity={BLUR.thick}
            style={{ borderBottomWidth: 1, borderColor: MATERIALS.glassBorder }}
            contentStyle={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              padding: SPACING.lg,
              paddingTop: SPACING.lg + sheetTop,
            }}
          >
            <Text style={[TYPE.title2, { fontSize: 18, color: COLORS.warmBrown, flex: 1 }]} numberOfLines={1}>
              {listing.name}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md }}>
              <FavoriteHeart listingId={listing.id} />
              {/* Report this adoption listing (T4). */}
              <ModerationMenu targetType="adoption_listing" targetId={listing.id} iconSize={18} />
              <PressableScale accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={onClose}>
                <X size={22} color={COLORS.warmBrown} />
              </PressableScale>
            </View>
          </GlassSurface>

          <RefreshableScrollView inPageSheet contentContainerStyle={{ paddingTop: SPACING.lg, paddingBottom: SPACING.xxl }}>
            {listing.is_urgent ? (
              <View testID="detail-urgent" style={{ marginHorizontal: SPACING.lg, marginBottom: SPACING.md, backgroundColor: "#C2410C", borderRadius: RADIUS.md - 4, padding: SPACING.md }}>
                <Text style={[TYPE.body, { color: "#fff", fontWeight: "800" }]}>
                  {t("adoption.listing.urgentLabel")}{listing.urgent_reason ? `: ${listing.urgent_reason}` : ""}
                </Text>
              </View>
            ) : null}

            <DogProfileDetail listing={listing} place={place} router={hideShelterLink ? null : router} onClose={onClose} />

            <View style={{ padding: SPACING.lg, gap: SPACING.md }}>
              {/* Placement: shown only when the listing allows BOTH adopt + foster. */}
              {listing.placement_type === "both" ? (
                <View>
                  <Text style={[TYPE.body, { color: COLORS.mutedBrown, fontWeight: "700", marginBottom: SPACING.sm - 2 }]}>
                    {t("adoption.listing.idLikeTo")}
                  </Text>
                  <View style={{ flexDirection: "row", gap: SPACING.sm }}>
                    <PressableScale
                      accessibilityRole="button"
                      testID="placement-adopt"
                      onPress={() => setPlacement("adopt")}
                      style={{ paddingHorizontal: SPACING.md + 2, paddingVertical: SPACING.sm, borderRadius: RADIUS.chip, borderWidth: 1, borderColor: placement === "adopt" ? COLORS.coral : COLORS.peach, backgroundColor: placement === "adopt" ? COLORS.coral + "18" : COLORS.card }}
                    >
                      <Text style={[TYPE.body, { color: placement === "adopt" ? COLORS.coral : COLORS.warmBrown, fontWeight: "700" }]}>{t("adoption.listing.adopt")}</Text>
                    </PressableScale>
                    <PressableScale
                      accessibilityRole="button"
                      testID="placement-foster"
                      onPress={() => setPlacement("foster")}
                      style={{ paddingHorizontal: SPACING.md + 2, paddingVertical: SPACING.sm, borderRadius: RADIUS.chip, borderWidth: 1, borderColor: placement === "foster" ? COLORS.coral : COLORS.peach, backgroundColor: placement === "foster" ? COLORS.coral + "18" : COLORS.card }}
                    >
                      <Text style={[TYPE.body, { color: placement === "foster" ? COLORS.coral : COLORS.warmBrown, fontWeight: "700" }]}>{t("adoption.listing.foster")}</Text>
                    </PressableScale>
                  </View>
                </View>
              ) : listing.placement_type === "foster" ? (
                <Text testID="placement-foster-only" style={[TYPE.body, { color: COLORS.mutedBrown, fontWeight: "700" }]}>
                  {t("adoption.listing.fosterOnly")}
                </Text>
              ) : null}

              {/* Shelter's application questions (adoption applications v2) — one input each. Only
                  while the owner can still apply (hidden once an application exists). */}
              {questions.length > 0 && canApply ? (
                <View testID="application-questions" style={{ gap: SPACING.sm }}>
                  <Text style={[TYPE.body, { color: COLORS.mutedBrown, fontWeight: "700" }]}>
                    {t("adoption.listing.questionsHeading")}
                  </Text>
                  {questions.map((q, i) => (
                    <View key={i} style={{ gap: 4 }}>
                      <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "600" }]}>
                        {q}
                      </Text>
                      <TextInput
                        accessibilityLabel={t("adoption.listing.answerPlaceholder")}
                        testID={`answer-${i}`}
                        value={responses[i] ?? ""}
                        onChangeText={(v) => setResponses((r) => ({ ...r, [i]: v }))}
                        placeholder={t("adoption.listing.answerPlaceholder")}
                        placeholderTextColor={COLORS.mutedBrown}
                        multiline
                        style={{
                          borderWidth: 1,
                          borderColor: COLORS.peach,
                          borderRadius: RADIUS.control,
                          paddingHorizontal: SPACING.md,
                          paddingVertical: SPACING.sm + 2,
                          minHeight: 44,
                          color: COLORS.warmBrown,
                          backgroundColor: COLORS.card,
                          ...TYPE.body,
                        }}
                      />
                    </View>
                  ))}
                </View>
              ) : null}

              {/* Support the shelter: the fee (when there is one) and a donation. */}
              <Text style={[TYPE.title2, { color: COLORS.warmBrown, marginTop: SPACING.md }]}>
                {t("adoption.listing.supportHeading")}
              </Text>
              {listing.adoption_fee_cents > 0 ? (
                <SecondaryButton
                  label={t("adoption.listing.payFee", { amount: money(listing.adoption_fee_cents, listing.currency, t) })}
                  onPress={() => doPay("adoption_fee", listing.adoption_fee_cents)}
                  disabled={checkout.isPending}
                />
              ) : (
                // No fee is information, not an action: a faded button here read as broken (QA night N-42).
                <Text
                  testID="adoption-no-fee"
                  style={[TYPE.body, { color: COLORS.mutedBrown, paddingVertical: SPACING.xs }]}
                >
                  {t("adoption.listing.noFee")}
                </Text>
              )}
              {donation?.mercadopago ? (
                <>
                  <SecondaryButton
                    label={t("adoption.listing.donate")}
                    onPress={() =>
                      Platform.OS === "ios"
                        ? Alert.prompt(
                            t("adoption.listing.donateTitle"),
                            t("adoption.listing.donateBody"),
                            submitDonation,
                            "plain-text",
                            "",
                            "decimal-pad",
                          )
                        : setDonateOpen((open) => !open)
                    }
                    disabled={checkout.isPending}
                  />
                  {donateOpen ? (
                    <View testID="donate-amount" style={{ gap: SPACING.sm }}>
                      <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "600" }]}>
                        {t("adoption.listing.donateBody")}
                      </Text>
                      <TextInput
                        accessibilityLabel={t("adoption.listing.donateBody")}
                        testID="donate-amount-input"
                        value={donateText}
                        onChangeText={setDonateText}
                        keyboardType="decimal-pad"
                        placeholderTextColor={COLORS.mutedBrown}
                        style={{
                          borderWidth: 1,
                          borderColor: COLORS.peach,
                          borderRadius: RADIUS.control,
                          paddingHorizontal: SPACING.md,
                          paddingVertical: SPACING.sm + 2,
                          minHeight: 44,
                          color: COLORS.warmBrown,
                          backgroundColor: COLORS.card,
                          ...TYPE.body,
                        }}
                      />
                      <SecondaryButton
                        label={t("adoption.listing.donateTitle")}
                        onPress={() => submitDonation(donateText)}
                        disabled={checkout.isPending}
                      />
                    </View>
                  ) : null}
                </>
              ) : null}
              {donation?.transfer ? (
                // The place's own transfer details (alias / CBU / CVU), selectable and one tap to copy.
                <View
                  testID="donate-transfer"
                  style={{
                    gap: SPACING.xs,
                    padding: SPACING.md,
                    borderRadius: RADIUS.card,
                    backgroundColor: COLORS.card,
                    borderWidth: 1,
                    borderColor: COLORS.peach,
                  }}
                >
                  <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "600" }]}>
                    {t("adoption.listing.donateTransferTitle")}
                  </Text>
                  <Text selectable testID="donate-transfer-info" style={[TYPE.body, { color: COLORS.warmBrown }]}>
                    {donation.transfer}
                  </Text>
                  <SecondaryButton
                    label={transferCopied ? t("adoption.listing.donateTransferCopied") : t("adoption.listing.donateTransferCopy")}
                    onPress={copyTransfer}
                  />
                </View>
              ) : null}
            </View>
          </RefreshableScrollView>
          {/* Sticky action bar: chat with the shelter + apply, always one tap away while scrolling. */}
          <View
            testID="adoption-action-bar"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: SPACING.sm,
              paddingHorizontal: SPACING.lg,
              paddingTop: SPACING.md,
              paddingBottom: SPACING.md + bottomInset,
              backgroundColor: COLORS.card,
              borderTopWidth: 1,
              borderColor: COLORS.peach,
            }}
          >
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={t("adoption.listing.chatWithShelter")}
              testID="chat-with-shelter"
              onPress={doChat}
              disabled={startingThread}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: SPACING.md + 2,
                paddingVertical: 14,
                borderRadius: RADIUS.control,
                borderWidth: 1,
                borderColor: COLORS.peach,
                backgroundColor: COLORS.cream,
                opacity: startingThread ? 0.5 : 1,
              }}
            >
              <MessageSquare size={18} color={COLORS.coral} />
              <Text style={[TYPE.body, { color: COLORS.coral, fontWeight: "800" }]}>
                {startingThread ? t("adoption.listing.opening") : t("adoption.listing.chat")}
              </Text>
            </PressableScale>
            <View style={{ flex: 1 }}>
                  {submitted ? (
                    <View
                      testID="application-sent"
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: SPACING.sm,
                        backgroundColor: "#3FA34D" + "18",
                        borderWidth: 1,
                        borderColor: "#3FA34D",
                        borderRadius: RADIUS.control,
                        paddingVertical: 15,
                      }}
                    >
                      <Check size={18} color="#3FA34D" />
                      <Text style={[TYPE.headline, { color: "#3FA34D" }]}>{t("adoption.apply.sent")}</Text>
                    </View>
                  ) : serverStatus ? (
                    // The owner already applied (loaded from the browse read): a DISABLED, status-aware
                    // CTA — never a re-arm-to-duplicate "Apply to adopt". Declined stays disabled too.
                    <PrimaryButton
                      testID={`application-status-${serverStatus}`}
                      label={applicationStatusLabel(t, serverStatus)}
                      onPress={() => {}}
                      disabled
                    />
                  ) : (
                    <PrimaryButton
                      label={
                        apply.isPending
                          ? t("adoption.apply.sending")
                          : listing.placement_type === "foster" ||
                              (listing.placement_type === "both" && placement === "foster")
                            ? t("adoption.apply.foster")
                            : t("adoption.apply.adopt")
                      }
                      onPress={doApply}
                      disabled={apply.isPending}
                    />
                  )}
            </View>
          </View>
        </View>
      ) : (
        <View />
      )}
    </Modal>
  );
}

// Save this dog to Favoritos (the Favorites tab lists them). Reads the owner's saved list and flips it in place.
function FavoriteHeart({ listingId }) {
  const { t } = useTranslation();
  const { data: favorites } = useAdoptionFavorites();
  const toggle = useToggleAdoptionFavorite();
  const saved = Array.isArray(favorites) && favorites.some((f) => f.listing_id === listingId);
  const [optimistic, setOptimistic] = useState(null);
  useEffect(() => setOptimistic(null), [saved, listingId]);
  const on = optimistic ?? saved;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={on ? t("adoption.listing.unsave") : t("adoption.listing.save")}
      accessibilityState={{ selected: on }}
      testID="favorite-toggle"
      hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
      disabled={toggle.isPending}
      onPress={() => {
        const next = !on;
        setOptimistic(next);
        toggle.mutate(
          { listing_id: listingId, favorited: next },
          {
            onError: (e) => {
              setOptimistic(null);
              Alert.alert(t("adoption.listing.saveErrorTitle"), friendlyErrorMessage(e, "common.pleaseTryAgain"));
            },
          },
        );
      }}
    >
      <Heart size={21} color={COLORS.coral} fill={on ? COLORS.coral : "transparent"} />
    </PressableScale>
  );
}

// One key-fact tile (Age, Sex, Size, Breed). Renders only when a real value exists (unknowns are omitted).
function FactTile({ label, value }) {
  if (value == null || value === "") return null;
  return (
    <View
      style={{
        flexGrow: 1,
        flexBasis: "30%",
        backgroundColor: COLORS.sand,
        borderRadius: RADIUS.md,
        paddingVertical: SPACING.sm + 2,
        paddingHorizontal: SPACING.md,
      }}
    >
      <Text style={[TYPE.caption, { color: COLORS.mutedBrown, textTransform: "uppercase" }]}>{label}</Text>
      <Text style={[TYPE.body, { color: COLORS.warmBrown, fontWeight: "700", marginTop: 2 }]} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

// One line of the report card: a coral check and what we know is true about the dog.
function ReportLine({ label, testID }) {
  return (
    <View testID={testID} style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm, paddingVertical: 4 }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: COLORS.coral + "1F", alignItems: "center", justifyContent: "center" }}>
        <Check size={14} color={COLORS.coral} strokeWidth={3} />
      </View>
      <Text style={[TYPE.body, { color: COLORS.warmBrown, flex: 1 }]}>{label}</Text>
    </View>
  );
}

function SectionTitle({ children }) {
  return (
    <Text style={[TYPE.title2, { color: COLORS.warmBrown, marginTop: SPACING.xxl, marginBottom: SPACING.sm }]}>
      {children}
    </Text>
  );
}

// The full pet page (Tats, 2026-12-12, after Chewy's adoptable-pet page): a photo board → name + the short line
// (sex · age · breed) → key-fact tiles → report card (only what is true) → story → "currently staying at" shelter
// card with a map and a link to the shelter's page. Only real fields render; unknowns are left out, never faked.
function DogProfileDetail({ listing, place, router, onClose }) {
  const { t } = useTranslation();
  const hasCoord = isValidCoord(listing.provider_lat, listing.provider_lng);
  const shelterAddr = listing.provider_address;
  const shelterName = listing.provider_name || place?.name || "";
  const age = ageLabel(listing.age_years, listing.age_months, t);
  const knownAge = age !== t("adoption.listing.ageUnknown") ? age : null;
  const gender = enumLabel(t, "gender", listing.gender);
  const subtitle = [gender, knownAge, listing.breed].filter(Boolean).join(" · ");
  const report = [
    listing.vaccination_status === "up_to_date" ? { id: "vaccinated", label: t("adoption.listing.reportVaccinated") } : null,
    listing.vaccination_status === "partial" ? { id: "partial", label: t("adoption.listing.reportVaccinesPartial") } : null,
    listing.good_with_kids === true ? { id: "kids", label: t("adoption.listing.chipGoodWithKids") } : null,
    listing.good_with_dogs === true ? { id: "dogs", label: t("adoption.listing.chipGoodWithDogs") } : null,
    listing.good_with_cats === true ? { id: "cats", label: t("adoption.listing.chipGoodWithCats") } : null,
    listing.energy_level
      ? { id: "energy", label: enumLabel(t, "energy", listing.energy_level) }
      : null,
  ].filter(Boolean);
  const slug = listing.provider_slug || place?.slug;
  const logo = listing.provider_logo_url;

  return (
    <View>
      <PhotoBoard photos={listing.photo_urls} video={listing.video_url} name={listing.name} />
      <View style={{ paddingHorizontal: SPACING.lg, paddingTop: SPACING.lg }}>
        <Text style={[TYPE.largeTitle, { color: COLORS.warmBrown }]}>{listing.name}</Text>
        {subtitle ? (
          <Text testID="pet-subtitle" style={[TYPE.headline, { color: COLORS.mutedBrown, fontWeight: "600", marginTop: 2 }]}>
            {subtitle}
          </Text>
        ) : null}

        {/* Key facts — only the ones we actually know. */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm, marginTop: SPACING.lg }}>
          <FactTile label={t("adoption.listing.factAge")} value={knownAge} />
          <FactTile label={t("adoption.listing.factGender")} value={gender} />
          <FactTile label={t("adoption.listing.factSize")} value={enumLabel(t, "size", listing.size)} />
          <FactTile label={t("adoption.listing.factBreed")} value={listing.breed} />
          <FactTile label={t("adoption.listing.factFee")} value={money(listing.adoption_fee_cents, listing.currency, t)} />
        </View>

        {report.length > 0 ? (
          <>
            <SectionTitle>{t("adoption.listing.reportCard")}</SectionTitle>
            <View testID="report-card">
              {report.map((r) => (
                <ReportLine key={r.id} testID={`report-${r.id}`} label={r.label} />
              ))}
            </View>
          </>
        ) : null}

        {listing.story ? (
          <>
            <SectionTitle>{t("adoption.listing.storyHeading", { name: listing.name })}</SectionTitle>
            <Text style={[TYPE.body, { color: COLORS.warmBrown, lineHeight: 22 }]}>{listing.story}</Text>
          </>
        ) : null}

        {/* Currently staying at — the shelter, its address + map, and a way to its page. */}
        <SectionTitle>{t("adoption.listing.currentlyAt")}</SectionTitle>
        <Card level="sm" radius={RADIUS.card} borderColor={COLORS.peach} style={{ padding: SPACING.md + 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md }}>
            {logo ? (
              <Image source={{ uri: logo }} style={{ width: 48, height: 48, borderRadius: RADIUS.sm, backgroundColor: COLORS.sand }} />
            ) : (
              <View style={{ width: 48, height: 48, borderRadius: RADIUS.sm, backgroundColor: COLORS.sand, alignItems: "center", justifyContent: "center" }}>
                <Store size={22} color={COLORS.coral} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={[TYPE.headline, { color: COLORS.warmBrown }]} numberOfLines={2}>
                {shelterName}
              </Text>
              {shelterAddr ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 }}>
                  <MapPin size={13} color={COLORS.mutedBrown} />
                  <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500", flex: 1 }]} numberOfLines={2}>
                    {shelterAddr}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
          {hasCoord ? (
            <View style={{ marginTop: SPACING.md }}>
              <MapLocationView
                testID="shelter-map"
                points={{ lat: listing.provider_lat, lng: listing.provider_lng }}
                height={150}
              />
            </View>
          ) : null}
          {slug && router ? (
            <PressableScale
              accessibilityRole="button"
              testID="view-shelter"
              onPress={() => {
                onClose?.();
                router.push({ pathname: "/service/provider", params: { slug } });
              }}
              style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, marginTop: SPACING.md, paddingVertical: SPACING.xs }}
            >
              <Text style={[TYPE.body, { color: COLORS.coral, fontWeight: "800", flexShrink: 1 }]} numberOfLines={1}>{t("adoption.listing.viewShelter")}</Text>
              <ChevronRight size={16} color={COLORS.coral} />
            </PressableScale>
          ) : null}
        </Card>
      </View>
    </View>
  );
}

function PrimaryButton({ label, onPress, disabled, testID }) {
  return (
    <PressableScale
      accessibilityRole="button"
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      style={{
        backgroundColor: COLORS.coral,
        borderRadius: RADIUS.control,
        paddingVertical: 15,
        paddingHorizontal: SPACING.md,
        minHeight: 52,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <Text
        style={[TYPE.headline, { color: "#FFF", textAlign: "center" }]}
        numberOfLines={2}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
      >
        {label}
      </Text>
    </PressableScale>
  );
}

function SecondaryButton({ label, icon: Icon, onPress, disabled }) {
  return (
    <PressableScale
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={{
        backgroundColor: COLORS.card,
        borderRadius: RADIUS.control,
        paddingVertical: 14,
        alignItems: "center",
        flexDirection: "row",
        justifyContent: "center",
        gap: SPACING.sm,
        borderWidth: 1,
        borderColor: COLORS.peach,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {Icon ? <Icon size={18} color={COLORS.coral} /> : null}
      <Text style={[TYPE.body, { flexShrink: 1, color: COLORS.coral, fontWeight: "800" }]}>{label}</Text>
    </PressableScale>
  );
}
