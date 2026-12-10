// CarePlansSection — treatment reminders a vet sent (0177, docs/vet-care-plans.md), on Health > Today.
//
//   • Waiting: what the vet prescribed (medicine, dose, how often, how long, instructions) with Accept, Change times and
//     Decline. Nothing reminds until the owner (or family) accepts: no one can fill the phone with reminders.
//   • Accepting checks the phone's notifications first: off → the pop-up to turn them on; still off → it is accepted
//     anyway and a warning card stays here (with "Turn on") while the treatment runs.
//   • The accepted treatment is an ordinary medication routine: paused, edited or deleted from Reminders.
//   • The vet's name is tappable: Chat (with a first line already written) or View profile (useVetContact).
//   • The vet changed a treatment (0188): the owner never edits what a vet prescribed. A change to an accepted treatment
//     shows here, each field old (struck through) against new, with Accept change and Decline only; nothing on the phone
//     changes until it is accepted. A change made before the owner answered shows on the waiting card.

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
import { formatDisplayDate } from "@/utils/canonicalDateTime";
import { getNotificationPermissionGranted, requestNotificationPermissions } from "@/utils/notifications";
import { useVetContact } from "./useVetContact";

const REFUSALS = ["expired", "access_ended", "not_waiting"];

/** "08:00 · 20:00 · for 7 days" in the app language. Exported for tests. */
export function scheduleLine(t, plan) {
  const times = (plan.times ?? []).join(" · ");
  return plan.durationDays
    ? t("carePlans.scheduleDays", { times, count: plan.durationDays })
    : t("carePlans.scheduleOngoing", { times });
}

const CHANGE_FIELDS = ["title", "dose", "times", "duration_days", "start_date", "instructions"];

/** One change as [{ field, label, from, to }] in the app language (0188). Exported for tests. */
export function changeRows(t, values) {
  const text = (field, v) => {
    if (v == null || v === "" || (Array.isArray(v) && v.length === 0)) {
      return field === "duration_days" ? t("carePlans.change.ongoing") : t("carePlans.change.empty");
    }
    if (field === "times") return [].concat(v).join(" · ");
    if (field === "duration_days") return t("carePlans.change.days", { count: Number(v) });
    if (field === "start_date") return formatDisplayDate(v) || String(v);
    return String(v);
  };
  return CHANGE_FIELDS.filter((f) => values && values[f]).map((f) => ({
    field: f,
    label: t(`carePlans.change.field.${f}`),
    from: text(f, values[f].old),
    to: text(f, values[f].new),
  }));
}

/** Old (struck through) against new, one block per field. */
function ChangeRows({ t, values, testID }) {
  return (
    <View style={{ gap: SPACING.sm }} testID={testID}>
      {changeRows(t, values).map((r) => (
        <View key={r.field} accessible accessibilityLabel={t("carePlans.change.a11y", r)}>
          <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, fontWeight: "700" }]}>{r.label}</Text>
          <Text style={[TYPE.callout, { color: COLORS.mutedBrown, textDecorationLine: "line-through" }]}>
            {t("carePlans.change.before")} {r.from}
          </Text>
          <Text style={[TYPE.callout, { color: COLORS.warmBrown, fontWeight: "700" }]}>
            {t("carePlans.change.now")} {r.to}
          </Text>
        </View>
      ))}
    </View>
  );
}

function Button({ label, onPress, primary, block, disabled, testID }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={{
        flex: block ? 1 : undefined,
        alignItems: "center",
        minHeight: 44,
        justifyContent: "center",
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderRadius: RADIUS.control,
        backgroundColor: primary ? COLORS.coral : "transparent",
        borderWidth: primary ? 0 : 1,
        borderColor: COLORS.peach,
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[TYPE.callout, { fontWeight: "700", color: primary ? COLORS.cream : COLORS.warmBrown }]}
      >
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
  const contactVet = useVetContact();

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
  const changed = plans.filter((p) => p.status === "accepted" && p.pendingChange);
  if (waiting.length === 0 && changed.length === 0 && !(granted === false && running.length > 0)) {
    return <InlineNotice notice={notice} />;
  }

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

  const answerChange = async (plan, accept) => {
    setBusyId(`change-${plan.id}`);
    try {
      const res = await answerCarePlan(plan.id, {
        action: accept ? "accept_change" : "decline_change",
        changeId: plan.pendingChange.id,
      });
      if (!res.ok) return refused(res.code);
      if (accept) refresh(plan.petId);
      else queryClient.invalidateQueries({ queryKey: CARE_PLANS_KEY });
      showNotice(t(accept ? "carePlans.change.accepted" : "carePlans.change.declined"));
    } finally {
      setBusyId(null);
    }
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
        const vetName = plan.providerName || t("carePlans.yourVet");
        const petName = plan.petName || t("carePlans.yourDog");
        return (
          // Stands out like a due reminder: coral edge, a tinted header band, the vet's ask on top, then the details in
          // their own block and a full-width Accept (the cramped one-row card read like any other note).
          <Card
            key={plan.id}
            testID={`care-plan-${plan.id}`}
            borderColor={COLORS.coral + "80"}
            style={{ borderWidth: 1.5, overflow: "hidden" }}
          >
            <View
              style={{
                backgroundColor: COLORS.coral + "14",
                paddingHorizontal: SPACING.lg,
                paddingTop: SPACING.md,
                paddingBottom: SPACING.md,
                flexDirection: "row",
                gap: SPACING.md,
                alignItems: "center",
              }}
            >
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  backgroundColor: COLORS.coral,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Pill size={20} color={COLORS.cream} />
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    TYPE.caption,
                    { color: COLORS.coral, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6 },
                  ]}
                >
                  {t("carePlans.badge")}
                </Text>
                <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
                  {t("carePlans.sentTitle", { vet: vetName, name: petName })}
                </Text>
              </View>
            </View>

            <View style={{ padding: SPACING.lg, gap: SPACING.md }}>
              <View style={{ backgroundColor: COLORS.sand, borderRadius: RADIUS.control, padding: SPACING.md, gap: 4 }}>
                <Text style={[TYPE.body, { color: COLORS.warmBrown, fontWeight: "700" }]}>
                  {plan.dose ? `${plan.title} · ${plan.dose}` : plan.title}
                </Text>
                <Text style={[TYPE.callout, { color: COLORS.warmBrown }]}>{scheduleLine(t, plan)}</Text>
                {!!plan.instructions && (
                  <Text style={[TYPE.callout, { color: COLORS.mutedBrown }]}>{plan.instructions}</Text>
                )}
              </View>

              {(plan.changes ?? [])
                .filter((c) => c.status === "applied")
                .slice(0, 1)
                .map((c) => (
                  <View key={c.id} style={{ gap: SPACING.xs }} testID={`care-plan-applied-${plan.id}`}>
                    <Text style={[TYPE.footnote, { color: COLORS.coral, fontWeight: "700" }]}>
                      {t("carePlans.change.updatedByVet", { vet: vetName })}
                    </Text>
                    <ChangeRows t={t} values={c.values} />
                  </View>
                ))}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("carePlans.contactVetA11y", { vet: vetName })}
                testID={`care-plan-vet-${plan.id}`}
                onPress={() =>
                  contactVet({
                    providerId: plan.providerId,
                    providerSlug: plan.providerSlug,
                    providerName: plan.providerName,
                    medicine: plan.title,
                    petName: plan.petName,
                  })
                }
                hitSlop={6}
              >
                <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>
                  {plan.sentByName
                    ? t("carePlans.sentByAt", { name: plan.sentByName, vet: vetName })
                    : t("carePlans.from", { vet: vetName })}{" "}
                  <Text style={{ color: COLORS.coral, fontWeight: "700" }}>{t("carePlans.askVet")}</Text>
                </Text>
              </Pressable>

              {isChanging && (
                <View>
                  <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginBottom: SPACING.xs }]}>
                    {t("carePlans.firstDoseAt")}
                  </Text>
                  <TimeField
                    value={changing[plan.id] || plan.times?.[0] || "08:00"}
                    onChange={(v) => setChanging((c) => ({ ...c, [plan.id]: v }))}
                  />
                </View>
              )}

              <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>{t("carePlans.nothingUntilAccept")}</Text>

              <Button
                primary
                block
                disabled={busy}
                label={t("carePlans.accept")}
                onPress={() => accept(plan)}
                testID={`care-plan-accept-${plan.id}`}
              />
              <View style={{ flexDirection: "row", gap: SPACING.sm }}>
                {!isChanging && (
                  <Button
                    block
                    disabled={busy}
                    label={t("carePlans.changeTimes")}
                    onPress={() => setChanging((c) => ({ ...c, [plan.id]: plan.times?.[0] || "08:00" }))}
                    testID={`care-plan-change-${plan.id}`}
                  />
                )}
                <Button
                  block
                  disabled={busy}
                  label={t("carePlans.decline")}
                  onPress={() => decline(plan)}
                  testID={`care-plan-decline-${plan.id}`}
                />
              </View>
            </View>
          </Card>
        );
      })}
      {changed.map((plan) => {
        const busy = busyId === `change-${plan.id}`;
        const vetName = plan.providerName || t("carePlans.yourVet");
        const petName = plan.petName || t("carePlans.yourDog");
        return (
          <Card
            key={`change-${plan.id}`}
            testID={`care-plan-vetchange-${plan.id}`}
            borderColor={COLORS.coral + "80"}
            style={{ borderWidth: 1.5, overflow: "hidden" }}
          >
            <View
              style={{
                backgroundColor: COLORS.coral + "14",
                paddingHorizontal: SPACING.lg,
                paddingVertical: SPACING.md,
                flexDirection: "row",
                gap: SPACING.md,
                alignItems: "center",
              }}
            >
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  backgroundColor: COLORS.coral,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Pill size={20} color={COLORS.cream} />
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    TYPE.caption,
                    { color: COLORS.coral, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6 },
                  ]}
                >
                  {t("carePlans.change.badge")}
                </Text>
                <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
                  {t("carePlans.change.title", { vet: vetName, name: petName, medicine: plan.title })}
                </Text>
              </View>
            </View>
            <View style={{ padding: SPACING.lg, gap: SPACING.md }}>
              <View style={{ backgroundColor: COLORS.sand, borderRadius: RADIUS.control, padding: SPACING.md }}>
                <ChangeRows t={t} values={plan.pendingChange.values} testID={`care-plan-vetchange-rows-${plan.id}`} />
              </View>
              {!!plan.pendingChange.changedByName && (
                <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>
                  {t("carePlans.sentByAt", { name: plan.pendingChange.changedByName, vet: vetName })}
                </Text>
              )}
              <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>{t("carePlans.change.nothingUntilAccept")}</Text>
              <Button
                primary
                block
                disabled={busy}
                label={t("carePlans.change.accept")}
                onPress={() => answerChange(plan, true)}
                testID={`care-plan-vetchange-accept-${plan.id}`}
              />
              <View style={{ flexDirection: "row" }}>
                <Button
                  block
                  disabled={busy}
                  label={t("carePlans.change.decline")}
                  onPress={() => answerChange(plan, false)}
                  testID={`care-plan-vetchange-decline-${plan.id}`}
                />
              </View>
            </View>
          </Card>
        );
      })}
      <InlineNotice notice={notice} />
    </View>
  );
}

export default CarePlansSection;
