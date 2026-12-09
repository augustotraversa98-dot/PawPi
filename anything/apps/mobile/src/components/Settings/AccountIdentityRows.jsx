import React, { useState } from "react";
import { View, Text, TouchableOpacity, Alert } from "react-native";
import { useTranslation } from "react-i18next";
import { Mail, KeyRound } from "lucide-react-native";
import { COLORS } from "@/constants/theme";
import { useAuthStore } from "@/utils/auth/store";

// Settings → Account: which email this phone is signed in with, and a way to change the password.
//
// Change password reuses the existing, reviewed reset flow instead of a new auth endpoint: it asks
// POST /api/account/forgot-password to email a one-time link to the SIGNED-IN address, and the
// person picks the new password on the existing /account/reset-password page. The app never
// handles a password. That flow already enforces the sign-up strength rule, throttles per hour,
// answers the same way for every address, and signs the account out of its other sessions once
// the password changes. Accounts that signed up with Google or Apple get a password this way too
// (the 0069 helper adds the credentials login when there is none).

export const FORGOT_PASSWORD_PATH = "/api/account/forgot-password";

export function useSignedInEmail() {
  const email = useAuthStore((s) => s.auth?.user?.email);
  return typeof email === "string" && email.trim() ? email.trim() : null;
}

export default function AccountIdentityRows() {
  const { t, i18n } = useTranslation();
  const email = useSignedInEmail();
  const [sending, setSending] = useState(false);

  // Without an email (a session from before the token carried one) there is nothing to show or send to.
  if (!email) return null;

  const sendLink = async () => {
    setSending(true);
    try {
      const res = await fetch(FORGOT_PASSWORD_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The email (and the reset page it links to) follow the app language.
        body: JSON.stringify({ email, lang: String(i18n?.language || "").startsWith("en") ? "en" : "es" }),
      });
      if (!res.ok) throw new Error("reset link request failed");
      Alert.alert(t("settings.changePasswordSentTitle"), t("settings.changePasswordSentBody", { email }));
    } catch {
      Alert.alert(t("settings.changePasswordErrorTitle"), t("common.pleaseTryAgain"));
    } finally {
      setSending(false);
    }
  };

  const confirmChangePassword = () => {
    Alert.alert(t("settings.changePasswordConfirmTitle"), t("settings.changePasswordConfirmBody", { email }), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("settings.changePasswordSend"), onPress: sendLink },
    ]);
  };

  const iconBox = {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: COLORS.sand,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 14,
    borderWidth: 1,
    borderColor: COLORS.peach,
  };
  const rowStyle = {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.peach,
  };

  return (
    <>
      <View
        testID="signed-in-email"
        style={rowStyle}
        accessible
        accessibilityLabel={`${t("settings.signedInAs")}, ${email}`}
      >
        <View style={iconBox}>
          <Mail size={18} color={COLORS.mutedBrown} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 12, color: COLORS.mutedBrown, fontWeight: "600" }}>
            {t("settings.signedInAs")}
          </Text>
          <Text
            selectable
            numberOfLines={1}
            ellipsizeMode="middle"
            style={{ fontSize: 15, color: COLORS.warmBrown, fontWeight: "600", marginTop: 2 }}
          >
            {email}
          </Text>
        </View>
      </View>
      <TouchableOpacity
        testID="change-password"
        accessibilityRole="button"
        accessibilityLabel={t("settings.changePassword")}
        accessibilityState={{ disabled: sending, busy: sending }}
        disabled={sending}
        onPress={confirmChangePassword}
        style={[rowStyle, { opacity: sending ? 0.5 : 1 }]}
      >
        <View style={iconBox}>
          <KeyRound size={18} color={COLORS.mutedBrown} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 15, color: COLORS.warmBrown, fontWeight: "600" }}>
            {sending ? t("settings.changePasswordSending") : t("settings.changePassword")}
          </Text>
          <Text style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 2 }}>
            {t("settings.changePasswordHint")}
          </Text>
        </View>
      </TouchableOpacity>
    </>
  );
}
