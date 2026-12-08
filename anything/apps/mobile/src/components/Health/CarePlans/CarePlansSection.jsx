// CarePlansSection — treatment reminders a vet sent (0177, docs/vet-care-plans.md), on Health > Today.
//
//   • Waiting: what the vet prescribed (medicine, dose, how often, how long, instructions) with Accept, Change times and
//     Decline. Nothing reminds until the owner (or family) accepts: no one can fill the phone with reminders.
//   • Accepting checks the phone's notifications first: off → the pop-up to turn them on; still off → it is accepted
//     anyway and a warning card stays here (with "Turn on") while the treatment runs.
//   • The accepted treatment is an ordinary medication routine: paused, edited or deleted from Reminders.

import React, { useCallback, useEffect, useState } from "react";
import { Alert, AppState, Pressable, Text, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { BellOff, Pill } from "lucide-react-native";
import { Card } from "@/components/ui/Card";
import TimeField from "@/components/TimeField";
import InlineNotice, { useInlineNotice } from "@/components/ui/InlineNotice";
import { COLORS, SPACING, TYPE, RADIUS } from "@/constants/theme";
import { CARE_PLANS_KEY, answerCarePlan, useCarePlans } from "@/hooks/useCarePlans";
import useRoutinesStore from "@/store/routinesStore";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { getNotificationPermissionGranted, requestNotificationPermissions } from "@/utils/notifications";

const REFUSALS = ["expired", "access_ended", "not_waiting"];

/** "08:00 · 20:00 · for 7 days" in the app language. Exported for tests. */
export function scheduleLine(t, plan) {
  const times = (plan.times ?? []).join(" · ");
  return plan.durationDays
    ? t("carePlans.scheduleDays", { times, count: plan.durationDays })
    : t("carePlans.scheduleOngoing", { times });
}

function Button({ label, onPress, primary, disabled, testID }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={{
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderRadius: RADIUS.control,
        backgroundColor: primary ? COLORS.coral : "transparent",
        borderWidth: primary ? 0 : 1,
        borderColor: COLORS.peach,
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <Text style={[TYPE.callout, { fontWeight: "700", color: primary ? COLORS.cream : COLORS.warmBrown }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function CarePlansSection({ currentPetId }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data } = useCarePlans();
  const loadRoutines = useRoutinesStore((s) => s.loadRoutines);
  const [notice, showNotice] = useInlineNotice();
  const [busyId, setBusyId] = useState(null);
  const [changing, setChanging] = useState({}); // planId → first time chosen with "Change times"
  const [granted, setGranted] = useState(null);

  const checkPermission = useCallback(async () => {
    setGranted(await getNotificationPermissionGranted());
  }, []);
  useEffect(() => {
    checkPermission();
    // Coming back from the phone's settings re-reads it, so the warning goes away by itself.
    const sub = AppState.addEventListener?.("change", (s) => {
      if (s === "active") checkPermission();
    });
    return () => sub?.remove?.();
  }, [checkPermission]);

  const plans = data?.plans ?? [];
  const waiting = plans.filter((p) => p.status === "waiting");
  const running = plans.filter((p) => p.running);
  if (waiting.length === 0 && !(granted === false && running.length > 0)) return <InlineNotice notice={notice} />;

  const refresh = (petId) => {
    queryClient.invalidateQueries({ queryKey: CARE_PLANS_KEY });
    const shown = currentPetId != null && String(currentPetId) === String(petId);
    loadRoutines?.(petId, shown ? { silent: true } : { background: true });
  };

  const refused = (code) => {
    const key = REFUSALS.includes(code) ? code : "failed";
    Alert.alert(t("carePlans.refusedTitle"), t(`carePlans.refused.${key}`));
    queryClient.invalidateQueries({ queryKey: CARE_PLANS_KEY });
  };

  const accept = async (plan) => {
    setBusyId(plan.id);
    try {
      // The phone must be able to ring: ask first (the pop-up), then accept either way.
      let canRing = await getNotificationPermissionGranted();
      if (!canRing) canRing = await requestNotificationPermissions({ fromUserAction: true });
      setGranted(canRing);
      const firstTime = changing[plan.id];
      const res = await answerCarePlan(plan.id, {
        action: "accept",
        firstTime: firstTime || undefined,
        today: getLocalPostDateString(),
      });
      if (!res.ok) return refused(res.code);
      refresh(plan.petId);
      showNotice(
        canRing
          ? t("carePlans.accepted", { name: plan.petName || t("carePlans.yourDog") })
          : t("carePlans.acceptedSilent"),
      );
    } finally {
      setBusyId(null);
    }
  };

  const decline = (plan) => {
    const send = async (reason) => {
      setBusyId(plan.id);
      try {
        const res = await answerCarePlan(plan.id, { action: "decline", reason });
        if (!res.ok) return refused(res.code);
        queryClient.invalidateQueries({ queryKey: CARE_PLANS_KEY });
        showNotice(t("carePlans.declined"));
      } finally {
        setBusyId(null);
      }
    };
    Alert.alert(t("carePlans.declineTitle"), t("carePlans.declineBody"), [
      { text: t("carePlans.reason.already_giving"), onPress: () => send("already_giving") },
      { text: t("carePlans.reason.wrong_pet"), onPress: () => send("wrong_pet") },
      { text: t("carePlans.reason.other"), onPress: () => send("other") },
      { text: t("common.cancel", "Cancel"), style: "cancel" },
    ]);
  };

  const turnOn = async () => {
    setGranted(await requestNotificationPermissions({ fromUserAction: true }));
  };

  return (
    <View style={{ marginBottom: SPACING.xxl, gap: SPACING.lg }} testID="care-plans-section">
      {granted === false && running.length > 0 && (
        <Card testID="care-plans-off-warning" style={{ borderWidth: 1, borderColor: COLORS.coral }}>
          <View style={{ flexDirection: "row", gap: SPACING.sm, alignItems: "center", marginBottom: SPACING.xs }}>
            <BellOff size={18} color={COLORS.coral} />
            <Text style={[TYPE.headline, { color: COLORS.warmBrown, flex: 1 }]}>{t("carePlans.offTitle")}</Text>
          </View>
          <Text style={[TYPE.callout, { color: COLORS.mutedBrown, marginBottom: SPACING.md }]}>
            {t("carePlans.offBody", {
              items: running.map((p) => `${p.title} (${p.petName || t("carePlans.yourDog")})`).join(", "),
            })}
          </Text>
          <View style={{ flexDirection: "row" }}>
            <Button primary label={t("carePlans.turnOn")} onPress={turnOn} testID="care-plans-turn-on" />
          </View>
        </Card>
      )}

      {waiting.map((plan) => {
        const busy = busyId === plan.id;
        const isChanging = Object.prototype.hasOwnProperty.call(changing, plan.id);
        return (
          <Card key={plan.id} testID={`care-plan-${plan.id}`}>
            <View style={{ flexDirection: "row", gap: SPACING.sm, alignItems: "center", marginBottom: SPACING.xs }}>
              <Pill size={18} color={COLORS.coral} />
              <Text style={[TYPE.headline, { color: COLORS.warmBrown, flex: 1 }]}>
                {t("carePlans.sentTitle", {
                  vet: plan.providerName || t("carePlans.yourVet"),
                  name: plan.petName || t("carePlans.yourDog"),
                })}
              </Text>
            </View>
            <Text style={[TYPE.body, { color: COLORS.warmBrown, fontWeight: "700" }]}>
              {plan.dose ? `${plan.title} · ${plan.dose}` : plan.title}
            </Text>
            <Text style={[TYPE.callout, { color: COLORS.warmBrown }]}>{scheduleLine(t, plan)}</Text>
            {!!plan.instructions && (
              <Text style={[TYPE.callout, { color: COLORS.mutedBrown, marginTop: SPACING.xs }]}>{plan.instructions}</Text>
            )}
            {!!plan.sentByName && (
              <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: SPACING.xs }]}>
                {t("carePlans.sentBy", { name: plan.sentByName })}
              </Text>
            )}
            {isChanging && (
              <View style={{ marginTop: SPACING.md }}>
                <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginBottom: SPACING.xs }]}>
                  {t("carePlans.firstDoseAt")}
                </Text>
                <TimeField
                  value={changing[plan.id] || plan.times?.[0] || "08:00"}
                  onChange={(v) => setChanging((c) => ({ ...c, [plan.id]: v }))}
                />
              </View>
            )}
            <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: SPACING.md }]}>
              {t("carePlans.nothingUntilAccept")}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm, marginTop: SPACING.md }}>
              <Button
                primary
                disabled={busy}
                label={t("carePlans.accept")}
                onPress={() => accept(plan)}
                testID={`care-plan-accept-${plan.id}`}
              />
              {!isChanging && (
                <Button
                  disabled={busy}
                  label={t("carePlans.changeTimes")}
                  onPress={() => setChanging((c) => ({ ...c, [plan.id]: plan.times?.[0] || "08:00" }))}
                  testID={`care-plan-change-${plan.id}`}
                />
              )}
              <Button
                disabled={busy}
                label={t("carePlans.decline")}
                onPress={() => decline(plan)}
                testID={`care-plan-decline-${plan.id}`}
              />
            </View>
          </Card>
        );
      })}
      <InlineNotice notice={notice} />
    </View>
  );
}

export default CarePlansSection;
