import React, { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Alert,
  Linking,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { goBackOr } from "@/utils/navigationBack";
import { ArrowLeft, Shield, Check, ExternalLink } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/colors";
import {
  useInsurancePolicies,
  useApplyPolicy,
} from "@/hooks/useInsurance";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { formatMoney as money } from "@/utils/money";
import useSingleFlight from "@/hooks/useSingleFlight";

// Insurance apply / policy hub (ticket 2.72, extends the 2.54 marketplace). LEAD-GEN ONLY for v1
// (2026-08-21): from a plan, the owner READS + ACCEPTS the insurer's terms/disclaimer and applies
// (records terms_accepted_at) — that's the end of the in-app flow. There is NO in-app premium
// payment: once the insurer issues a premium they arrange payment with the owner directly. PawPi
// facilitates the lead; the insurer is the party-of-record (no underwriting, no binding, no charge).

const STATUS_KEY = {
  application: "leftoverUi.insurancePolicy.status.application",
  payment_pending: "leftoverUi.insurancePolicy.status.paymentPending",
  active: "leftoverUi.insurancePolicy.status.active",
  lapsed: "leftoverUi.insurancePolicy.status.lapsed",
  cancelled: "leftoverUi.insurancePolicy.status.cancelled",
};

export default function InsurancePolicyScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const params = useLocalSearchParams();
  const providerId = Array.isArray(params.providerId)
    ? params.providerId[0]
    : params.providerId;
  const planId = Array.isArray(params.planId) ? params.planId[0] : params.planId;
  const planName = Array.isArray(params.planName)
    ? params.planName[0]
    : params.planName;
  const petId = Array.isArray(params.petId) ? params.petId[0] : params.petId;
  const termsUrl = Array.isArray(params.termsUrl)
    ? params.termsUrl[0]
    : params.termsUrl;
  const insurerName = Array.isArray(params.insurerName)
    ? params.insurerName[0]
    : params.insurerName;

  const { data: policies = [] } = useInsurancePolicies(petId ?? null);
  const apply = useApplyPolicy(petId);

  const [accepted, setAccepted] = useState(false);

  const disclaimer = t("ins.disclaimer", {
    insurer: insurerName || t("ins.theInsurer"),
  });

  // One request at a time: `disabled={isPending}` lands a render after the first tap, so a quick double tap sent it twice.
  const singleFlight = useSingleFlight();
  const submit = () => singleFlight(runSubmit);
  const runSubmit = async () => {
    if (!accepted || !providerId) return;
    try {
      await apply.mutateAsync({
        plan_id: planId ? Number(planId) : null,
        provider_id: Number(providerId),
        pet_id: petId ? Number(petId) : null,
        terms_accepted: true,
        terms_url: termsUrl || null,
      });
      // Applied: leave the form (it used to stay open, inviting a second application).
      Alert.alert(t("ins.appliedTitle"), t("ins.appliedBody"), [
        { text: t("common.done"), onPress: () => goBackOr(router, "/service/insurance") },
      ]);
      setAccepted(false);
    } catch (e) {
      Alert.alert(t("ins.couldNotApply"), friendlyErrorMessage(e));
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <View
        style={{
          paddingTop: insets.top,
          paddingHorizontal: 20,
          paddingBottom: 14,
          backgroundColor: COLORS.card,
          flexDirection: "row",
          alignItems: "center",
          borderBottomWidth: 1,
          borderBottomColor: COLORS.peach,
        }}
      >
        <TouchableOpacity accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => goBackOr(router, "/service/insurance")} style={{ marginRight: 14 }}>
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 20, fontWeight: "800", color: COLORS.warmBrown }}>
            {t("ins.title")}
          </Text>
          {planName ? (
            <Text style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 1 }}>
              {planName}
            </Text>
          ) : null}
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }}>
        {/* Existing policies for this pet */}
        {policies.length > 0 && (
          <View style={{ marginBottom: 20 }}>
            <Text style={{ fontSize: 13, fontWeight: "800", color: COLORS.mutedBrown, marginBottom: 8 }}>
              {t("ins.yourPolicies")}
            </Text>
            {policies.map((p) => (
              <View
                key={p.id}
                testID={`ins-policy-${p.id}`}
                style={{ backgroundColor: COLORS.card, borderRadius: 14, padding: 14, marginBottom: 8, borderWidth: 1, borderColor: COLORS.peach }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Text style={{ flex: 1, marginRight: 8, fontWeight: "800", color: COLORS.warmBrown }}>
                    {p.plan_name || p.provider_name || t("ins.policy")}
                  </Text>
                  <Text style={{ fontWeight: "800", color: COLORS.coral }}>
                    {STATUS_KEY[p.status] ? t(STATUS_KEY[p.status]) : p.status}
                  </Text>
                </View>
                {p.policy_number ? (
                  <Text style={{ color: COLORS.mutedBrown, fontSize: 12, marginTop: 2 }}>
                    {t("ins.policyNo")}: {p.policy_number}
                  </Text>
                ) : null}
                {p.premium_cents != null ? (
                  <Text style={{ color: COLORS.warmBrown, fontWeight: "700", marginTop: 2 }}>
                    {money(p.premium_cents)}
                    {p.billing_period ? ` / ${p.billing_period}` : ""}
                  </Text>
                ) : null}
                {p.premium_cents != null && p.status === "payment_pending" && (
                  // LEAD-GEN ONLY (v1): no in-app premium payment. Once the insurer has issued a
                  // premium they arrange payment with the owner directly — surface that instead of
                  // a pay button, so the insurance flow never reaches an in-app charge.
                  <Text
                    testID={`ins-premium-note-${p.id}`}
                    style={{ marginTop: 8, fontSize: 12, color: COLORS.mutedBrown, lineHeight: 17 }}
                  >
                    {t("ins.premiumContactNote", {
                      insurer: p.provider_name || t("ins.theInsurer"),
                    })}
                  </Text>
                )}
              </View>
            ))}
          </View>
        )}

        {/* Apply */}
        <View style={{ backgroundColor: COLORS.card, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: COLORS.peach }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <Shield size={18} color={COLORS.coral} />
            <Text style={{ flexShrink: 1, fontSize: 16, fontWeight: "800", color: COLORS.warmBrown }}>
              {t("ins.apply")}
            </Text>
          </View>

          <Text testID="ins-disclaimer" style={{ fontSize: 12, color: COLORS.mutedBrown, lineHeight: 17, marginBottom: 12 }}>
            {disclaimer}
          </Text>

          {termsUrl ? (
            <TouchableOpacity
              testID="ins-terms-link"
              onPress={() =>
                Linking.openURL(termsUrl).catch(() =>
                  Alert.alert(t("ins.termsOpenError")),
                )
              }
              accessibilityRole="link"
              style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 12 }}
            >
              <ExternalLink size={14} color={COLORS.sageDark} />
              <Text style={{ flexShrink: 1, color: COLORS.sageDark, fontWeight: "700", fontSize: 13 }}>
                {t("ins.readTerms")}
              </Text>
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            accessibilityRole="checkbox"
            accessibilityState={{ checked: !!accepted }}
            testID="ins-accept"
            onPress={() => setAccepted((v) => !v)}
            style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 14 }}
          >
            <View
              style={{
                width: 22,
                height: 22,
                borderRadius: 6,
                borderWidth: 1.5,
                borderColor: accepted ? COLORS.coral : COLORS.mutedBrown,
                backgroundColor: accepted ? COLORS.coral : "transparent",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {accepted ? <Check size={15} color="#fff" /> : null}
            </View>
            <Text style={{ flex: 1, fontSize: 13, color: COLORS.warmBrown }}>
              {t("ins.acceptTerms")}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityRole="button"
            testID="ins-submit"
            onPress={submit}
            disabled={!accepted || apply.isPending}
            style={{
              backgroundColor: accepted ? COLORS.coral : COLORS.peach,
              borderRadius: 14,
              paddingVertical: 14,
              alignItems: "center",
              opacity: apply.isPending ? 0.6 : 1,
            }}
          >
            <Text style={{ color: "#fff", fontWeight: "800", fontSize: 15 }}>
              {t("ins.applyNow")}
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
