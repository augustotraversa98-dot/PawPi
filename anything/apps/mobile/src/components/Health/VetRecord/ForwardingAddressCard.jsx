import React, { useState } from "react";
import { View, Text, Alert, ActivityIndicator } from "react-native";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import { Mail, Copy, RefreshCw } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import { formatLocalDate } from "@/utils/localeDateTime";

// This dog's forwarding address (0221): the address a clinic's mail can be sent to so the paperwork lands in PawPi
// by itself. Shown inside Medical history, where the paperwork it produces appears.
//
// NOTHING IS CREATED UNTIL THE OWNER ASKS. Opening Medical history used to mint an address by itself, which — now
// that addresses expire — quietly started the clock on one nobody wanted, and left a live inbound address on every
// pet anyone had ever looked at. So the card explains what this is and offers one button; the address exists only
// after that tap. Creating one takes nothing away, so it asks nothing first.
//
// While receiving is not set up the server answers 503 { available: false } and this renders nothing at all, rather
// than offering an address that would lead nowhere.
//
// "New address" cannot be undone (whoever was given the old one can no longer reach it), so that one does ask.
//
// HOW LONG IT LASTS (0224). The address is really an onboarding tool — forward the old paperwork once, then the
// clinic attaches records to the profile properly — so it expires, and the owner picks 7, 30 or 90 days. Those
// buttons set the lifetime FROM TODAY and leave the address itself alone, so a clinic that already has it keeps
// working; only "New address" changes the address. An address issued before expiry existed has none, and shows so
// rather than being quietly given one.

export function ForwardingAddressCard({ petId, petName }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [changing, setChanging] = useState(false);
  const [settingExpiry, setSettingExpiry] = useState(false);

  const { data } = useQuery({
    queryKey: ["pet-inbox-address", petId],
    queryFn: async () => {
      const response = await fetch(`/api/pets/${petId}/inbox-address`);
      // 503 = receiving is not set up yet; anything else is a real problem and the card simply stays away.
      if (!response.ok) return { available: false };
      return response.json();
    },
    enabled: !!petId,
    staleTime: 5 * 60 * 1000,
  });

  // Three states, not two: no receiving at all (no card), receiving but no address yet (offer one), and an address.
  const receiving = data?.available === true;
  const address = receiving ? (data.address ?? null) : null;
  const expiresAt = data?.available ? (data.expires_at ?? null) : null;

  // Whole days left, rounded up: "stops working in 0 days" is never what someone means by an address that still works
  // today. Only used to show which of the three was last chosen, so it may be none of them as the days pass.
  const daysLeft = expiresAt
    ? Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 86400000)
    : null;

  const copy = async () => {
    if (!address) return;
    await Clipboard.setStringAsync(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const issue = async () => {
    setChanging(true);
    try {
      const response = await fetch(`/api/pets/${petId}/inbox-address`, { method: "POST" });
      if (!response.ok) throw new Error("failed");
      queryClient.setQueryData(["pet-inbox-address", petId], await response.json());
    } catch {
      Alert.alert(t("health.vetRecord.errorTitle"), t("health.vetRecord.forwarding.changeError"));
    } finally {
      setChanging(false);
    }
  };

  const setExpiry = async (days) => {
    setSettingExpiry(true);
    try {
      const response = await fetch(`/api/pets/${petId}/inbox-address`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days }),
      });
      if (!response.ok) throw new Error("failed");
      queryClient.setQueryData(["pet-inbox-address", petId], await response.json());
    } catch {
      Alert.alert(t("health.vetRecord.errorTitle"), t("health.vetRecord.forwarding.expiryError"));
    } finally {
      setSettingExpiry(false);
    }
  };

  // Replacing one loses whatever the clinic already has, so that asks. Creating the first loses nothing, so it does
  // not — a question with one sensible answer is just a step in the way.
  const askToReplace = () => {
    Alert.alert(t("health.vetRecord.forwarding.changeTitle"), t("health.vetRecord.forwarding.changeBody"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("health.vetRecord.forwarding.changeConfirm"), style: "destructive", onPress: issue },
    ]);
  };

  if (!receiving) return null;

  return (
    <View
      testID="forwarding-address"
      style={{
        backgroundColor: COLORS.card,
        borderRadius: RADIUS.card,
        borderWidth: 1,
        borderColor: MATERIALS.hairline,
        padding: SPACING.md,
        marginBottom: SPACING.lg,
        gap: SPACING.sm,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
        <Mail size={18} color={COLORS.coral} />
        <Text style={[TYPE.callout, { fontWeight: "800", color: COLORS.warmBrown }]}>
          {t("health.vetRecord.forwarding.title", { name: petName || "" })}
        </Text>
      </View>
      <Text style={[TYPE.footnote, { color: COLORS.warmBrown }]}>
        {t(address ? "health.vetRecord.forwarding.body" : "health.vetRecord.forwarding.bodyNone")}
      </Text>

      {/* No address yet: one button, no question. Until this is tapped nothing exists and no clock is running. */}
      {!address && (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t("health.vetRecord.forwarding.create")}
          testID="forwarding-address-create"
          onPress={issue}
          disabled={changing}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: SPACING.sm,
            borderRadius: RADIUS.control,
            paddingVertical: 12,
            backgroundColor: COLORS.coral + "15",
            borderWidth: 1,
            borderColor: COLORS.coral,
          }}
        >
          {changing ? <ActivityIndicator size="small" color={COLORS.coral} /> : <Mail size={16} color={COLORS.coral} />}
          <Text style={[TYPE.footnote, { fontWeight: "800", color: COLORS.coral }]}>
            {t("health.vetRecord.forwarding.create")}
          </Text>
        </PressableScale>
      )}

      {address && (
        <>
      {/* The address copies on a tap as well as from the button: the button names the action, but the address itself
          is what the hand goes to. Still `selectable`, so a long press can pick out part of it. */}
      <Text
        selectable
        onPress={copy}
        accessibilityRole="button"
        accessibilityLabel={t("health.vetRecord.forwarding.copy")}
        testID="forwarding-address-value"
        style={[TYPE.footnote, { fontWeight: "700", color: COLORS.coral }]}
      >
        {address}
      </Text>

      {/* When it stops working, stated plainly: an address that quietly dies loses records, which is the one thing
          this feature must not do. */}
      <Text testID="forwarding-address-expiry" style={[TYPE.caption, { color: COLORS.warmBrown + "AA" }]}>
        {expiresAt
          ? t("health.vetRecord.forwarding.expires", { date: formatLocalDate(expiresAt) })
          : t("health.vetRecord.forwarding.expiresNever")}
      </Text>

      <View style={{ gap: SPACING.xs }}>
        <Text style={[TYPE.caption, { fontWeight: "700", color: COLORS.warmBrown }]}>
          {t("health.vetRecord.forwarding.lasts")}
        </Text>
        <View style={{ flexDirection: "row", gap: SPACING.sm }}>
          {[7, 30, 90].map((days) => {
            const chosen = daysLeft === days;
            return (
              <PressableScale
                key={days}
                accessibilityRole="button"
                accessibilityState={{ selected: chosen }}
                testID={`forwarding-address-days-${days}`}
                onPress={() => setExpiry(days)}
                disabled={settingExpiry}
                style={{
                  flex: 1,
                  alignItems: "center",
                  borderRadius: RADIUS.control,
                  paddingVertical: 8,
                  backgroundColor: chosen ? COLORS.coral + "15" : "transparent",
                  borderWidth: 1,
                  borderColor: chosen ? COLORS.coral : MATERIALS.hairline,
                }}
              >
                <Text
                  style={[
                    TYPE.caption,
                    { fontWeight: chosen ? "800" : "600", color: chosen ? COLORS.coral : COLORS.warmBrown },
                  ]}
                >
                  {t("health.vetRecord.forwarding.days", { days })}
                </Text>
              </PressableScale>
            );
          })}
        </View>
      </View>

      <View style={{ flexDirection: "row", gap: SPACING.sm }}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t("health.vetRecord.forwarding.copy")}
          testID="forwarding-address-copy"
          onPress={copy}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: SPACING.sm,
            borderRadius: RADIUS.control,
            paddingVertical: 12,
            backgroundColor: COLORS.coral + "15",
            borderWidth: 1,
            borderColor: COLORS.coral,
          }}
        >
          <Copy size={16} color={COLORS.coral} />
          <Text style={[TYPE.footnote, { fontWeight: "800", color: COLORS.coral }]}>
            {copied ? t("health.vetRecord.forwarding.copied") : t("health.vetRecord.forwarding.copy")}
          </Text>
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t("health.vetRecord.forwarding.change")}
          testID="forwarding-address-change"
          onPress={askToReplace}
          disabled={changing}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: SPACING.sm,
            borderRadius: RADIUS.control,
            paddingVertical: 12,
            paddingHorizontal: SPACING.md,
            borderWidth: 1,
            borderColor: MATERIALS.hairline,
          }}
        >
          {changing ? (
            <ActivityIndicator size="small" color={COLORS.warmBrown} />
          ) : (
            <RefreshCw size={16} color={COLORS.warmBrown} />
          )}
          <Text style={[TYPE.footnote, { fontWeight: "700", color: COLORS.warmBrown }]}>
            {t("health.vetRecord.forwarding.change")}
          </Text>
        </PressableScale>
      </View>
        </>
      )}
    </View>
  );
}

export default ForwardingAddressCard;
