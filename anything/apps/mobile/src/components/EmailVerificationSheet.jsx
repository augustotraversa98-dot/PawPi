import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import { Button } from "@/components/ui";
import { COLORS, TYPE } from "@/constants/theme";
import useEmailVerificationStore from "@/store/emailVerificationStore";

// "Confirm your email" — shown when a paid feature (Quick add voice, AI document reading) answers 403 email_unverified
// for a NEW email + password account (anything/apps/web/src/app/api/utils/emailVerification.js). Mounted once in the root
// layout; the fetch wrapper opens it. Opening it sends the code at once (no "Send code" step), the field takes the 6 digits
// (iOS/Android offer the code from Mail/SMS), and a full code confirms by itself.

const CODE_LENGTH = 6;

async function postJson(path, body) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export function EmailVerificationSheet() {
  const { t, i18n } = useTranslation();
  const open = useEmailVerificationStore((s) => s.open);
  const hide = useEmailVerificationStore((s) => s.hide);
  const [code, setCode] = useState("");
  const [maskedEmail, setMaskedEmail] = useState(null);
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(null);
  const [resent, setResent] = useState(false);
  const checkingRef = useRef(false);

  const lang = i18n.language?.startsWith("es") ? "es" : "en";

  const finish = useCallback(() => {
    hide();
    Alert.alert(t("emailVerify.doneTitle"), t("emailVerify.doneBody"));
  }, [hide, t]);

  const send = useCallback(
    async ({ again = false } = {}) => {
      setSending(true);
      setError(null);
      try {
        const { ok, status, data } = await postJson("/api/account/email-verification/send", { lang });
        if (data?.verified) {
          finish();
          return;
        }
        if (ok) {
          setMaskedEmail(data?.email ?? null);
          if (again) setResent(true);
        } else if (status === 429) {
          setError(t("emailVerify.tooMany"));
        } else {
          setError(t("emailVerify.sendFailed"));
        }
      } catch {
        setError(t("emailVerify.sendFailed"));
      } finally {
        setSending(false);
      }
    },
    [finish, lang, t],
  );

  // Every time the sheet opens (and only then): start clean and send the code straight away. `send` is read through a ref
  // so a new `t` / language identity can never re-send (each send spends one of the 5 an hour).
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    if (!open) return;
    setCode("");
    setError(null);
    setResent(false);
    setMaskedEmail(null);
    sendRef.current();
  }, [open]);

  const confirm = useCallback(
    async (value) => {
      if (checkingRef.current || value.length !== CODE_LENGTH) return;
      checkingRef.current = true;
      setChecking(true);
      setError(null);
      try {
        const { ok, status, data } = await postJson("/api/account/email-verification/confirm", { code: value });
        if (ok && data?.verified) {
          finish();
          return;
        }
        setCode("");
        if (status === 429) setError(t("emailVerify.tooMany"));
        else if (data?.code === "code_expired") setError(t("emailVerify.expired"));
        else setError(t("emailVerify.wrongCode"));
      } catch {
        setError(t("emailVerify.checkFailed"));
      } finally {
        checkingRef.current = false;
        setChecking(false);
      }
    },
    [finish, t],
  );

  const onChangeCode = (text) => {
    const digits = String(text).replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(digits);
    if (error) setError(null);
    if (digits.length === CODE_LENGTH) confirm(digits);
  };

  if (!open) return null;

  return (
    <KeyboardSafeSheet
      visible={open}
      onRequestClose={hide}
      fit
      busy={checking}
      testID="email-verification-sheet"
      header={
        <View style={{ paddingHorizontal: 24, paddingTop: 20, paddingBottom: 4 }}>
          <Text style={[TYPE.title, { color: COLORS.warmBrown }]}>{t("emailVerify.title")}</Text>
        </View>
      }
      contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 12 }}
      footer={
        <View style={{ paddingHorizontal: 24, paddingTop: 8, gap: 8 }}>
          <Button
            title={t("emailVerify.confirm")}
            onPress={() => confirm(code)}
            disabled={code.length !== CODE_LENGTH}
            loading={checking}
            testID="email-verification-confirm"
          />
          <Button title={t("emailVerify.notNow")} variant="ghost" onPress={hide} testID="email-verification-close" />
        </View>
      }
    >
      <Text style={[TYPE.body, { color: COLORS.mutedBrown, marginBottom: 16 }]}>
        {maskedEmail ? t("emailVerify.bodyWithEmail", { email: maskedEmail }) : t("emailVerify.body")}
      </Text>
      <TextInput
        value={code}
        onChangeText={onChangeCode}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        maxLength={CODE_LENGTH}
        autoFocus
        editable={!checking}
        placeholder="000000"
        placeholderTextColor={COLORS.peach}
        accessibilityLabel={t("emailVerify.codeLabel")}
        testID="email-verification-code"
        style={{
          backgroundColor: COLORS.card,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: error ? COLORS.coral : COLORS.sand,
          paddingVertical: 14,
          textAlign: "center",
          fontSize: 28,
          fontWeight: "800",
          letterSpacing: 8,
          color: COLORS.warmBrown,
        }}
      />
      {error ? (
        <Text style={[TYPE.callout, { color: COLORS.terracotta, marginTop: 10 }]} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      <Pressable
        onPress={() => send({ again: true })}
        disabled={sending}
        accessibilityRole="button"
        testID="email-verification-resend"
        style={{ marginTop: 14, alignSelf: "flex-start", paddingVertical: 6 }}
      >
        <Text style={[TYPE.subhead, { color: sending ? COLORS.mutedBrown : COLORS.coral }]}>
          {sending ? t("emailVerify.sending") : resent ? t("emailVerify.resent") : t("emailVerify.resend")}
        </Text>
      </Pressable>
    </KeyboardSafeSheet>
  );
}

export default EmailVerificationSheet;
