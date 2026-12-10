import React, { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  ScrollView,
  Alert,
  ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { goBackOr } from "@/utils/navigationBack";
import { useTranslation } from "react-i18next";
import { speciesName } from "@/utils/speciesCopy";
import { ArrowLeft, ShieldCheck, CheckSquare, Square } from "lucide-react-native";
import { COLORS } from "@/constants/colors";
import {
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  BLUR,
} from "@/constants/theme";
import { Card, PressableScale, GlassSurface, ErrorState } from "@/components/ui";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import { useAuth } from "@/utils/auth/useAuth";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { breedLabel } from "@/data/dogBreeds";
import { useDiscoverProviders } from "@/hooks/useProviders";
import { useInsurancePlans, useSubmitInsuranceLead } from "@/hooks/useInsurance";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { isEmailLike } from "@/utils/email";
import { getDisplayAgeParts } from "@/utils/petAge";
import { formatMoney } from "@/utils/money";
import useSingleFlight from "@/hooks/useSingleFlight";

// Monthly prices are stored as plain amounts (not cents) and carry no currency: pesos, like every price without one.
function priceRange(p, t) {
  const given = [p.monthly_price_min, p.monthly_price_max].filter((value) => value != null);
  if (given.length === 0) return "—";
  const price = given.map((value) => formatMoney(Math.round(Number(value) * 100))).join("–");
  return t("insurance.perMonth", { price });
}

// The age sent with a quote request: whole years, marked "~" when it is an estimate.
function petAgeForQuote(pet) {
  const age = getDisplayAgeParts(pet);
  return age ? `${age.approximate ? "~" : ""}${age.years}` : null;
}

export default function InsuranceScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const { data: currentPet } = useCurrentPet();
  const { data: insurers = [], isLoading, isError, refetch } = useDiscoverProviders("insurance");
  const [insurer, setInsurer] = useState(null);
  const {
    data: plans = [],
    isLoading: plansLoading,
    isError: plansError,
    refetch: refetchPlans,
  } = useInsurancePlans(insurer?.id ?? null);
  const submit = useSubmitInsuranceLead();

  const [compare, setCompare] = useState({}); // planId -> bool
  const [quotePlan, setQuotePlan] = useState(null);
  // "Get quote" opens the form at the very bottom of the list, below every plan: scroll to it, or the
  // button seemed to do nothing.
  const scrollRef = useRef(null);
  useEffect(() => {
    if (!quotePlan) return undefined;
    const id = setTimeout(() => scrollRef.current?.scrollToEnd?.({ animated: true }), 120);
    return () => clearTimeout(id);
  }, [quotePlan]);
  // Prefill the signed-in owner's email (they can change it): no retyping what the app already knows.
  const { auth } = useAuth();
  const [email, setEmail] = useState(auth?.user?.email || "");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");

  const selected = plans.filter((p) => compare[p.id]);

  // One request at a time: `disabled={isPending}` lands a render after the first tap, so a quick double tap sent it twice.
  const singleFlight = useSingleFlight();
  const sendQuote = () => singleFlight(runSendQuote);
  const runSendQuote = async () => {
    if (!quotePlan || !insurer) return;
    // The insurer answers by email or phone: a request with neither (or a mistyped email) could never be answered.
    if (email.trim() && !isEmailLike(email)) {
      Alert.alert(t("common.error"), t("common.invalidEmail"));
      return;
    }
    if (!email.trim() && !phone.trim()) {
      Alert.alert(t("common.error"), t("insurance.contactNeeded"));
      return;
    }
    try {
      await submit.mutateAsync({
        provider_id: insurer.id,
        plan_id: quotePlan.id,
        pet_id: currentPet?.id ?? null,
        pet_species: currentPet?.species ?? null,
        pet_breed: currentPet?.breed ?? null,
        pet_age: petAgeForQuote(currentPet),
        contact_email: email.trim() || null,
        contact_phone: phone.trim() || null,
        note: note.trim() || null,
      });
      Alert.alert(
        t("insurance.requestSentTitle"),
        t("insurance.requestSentBody", { insurer: insurer.name }),
      );
      setQuotePlan(null);
      setEmail("");
      setPhone("");
      setNote("");
    } catch (e) {
      Alert.alert(t("insurance.couldNotSend"), friendlyErrorMessage(e, "common.pleaseTryAgain"));
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <GlassSurface
        intensity={BLUR.thick}
        style={{
          borderBottomWidth: 1,
          borderColor: MATERIALS.glassBorder,
        }}
        contentStyle={{
          paddingTop: insets.top,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md + 2,
          flexDirection: "row",
          alignItems: "center",
        }}
      >
        <PressableScale accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => goBackOr(router, "/(tabs)/services")} style={{ marginRight: SPACING.md + 2 }}>
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </PressableScale>
        <View style={{ flex: 1 }}>
          <Text style={[TYPE.title, { color: COLORS.warmBrown }]}>{t("insurance.title")}</Text>
          <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: 1 }]}>
            {t("insurance.subtitle")}
          </Text>
        </View>
      </GlassSurface>

      <RefreshableScrollView ref={scrollRef} refetch={refetch} contentContainerStyle={{ padding: SPACING.lg, paddingBottom: insets.bottom + 60 }}>
        <Text style={[TYPE.subhead, { fontWeight: "800", color: COLORS.mutedBrown, marginBottom: SPACING.sm }]}>
          {t("insurance.insurers")}
        </Text>
        {isLoading ? (
          <Text style={[TYPE.body, { color: COLORS.mutedBrown }]}>{t("common.loading")}</Text>
        ) : isError && insurers.length === 0 ? (
          <ErrorState testID="insurers-error" message={t("insurance.couldNotLoadInsurers")} onRetry={() => refetch()} />
        ) : insurers.length === 0 ? (
          <Text testID="insurers-empty" style={[TYPE.body, { color: COLORS.mutedBrown }]}>
            {t("insurance.noInsurersYet")}
          </Text>
        ) : (
          insurers.map((p) => (
            <PressableScale
              accessibilityRole="button"
              key={p.id}
              testID={`insurer-${p.id}`}
              onPress={() => { setInsurer(p); setCompare({}); }}
              style={{ marginBottom: SPACING.sm }}
            >
              <Card
                level="none"
                radius={RADIUS.control - 2}
                borderColor={insurer?.id === p.id ? COLORS.coral : COLORS.peach}
                style={{
                  flexDirection: "row", alignItems: "center", gap: SPACING.sm + 2,
                  padding: SPACING.md + 2,
                  borderWidth: insurer?.id === p.id ? 2 : 1,
                }}
              >
                <ShieldCheck size={20} color={COLORS.coral} />
                <Text style={[TYPE.headline, { flex: 1, fontWeight: "800", color: COLORS.warmBrown }]}>{p.name}</Text>
              </Card>
            </PressableScale>
          ))
        )}

        {insurer && (
          <>
            <Text style={[TYPE.subhead, { fontWeight: "800", color: COLORS.mutedBrown, marginTop: SPACING.lg, marginBottom: SPACING.sm }]}>
              {t("insurance.plans")}
            </Text>
            {/* Loading / a failed read is not "no plans yet" (R4-4-19). */}
            {plansLoading ? (
              <ActivityIndicator testID="plans-loading" color={COLORS.coral} />
            ) : plansError && plans.length === 0 ? (
              <ErrorState testID="plans-error" onRetry={() => refetchPlans()} style={{ padding: SPACING.sm }} />
            ) : plans.length === 0 ? (
              <Text testID="plans-empty" style={[TYPE.body, { color: COLORS.mutedBrown }]}>
                {t("insurance.noPlansYet")}
              </Text>
            ) : (
              plans.map((plan) => (
                <Card
                  key={plan.id}
                  testID={`plan-${plan.id}`}
                  level="none"
                  radius={RADIUS.control - 2}
                  borderColor={COLORS.peach}
                  style={{ padding: SPACING.md + 2, marginBottom: SPACING.sm }}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <Text style={[TYPE.body, { flex: 1, marginRight: SPACING.sm, fontWeight: "800", color: COLORS.warmBrown }]}>
                      {plan.name}{plan.tier ? ` · ${plan.tier}` : ""}
                    </Text>
                    <Text style={[TYPE.body, { fontWeight: "800", color: COLORS.coral }]}>{priceRange(plan, t)}</Text>
                  </View>
                  {!!plan.deductible && (
                    <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500", marginTop: 2 }]}>{t("insurance.deductibleLabel", { value: plan.deductible })}</Text>
                  )}
                  {!!plan.reimbursement && (
                    <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500" }]}>{t("insurance.reimbursementLabel", { value: plan.reimbursement })}</Text>
                  )}
                  {(plan.coverage_highlights || []).map((h, i) => (
                    <Text key={i} style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "500", marginTop: 2 }]}>• {h}</Text>
                  ))}
                  <View style={{ flexDirection: "row", gap: SPACING.lg, marginTop: SPACING.sm + 2, alignItems: "center" }}>
                    <PressableScale
                      accessibilityRole="button"
                      testID={`compare-${plan.id}`}
                      onPress={() => setCompare((c) => ({ ...c, [plan.id]: !c[plan.id] }))}
                      style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
                    >
                      {compare[plan.id] ? <CheckSquare size={18} color={COLORS.coral} /> : <Square size={18} color={COLORS.mutedBrown} />}
                      <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "700" }]}>{t("insurance.compare")}</Text>
                    </PressableScale>
                    <PressableScale
                      accessibilityRole="button"
                      testID={`quote-${plan.id}`}
                      onPress={() => setQuotePlan(plan)}
                      style={{ borderWidth: 1.5, borderColor: COLORS.coral, borderRadius: RADIUS.sm, paddingHorizontal: SPACING.md + 2, paddingVertical: SPACING.sm }}
                    >
                      <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "800" }]}>{t("insurance.getQuote")}</Text>
                    </PressableScale>
                    <PressableScale
                      accessibilityRole="button"
                      testID={`apply-${plan.id}`}
                      onPress={() =>
                        router.push(
                          `/insurance-policy?providerId=${insurer.id}&planId=${plan.id}&planName=${encodeURIComponent(plan.name || "")}&petId=${currentPet?.id ?? ""}&termsUrl=${encodeURIComponent(plan.terms_url || "")}&insurerName=${encodeURIComponent(insurer.name || "")}`,
                        )
                      }
                      style={{ backgroundColor: COLORS.coral, borderRadius: RADIUS.sm, paddingHorizontal: SPACING.md + 2, paddingVertical: SPACING.sm }}
                    >
                      <Text style={[TYPE.subhead, { color: "#fff", fontWeight: "800" }]}>{t("insurance.applyBuy")}</Text>
                    </PressableScale>
                  </View>
                </Card>
              ))
            )}

            {selected.length >= 2 && (
              <View testID="compare-view" style={{ backgroundColor: COLORS.sand, borderRadius: RADIUS.control - 2, padding: SPACING.md + 2, marginTop: 6 }}>
                <Text style={[TYPE.body, { fontWeight: "800", color: COLORS.warmBrown, marginBottom: SPACING.sm }]}>{t("insurance.compare")}</Text>
                {selected.map((p) => (
                  <View key={p.id} style={{ marginBottom: SPACING.sm }}>
                    <Text style={[TYPE.body, { fontWeight: "800", color: COLORS.warmBrown }]}>{p.name}</Text>
                    <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500" }]}>
                      {t("insurance.compareRow", { price: priceRange(p, t), deductible: p.deductible || "—", reimb: p.reimbursement || "—" })}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </>
        )}

        {/* Quote form */}
        {quotePlan && (
          <Card testID="quote-form" level="none" radius={RADIUS.control} borderColor={COLORS.peach} style={{ padding: SPACING.lg, marginTop: SPACING.lg }}>
            <Text style={[TYPE.headline, { fontWeight: "800", color: COLORS.warmBrown }]}>
              {t("insurance.getQuoteFor", { name: quotePlan.name })}
            </Text>
            <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500", marginTop: SPACING.xs }]}>
              {t("insurance.forPet", { name: currentPet?.name || t("common.yourPet") })}
              {currentPet?.species ? ` · ${speciesName(t, currentPet.species)}` : ""}
              {currentPet?.breed ? ` · ${breedLabel(t, currentPet.breed)}` : ""}
            </Text>
            <TextInput
              accessibilityLabel={t("insurance.contactEmail")}
              testID="quote-email"
              value={email}
              onChangeText={setEmail}
              placeholder={t("insurance.contactEmail")}
              placeholderTextColor={COLORS.mutedBrown}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              style={{ marginTop: SPACING.md, backgroundColor: COLORS.sand, borderRadius: RADIUS.sm, padding: SPACING.sm + 2, color: COLORS.warmBrown }}
            />
            <TextInput
              accessibilityLabel={t("insurance.contactPhoneOptional")}
              testID="quote-phone"
              value={phone}
              onChangeText={setPhone}
              placeholder={t("insurance.contactPhoneOptional")}
              placeholderTextColor={COLORS.mutedBrown}
              keyboardType="phone-pad"
              style={{ marginTop: SPACING.sm, backgroundColor: COLORS.sand, borderRadius: RADIUS.sm, padding: SPACING.sm + 2, color: COLORS.warmBrown }}
            />
            <TextInput
              accessibilityLabel={t("insurance.noteOptional")}
              testID="quote-note"
              value={note}
              onChangeText={setNote}
              placeholder={t("insurance.noteOptional")}
              placeholderTextColor={COLORS.mutedBrown}
              multiline
              style={{ marginTop: SPACING.sm, backgroundColor: COLORS.sand, borderRadius: RADIUS.sm, padding: SPACING.sm + 2, minHeight: 56, color: COLORS.warmBrown }}
            />
            <PressableScale
              accessibilityRole="button"
              testID="submit-quote"
              onPress={sendQuote}
              disabled={submit.isPending}
              style={{ marginTop: SPACING.md, backgroundColor: COLORS.coral, borderRadius: RADIUS.control - 2, paddingVertical: SPACING.md, alignItems: "center" }}
            >
              <Text style={[TYPE.body, { color: "#fff", fontWeight: "800" }]}>
                {submit.isPending ? t("insurance.sending") : t("insurance.requestQuote")}
              </Text>
            </PressableScale>
            <Text style={[TYPE.caption, { color: COLORS.mutedBrown, fontWeight: "500", letterSpacing: 0, marginTop: SPACING.sm, textAlign: "center" }]}>
              {t("insurance.privacyNote")}
            </Text>
            <PressableScale
              accessibilityRole="button"
              testID="cancel-quote"
              onPress={() => setQuotePlan(null)}
              style={{ marginTop: SPACING.sm, paddingVertical: SPACING.sm, alignItems: "center" }}
            >
              <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "700" }]}>{t("common.cancel")}</Text>
            </PressableScale>
          </Card>
        )}
      </RefreshableScrollView>
    </View>
  );
}
