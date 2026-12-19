import React, { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, TextInput, Alert } from "react-native";
import { useTranslation } from "react-i18next";
import { Mail, KeyRound, UserRound, Check, X } from "lucide-react-native";
import { COLORS } from "@/constants/theme";
import { useAuthStore } from "@/utils/auth/store";
import { friendlyErrorMessage } from "@/utils/appAlert";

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
  // The name other pet parents and businesses see (user_profiles.full_name — the same column
  // GET/PATCH /api/user-profile already reads and writes).
  const [fullName, setFullName] = useState(null);
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [savingName, setSavingName] = useState(false);

  useEffect(() => {
    if (!email) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/user-profile");
        const data = res.ok ? await res.json() : null;
        if (!cancelled) setFullName(data?.profile?.full_name || "");
      } catch {
        // No name to show yet — the row below falls back to the placeholder.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [email]);

  // Without an email (a session from before the token carried one) there is nothing to show or send to.
  if (!email) return null;

  const startEditName = () => {
    setNameInput(fullName || "");
    setEditingName(true);
  };

  const saveName = async () => {
    const trimmed = nameInput.trim();
    if (!trimmed) {
      Alert.alert(t("common.error"), t("settings.editNameRequired"));
      return;
    }
    setSavingName(true);
    try {
      const res = await fetch("/api/user-profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full_name: trimmed }),
      });
      // A message friendlyErrorMessage recognizes as technical (status code), so it always shows
      // the localized fallback below rather than leaking this raw text.
      if (!res.ok) throw new Error(`user-profile PATCH failed with status ${res.status}`);
      setFullName(trimmed);
      setEditingName(false);
    } catch (e) {
      Alert.alert(t("common.error"), friendlyErrorMessage(e, "settings.editNameError"));
    } finally {
      setSavingName(false);
    }
  };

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
      {editingName ? (
        <View testID="edit-name-form" style={[rowStyle, { alignItems: "flex-start" }]}>
          <View style={iconBox}>
            <UserRound size={18} color={COLORS.mutedBrown} />
          </View>
          <View style={{ flex: 1 }}>
            <TextInput
              testID="edit-name-input"
              accessibilityLabel={t("settings.editNameLabel")}
              value={nameInput}
              onChangeText={setNameInput}
              placeholder={t("settings.editNamePlaceholder")}
              autoCapitalize="words"
              autoFocus
              style={{ fontSize: 15, color: COLORS.warmBrown, fontWeight: "600", padding: 0 }}
            />
            <View style={{ flexDirection: "row", gap: 16, marginTop: 10 }}>
              <TouchableOpacity
                testID="edit-name-save"
                accessibilityRole="button"
                accessibilityLabel={t("settings.editNameSave")}
                disabled={savingName}
                onPress={saveName}
                style={{ flexDirection: "row", alignItems: "center", gap: 4, opacity: savingName ? 0.5 : 1 }}
              >
                <Check size={16} color={COLORS.coral} />
                <Text style={{ fontSize: 14, color: COLORS.coral, fontWeight: "700" }}>
                  {savingName ? t("settings.editNameSaving") : t("settings.editNameSave")}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="edit-name-cancel"
                accessibilityRole="button"
                accessibilityLabel={t("common.cancel")}
                disabled={savingName}
                onPress={() => setEditingName(false)}
                style={{ flexDirection: "row", alignItems: "center", gap: 4, opacity: savingName ? 0.5 : 1 }}
              >
                <X size={16} color={COLORS.mutedBrown} />
                <Text style={{ fontSize: 14, color: COLORS.mutedBrown, fontWeight: "700" }}>
                  {t("common.cancel")}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      ) : (
        <TouchableOpacity
          testID="edit-name"
          accessibilityRole="button"
          accessibilityLabel={`${t("settings.yourName")}, ${fullName || ""}`}
          onPress={startEditName}
          style={rowStyle}
        >
          <View style={iconBox}>
            <UserRound size={18} color={COLORS.mutedBrown} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 12, color: COLORS.mutedBrown, fontWeight: "600" }}>
              {t("settings.yourName")}
            </Text>
            <Text
              numberOfLines={1}
              style={{ fontSize: 15, color: COLORS.warmBrown, fontWeight: "600", marginTop: 2 }}
            >
              {fullName || t("settings.editNamePlaceholder")}
            </Text>
          </View>
        </TouchableOpacity>
      )}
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
