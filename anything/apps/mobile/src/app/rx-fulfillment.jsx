import React, { useRef, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Alert,
  Linking,
  ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { goBackOr } from "@/utils/navigationBack";
import { ArrowLeft, Pill, Truck, Store } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/colors";
import { ErrorState } from "@/components/ui";
import LocationField from "@/components/Map/LocationField";
import { useDiscoverProviders } from "@/hooks/useProviders";
import {
  useRxFulfillmentOrders,
  useRequestFulfillment,
} from "@/hooks/useRxFulfillment";
import { friendlyErrorMessage } from "@/utils/appAlert";
import useSingleFlight from "@/hooks/useSingleFlight";
import { formatMoney as money } from "@/utils/money";

// Rx fulfillment request (ticket 2.71). From an active prescription, the owner picks a
// `pharmacy`-capable provider, chooses delivery (address on the 2.68 map) or pickup, requests
// fulfillment, then sees the price the provider sets and pays via the existing 2.3 rail. Real data
// only — empty states when no pharmacy providers exist. The clinical Rx is never edited here.

const STATUS_KEY = {
  requested: "leftoverUi.rxFulfillment.status.requested",
  accepted: "leftoverUi.rxFulfillment.status.accepted",
  preparing: "leftoverUi.rxFulfillment.status.preparing",
  ready: "leftoverUi.rxFulfillment.status.ready",
  out_for_delivery: "leftoverUi.rxFulfillment.status.outForDelivery",
  fulfilled: "leftoverUi.rxFulfillment.status.fulfilled",
  cancelled: "leftoverUi.rxFulfillment.status.cancelled",
};

export default function RxFulfillmentScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const params = useLocalSearchParams();
  const prescriptionId = Array.isArray(params.prescriptionId)
    ? params.prescriptionId[0]
    : params.prescriptionId;
  const petId = Array.isArray(params.petId) ? params.petId[0] : params.petId;
  const drugName = Array.isArray(params.drugName)
    ? params.drugName[0]
    : params.drugName;

  const {
    data: providers = [],
    isLoading,
    isError: providersError,
    refetch: refetchProviders,
  } = useDiscoverProviders("pharmacy");
  const { data: orders = [], refetch: refetchOrders } = useRxFulfillmentOrders(petId ?? null);
  const request = useRequestFulfillment(petId);

  const [provider, setProvider] = useState(null);
  const [method, setMethod] = useState("delivery");
  const [location, setLocation] = useState(null); // { lat, lng, address }

  const myOrders = orders.filter(
    (o) => String(o.prescription_id) === String(prescriptionId),
  );

  const canSubmit =
    provider &&
    (method === "pickup" ||
      (method === "delivery" && location?.address?.trim()));

  // One request at a time: `disabled={isPending}` lands a render after the first tap, so a quick double tap sent it twice.
  const singleFlight = useSingleFlight();
  const submit = () => singleFlight(runSubmit);
  const runSubmit = async () => {
    if (!canSubmit) return;
    try {
      await request.mutateAsync({
        prescription_id: Number(prescriptionId),
        provider_id: provider.id,
        method,
        delivery_lat: method === "delivery" ? (location?.lat ?? null) : null,
        delivery_lng: method === "delivery" ? (location?.lng ?? null) : null,
        delivery_address:
          method === "delivery" ? (location?.address ?? null) : null,
      });
      Alert.alert(t("rxf.requestedTitle"), t("rxf.requestedBody"));
      setProvider(null);
      setLocation(null);
    } catch (e) {
      Alert.alert(t("rxf.couldNotRequest"), friendlyErrorMessage(e));
    }
  };

  // One checkout at a time: a second tap while the first is in flight created a second
  // payment order and opened MercadoPago twice.
  const payingRef = useRef(false);
  const [payingId, setPayingId] = useState(null);
  const pay = async (order) => {
    if (!order.price_cents || payingRef.current) return;
    payingRef.current = true;
    setPayingId(order.id);
    try {
      const res = await fetch(`/api/payments/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider_id: order.provider_id,
          kind: "product",
          amount_cents: order.price_cents,
          rail: "mercadopago",
          source_ref: `rxf-${order.id}`,
        }),
      });
      if (res.status === 503) {
        Alert.alert(t("rxf.payUnavailable"), t("rxf.payUnavailableBody"));
        return;
      }
      const data = await res.json();
      if (res.status === 409 && data?.code === "already_paid") {
        // Paid already (a stale "Pay" here, or another phone): the server refused a second charge. Say so and refresh,
        // so the order shows as paid instead of offering the button again.
        refetchOrders();
        Alert.alert(t("payments.alreadyPaidTitle"), t("payments.alreadyPaidBody"));
        return;
      }
      if (!res.ok) throw new Error(data?.error || "Payment failed");
      // Link the order so the fulfillment tracks its payment.
      // (AUDIT A-29) Don't ignore the PATCH result: if the link fails the payment
      // still proceeds (the checkout URL is already valid), but log it so a
      // fulfillment that isn't tracking its payment is diagnosable, not silent.
      const linkRes = await fetch(`/api/rx-fulfillment-orders/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: data.order?.id }),
      });
      if (!linkRes.ok) {
        console.warn(
          "[rx-fulfillment] failed to link order to payment:",
          linkRes.status,
        );
      }
      if (data.checkoutUrl) await Linking.openURL(data.checkoutUrl);
    } catch (e) {
      Alert.alert(t("rxf.couldNotPay"), friendlyErrorMessage(e));
    } finally {
      payingRef.current = false;
      setPayingId(null);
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
        <TouchableOpacity accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => goBackOr(router, "/(tabs)/health")} style={{ marginRight: 14 }}>
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 20, fontWeight: "800", color: COLORS.warmBrown }}>
            {t("rxf.title")}
          </Text>
          {drugName ? (
            <Text style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 1 }}>
              {drugName}
            </Text>
          ) : null}
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }}>
        {/* Existing orders for this Rx */}
        {myOrders.length > 0 && (
          <View style={{ marginBottom: 20 }}>
            <Text style={{ fontSize: 13, fontWeight: "800", color: COLORS.mutedBrown, marginBottom: 8 }}>
              {t("rxf.yourOrders")}
            </Text>
            {myOrders.map((o) => (
              <View
                key={o.id}
                testID={`rxf-order-${o.id}`}
                style={{ backgroundColor: COLORS.card, borderRadius: 14, padding: 14, marginBottom: 8, borderWidth: 1, borderColor: COLORS.peach }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Text style={{ flex: 1, marginRight: 8, fontWeight: "800", color: COLORS.warmBrown }}>
                    {o.provider_name || t("rxf.pharmacy")}
                  </Text>
                  <Text style={{ fontWeight: "800", color: COLORS.coral }}>
                    {STATUS_KEY[o.status] ? t(STATUS_KEY[o.status]) : o.status}
                  </Text>
                </View>
                <Text style={{ color: COLORS.mutedBrown, fontSize: 13, marginTop: 2 }}>
                  {o.method === "pickup" ? t("rxf.pickup") : t("rxf.delivery")}
                  {o.price_cents != null ? ` · ${money(o.price_cents)}` : ""}
                </Text>
                {/* A $0 order has nothing to pay: the button used to show "Pay $0.00" and do nothing. */}
                {o.price_cents > 0 &&
                  o.order_status !== "paid" &&
                  o.status !== "cancelled" && (
                    <TouchableOpacity
                      accessibilityRole="button"
                      testID={`rxf-pay-${o.id}`}
                      onPress={() => pay(o)}
                      disabled={payingId != null}
                      accessibilityState={{ disabled: payingId != null, busy: payingId === o.id }}
                      style={{ marginTop: 10, backgroundColor: COLORS.coral, borderRadius: 12, paddingVertical: 9, alignItems: "center", opacity: payingId != null && payingId !== o.id ? 0.6 : 1 }}
                    >
                      {payingId === o.id ? (
                        <ActivityIndicator color="#fff" />
                      ) : (
                        <Text style={{ color: "#fff", fontWeight: "800" }}>
                          {t("rxf.pay")} {money(o.price_cents)}
                        </Text>
                      )}
                    </TouchableOpacity>
                  )}
              </View>
            ))}
          </View>
        )}

        {/* Request a new fulfillment */}
        <Text style={{ fontSize: 13, fontWeight: "800", color: COLORS.mutedBrown, marginBottom: 8 }}>
          {t("rxf.chooseProvider")}
        </Text>
        {isLoading ? (
          <ActivityIndicator color={COLORS.coral} />
        ) : providersError && providers.length === 0 ? (
          // A failed read is not "no pharmacies available" (R4-4-18).
          <ErrorState testID="rxf-providers-error" onRetry={() => refetchProviders()} style={{ padding: 12 }} />
        ) : providers.length === 0 ? (
          <Text testID="rxf-no-providers" style={{ color: COLORS.mutedBrown, fontSize: 13 }}>
            {t("rxf.noProviders")}
          </Text>
        ) : (
          <>
            {providers.map((p) => (
              <TouchableOpacity
                accessibilityRole="button"
                key={p.id}
                testID={`rxf-provider-${p.id}`}
                onPress={() => setProvider(p)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  backgroundColor: provider?.id === p.id ? COLORS.peach : COLORS.card,
                  borderRadius: 12,
                  padding: 12,
                  marginBottom: 8,
                  borderWidth: 1,
                  borderColor: COLORS.peach,
                }}
              >
                <Pill size={16} color={COLORS.coral} />
                <Text style={{ flexShrink: 1, fontWeight: "700", color: COLORS.warmBrown }}>
                  {p.name}
                </Text>
              </TouchableOpacity>
            ))}

            <View style={{ flexDirection: "row", gap: 10, marginTop: 8, marginBottom: 12 }}>
              <MethodChip
                testID="rxf-method-delivery"
                Icon={Truck}
                label={t("rxf.delivery")}
                selected={method === "delivery"}
                onPress={() => setMethod("delivery")}
              />
              <MethodChip
                testID="rxf-method-pickup"
                Icon={Store}
                label={t("rxf.pickup")}
                selected={method === "pickup"}
                onPress={() => setMethod("pickup")}
              />
            </View>

            {method === "delivery" && (
              <View style={{ marginBottom: 12 }}>
                <LocationField
                  testID="rxf-location"
                  label={t("rxf.deliveryAddress")}
                  value={location}
                  onChange={setLocation}
                />
              </View>
            )}

            <TouchableOpacity
              accessibilityRole="button"
              testID="rxf-submit"
              onPress={submit}
              disabled={!canSubmit || request.isPending}
              style={{
                backgroundColor: canSubmit ? COLORS.coral : COLORS.peach,
                borderRadius: 14,
                paddingVertical: 14,
                alignItems: "center",
                opacity: request.isPending ? 0.6 : 1,
              }}
            >
              <Text style={{ color: "#fff", fontWeight: "800", fontSize: 15 }}>
                {t("rxf.request")}
              </Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function MethodChip({ Icon, label, selected, onPress, testID }) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      testID={testID}
      onPress={onPress}
      style={{
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        backgroundColor: selected ? COLORS.coral : COLORS.card,
        borderRadius: 12,
        paddingVertical: 12,
        borderWidth: 1,
        borderColor: COLORS.peach,
      }}
    >
      <Icon size={16} color={selected ? "#fff" : COLORS.mutedBrown} />
      <Text style={{ flexShrink: 1, fontWeight: "700", color: selected ? "#fff" : COLORS.warmBrown }}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
