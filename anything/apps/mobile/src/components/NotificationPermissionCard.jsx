import React, { useCallback, useEffect, useState } from "react";
import { Alert, AppState, Linking, Platform, Text, TouchableOpacity, View } from "react-native";
import * as Notifications from "expo-notifications";
import { AlertCircle, CheckCircle } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/theme";
import { withFriendlyError } from "@/utils/withFriendlyError";

/**
 * The phone's notification permission, re-read whenever the app comes back to the front (the user
 * may have just switched it on in the phone's settings). `status` is null until known.
 * `askOrOpenSettings()` asks the system once; when the answer is no (or the system will not ask
 * again) it offers the phone's settings.
 */
export function useNotificationPermission() {
  const { t } = useTranslation();
  const [status, setStatus] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const { status: next } = await Notifications.getPermissionsAsync();
      setStatus(next);
      return next;
    } catch {
      // Unknown state: keep what is shown (the card hides itself while null).
      return null;
    }
  }, []);

  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") refresh();
    });
    return () => sub?.remove?.();
  }, [refresh]);

  const askOrOpenSettings = withFriendlyError(async () => {
    const { status: existing } = await Notifications.getPermissionsAsync();
    let final = existing;
    if (existing !== "granted") {
      const { status: asked } = await Notifications.requestPermissionsAsync();
      final = asked;
    }
    setStatus(final);
    if (final === "granted") {
      Alert.alert(t("reminderSettings.enabledTitle"), t("reminderSettings.enabledBody"));
      return true;
    }
    Alert.alert(t("reminderSettings.permissionNeededTitle"), t("reminderSettings.permissionNeededBody"), [
      { text: t("reminderSettings.maybeLater"), style: "cancel" },
      {
        text: t("reminderSettings.openSettings"),
        onPress: () => {
          // iOS: the app's notification settings. Android: the app's system settings page
          // (Notifications is one tap in).
          if (Platform.OS === "ios") {
            Notifications.openSettingsAsync();
          } else {
            Linking.openSettings().catch(() => {});
          }
        },
      },
    ]);
    return false;
  });

  return { status, granted: status === "granted", refresh, askOrOpenSettings };
}

/**
 * "Notifications on / off" card with an Enable button when the phone blocks them. Shown on Settings
 * and on Reminders → Notifications, so neither shows switches that look ON while the phone blocks
 * every notification (QA 2026-12-12 R2-06). Pass `permission` from useNotificationPermission when
 * the screen also needs the status; otherwise the card reads it itself.
 */
export default function NotificationPermissionCard({ permission, hideWhenGranted = false, style }) {
  const own = useNotificationPermission();
  const { status, askOrOpenSettings } = permission || own;
  const { t } = useTranslation();
  if (!status) return null;
  const isGranted = status === "granted";
  if (isGranted && hideWhenGranted) return null;
  const StatusIcon = isGranted ? CheckCircle : AlertCircle;

  return (
    <View
      testID={isGranted ? "notif-permission-granted" : "notif-permission-blocked"}
      accessibilityLiveRegion="polite"
      style={[
        {
          backgroundColor: isGranted ? COLORS.card : COLORS.sand,
          borderRadius: 16,
          padding: 16,
          borderWidth: 1,
          borderColor: isGranted ? COLORS.peach : COLORS.coral,
          marginBottom: 20,
          flexDirection: "row",
          alignItems: "center",
        },
        style,
      ]}
    >
      <StatusIcon size={24} color={isGranted ? COLORS.warmBrown : COLORS.coral} style={{ marginRight: 12 }} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 14, fontWeight: "700", color: COLORS.warmBrown, marginBottom: 2 }}>
          {isGranted ? t("reminderSettings.statusEnabled") : t("reminderSettings.statusDisabled")}
        </Text>
        <Text style={{ fontSize: 12, color: COLORS.mutedBrown, lineHeight: 18 }}>
          {isGranted ? t("reminderSettings.statusEnabledBody") : t("reminderSettings.statusDisabledBody")}
        </Text>
      </View>
      {!isGranted && (
        <TouchableOpacity
          testID="notif-permission-enable"
          accessibilityRole="button"
          onPress={askOrOpenSettings}
          style={{ backgroundColor: COLORS.coral, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 }}
        >
          <Text style={{ fontSize: 12, fontWeight: "700", color: "#FFF" }}>{t("reminderSettings.enable")}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}
