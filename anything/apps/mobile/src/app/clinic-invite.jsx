import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react-native";
import { COLORS } from "@/constants/theme";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { clinicInviteErrorKey, clinicInviteRequest, useAcceptClinicInvite } from "@/hooks/useClinicInvite";
import { useShareRecord } from "@/hooks/useCareAccessGrants";
import useSelectedPetStore from "@/store/selectedPetStore";
import { goBackOr } from "@/utils/navigationBack";

// A vet clinic's invitation, opened with its code: who invites and for which pet, "is this the same Mango?", the check
// of the mailbox when the account uses another email, accept, and then whether to keep sharing with the clinic.
const SHARE_SECTIONS = ["profile", "vet_notes", "vaccines", "files", "lab_results"];

function Button({ title, onPress, disabled, quiet, testID }) {
  return (
    <TouchableOpacity
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[quiet ? styles.quiet : styles.button, disabled && { opacity: 0.5 }]}
    >
      <Text style={quiet ? styles.quietText : styles.buttonText}>{title}</Text>
    </TouchableOpacity>
  );
}

function SamePet({ pet, value, onChange }) {
  const { t } = useTranslation();
  const options = [
    ...pet.same_name.map((own) => [String(own.pet_id), t("clinicInvite.samePet", { name: own.name })]),
    ["new", t("clinicInvite.newPet")],
    ["skip", t("clinicInvite.skipPet")],
  ];
  return (
    <View style={{ marginTop: 18 }}>
      <Text style={styles.strong}>{t("clinicInvite.sameName", { name: pet.name })}</Text>
      {options.map(([key, label]) => (
        <TouchableOpacity
          key={key}
          testID={`choice-${pet.patient_id}-${key}`}
          accessibilityRole="radio"
          accessibilityState={{ checked: value === key }}
          onPress={() => onChange(key)}
          style={[styles.option, value === key && { borderColor: COLORS.coral }]}
        >
          <Text style={[styles.body, { flex: 1, marginTop: 0 }]}>{label}</Text>
          {value === key ? <Check size={18} color={COLORS.coral} /> : null}
        </TouchableOpacity>
      ))}
    </View>
  );
}

// Asked once, for every pet of the invitation.
function KeepSharing({ pets, providerId, clinic }) {
  const { t } = useTranslation();
  const [answer, setAnswer] = useState(null); // busy | shared | notShared | failed
  const share = useShareRecord();
  const onYes = async () => {
    setAnswer("busy");
    let failed = false;
    for (const { pet_id: petId } of pets) {
      try {
        const { outcome } = await share.mutateAsync({
          petId,
          providerId,
          sections: SHARE_SECTIONS,
          expiry: "until_revoked",
        });
        if (outcome !== "shared" && outcome !== "unchanged") failed = true;
      } catch {
        failed = true;
      }
    }
    setAnswer(failed ? "failed" : "shared");
  };
  if (answer && answer !== "busy") {
    return <Text style={styles.body}>{t(`clinicInvite.share.${answer}`, { clinic })}</Text>;
  }
  return (
    <View style={styles.card}>
      <Text style={styles.title}>{t("clinicInvite.share.title", { clinic })}</Text>
      <Text style={styles.body}>{t("clinicInvite.share.body", { name: pets.map((p) => p.name).join(", ") })}</Text>
      <Button testID="share-yes" title={t("clinicInvite.share.yes")} disabled={answer === "busy"} onPress={onYes} />
      <Button testID="share-no" quiet title={t("clinicInvite.share.no")} onPress={() => setAnswer("notShared")} />
    </View>
  );
}

export default function ClinicInviteScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams();
  const code = typeof params.code === "string" ? params.code : "";
  const setSelectedPetId = useSelectedPetStore((s) => s.setSelectedPetId);
  const accept = useAcceptClinicInvite();

  const [invite, setInvite] = useState(null);
  const [dead, setDead] = useState(null); // why it cannot be used
  const [choices, setChoices] = useState({});
  const [digits, setDigits] = useState("");
  const [digitsSent, setDigitsSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setDead(null);
    clinicInviteRequest("preview", { code })
      .then((data) => alive && setInvite(data.invite))
      .catch((error) => alive && setDead(clinicInviteErrorKey(error)));
    return () => {
      alive = false;
    };
  }, [code, attempt]);

  const sendDigits = async () => {
    setSending(true);
    setProblem(null);
    try {
      await clinicInviteRequest("confirm", { code });
      setDigitsSent(true);
    } catch (error) {
      setProblem(clinicInviteErrorKey(error));
    } finally {
      setSending(false);
    }
  };

  const onAccept = () => {
    setProblem(null);
    accept.mutate(
      { code, choices, ...(digits ? { confirm: digits } : {}) },
      {
        onSuccess: (data) => setSelectedPetId(data.pets[0].pet_id),
        onError: (error) => {
          // Something changed since this screen opened: read the invitation again.
          if (["choose_pet", "confirm_email", "confirm_phone"].includes(error.code)) setAttempt((n) => n + 1);
          else setProblem(clinicInviteErrorKey(error));
        },
      },
    );
  };

  const onNotMine = () =>
    Alert.alert(t("clinicInvite.notMine"), t("clinicInvite.notMineSure", { clinic: invite.clinic_name }), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("clinicInvite.notMineYes"),
        style: "destructive",
        onPress: async () => {
          try {
            await clinicInviteRequest("decline", { code });
            Alert.alert(t("clinicInvite.notMineThanks"), t("clinicInvite.notMineDone"));
            goBackOr(router, "/");
          } catch (error) {
            setProblem(clinicInviteErrorKey(error));
          }
        },
      },
    ]);

  const done = accept.data;
  let content;
  if (done) {
    content = (
      <>
        <Text testID="clinic-invite-done" style={styles.title}>
          {t("clinicInvite.done", { count: done.pets.length, names: done.pets.map((p) => p.name).join(", ") })}
        </Text>
        <KeepSharing pets={done.pets} providerId={done.provider_id} clinic={done.clinic_name} />
        <Button testID="clinic-invite-open" title={t("clinicInvite.open")} onPress={() => router.replace("/(tabs)")} />
      </>
    );
  } else if (dead) {
    content = (
      <>
        <Text style={styles.title}>{t(dead)}</Text>
        {dead === "clinicInvite.errors.generic" || dead === "clinicInvite.errors.too_many" ? (
          <Button title={t("common.retry")} onPress={() => setAttempt((n) => n + 1)} />
        ) : null}
      </>
    );
  } else if (!invite) {
    content = <ActivityIndicator color={COLORS.coral} style={{ marginTop: 40 }} />;
  } else {
    const unanswered = invite.pets.some((p) => p.same_name.length > 0 && !choices[p.patient_id]);
    const needsDigits = invite.needs_email_code;
    const needsPhone = invite.needs_phone_digits; // invited by WhatsApp: the end of the phone the clinic wrote to
    const ready =
      !accept.isPending && !unanswered && (!needsDigits || /^\d{6}$/.test(digits)) && (!needsPhone || /^\d{4}$/.test(digits));
    content = (
      <>
        <Text style={styles.title}>
          {t("clinicInvite.heading", { clinic: invite.clinic_name, names: invite.pets.map((p) => p.name).join(", ") })}
        </Text>
        <Text style={styles.body}>{t("clinicInvite.explain")}</Text>
        {invite.pets
          .filter((p) => p.same_name.length > 0)
          .map((pet) => (
            <SamePet
              key={pet.patient_id}
              pet={pet}
              value={choices[pet.patient_id]}
              onChange={(choice) => setChoices((all) => ({ ...all, [pet.patient_id]: choice }))}
            />
          ))}
        {needsPhone ? (
          <View style={{ marginTop: 18 }}>
            <Text style={styles.strong}>{t("clinicInvite.confirmTitle")}</Text>
            <Text style={styles.body}>{t("clinicInvite.phoneBody")}</Text>
            <TextInput
              testID="clinic-invite-phone-digits"
              accessibilityLabel={t("clinicInvite.phoneBody")}
              value={digits}
              onChangeText={(text) => setDigits(text.replace(/\D/g, "").slice(0, 4))}
              keyboardType="number-pad"
              style={styles.input}
            />
          </View>
        ) : null}
        {needsDigits ? (
          <View style={{ marginTop: 18 }}>
            <Text style={styles.strong}>{t("clinicInvite.confirmTitle")}</Text>
            <Text style={styles.body}>{t("clinicInvite.confirmBody", { email: invite.email_hint })}</Text>
            {digitsSent ? (
              <TextInput
                testID="clinic-invite-digits"
                accessibilityLabel={t("clinicInvite.confirmLabel")}
                placeholder={t("clinicInvite.confirmLabel")}
                placeholderTextColor={COLORS.mutedBrown + "80"}
                value={digits}
                onChangeText={(text) => setDigits(text.replace(/\D/g, "").slice(0, 6))}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                style={styles.input}
              />
            ) : null}
            <Button
              testID="clinic-invite-send-digits"
              quiet={digitsSent}
              disabled={sending}
              title={t(digitsSent ? "clinicInvite.confirmAgain" : "clinicInvite.confirmSend")}
              onPress={sendDigits}
            />
          </View>
        ) : null}
        {problem ? <Text accessibilityRole="alert" style={[styles.strong, { marginTop: 14 }]}>{t(problem)}</Text> : null}
        {!needsDigits || digitsSent ? (
          <Button
            testID="clinic-invite-accept"
            title={t(accept.isPending ? "clinicInvite.accepting" : "clinicInvite.accept")}
            disabled={!ready}
            onPress={onAccept}
          />
        ) : null}
        <Text style={[styles.body, { fontSize: 13 }]}>{t("clinicInvite.private")}</Text>
        <Button testID="clinic-invite-not-mine" quiet title={t("clinicInvite.notMine")} onPress={onNotMine} />
      </>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream, paddingTop: insets.top }}>
      <KeyboardAwareScrollView contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 32 }}>
        {done ? null : <Button testID="clinic-invite-close" quiet title={t("common.close")} onPress={() => goBackOr(router, "/")} />}
        <View style={styles.card}>{content}</View>
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = {
  card: {
    backgroundColor: COLORS.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.peach,
    padding: 18,
    marginTop: 12,
  },
  title: { fontSize: 20, fontWeight: "800", color: COLORS.warmBrown, lineHeight: 27 },
  strong: { fontSize: 15, fontWeight: "800", color: COLORS.warmBrown },
  body: { fontSize: 15, lineHeight: 22, color: COLORS.mutedBrown, marginTop: 8 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: COLORS.peach,
    borderRadius: 12,
    padding: 12,
    marginTop: 8,
  },
  input: {
    borderWidth: 1,
    borderColor: COLORS.peach,
    borderRadius: 12,
    padding: 12,
    marginTop: 10,
    fontSize: 20,
    letterSpacing: 4,
    color: COLORS.warmBrown,
  },
  button: { backgroundColor: COLORS.coral, borderRadius: 14, paddingVertical: 14, alignItems: "center", marginTop: 16 },
  buttonText: { color: COLORS.warmBrown, fontWeight: "800", fontSize: 16 },
  quiet: { paddingVertical: 12, alignItems: "center", marginTop: 4 },
  quietText: { color: COLORS.mutedBrown, fontWeight: "700", textDecorationLine: "underline" },
};

export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
