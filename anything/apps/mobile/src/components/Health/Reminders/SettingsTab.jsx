import React, { useState } from "react";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Alert,
} from "react-native";
import { Switch } from "@/components/ui/Switch";
import {
  Bell,
  Moon,
  Clock,
  Volume2,
  Smartphone,
} from "lucide-react-native";
import * as Notifications from "expo-notifications";
import useBottomClearance from "@/hooks/useBottomClearance";
import DogReminderSwitches from "./DogReminderSwitches";
import NotificationPermissionCard from "@/components/NotificationPermissionCard";
import { useTranslation } from "react-i18next";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  peach: COLORS.peach,
  terracotta: COLORS.terracotta,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
  sage: COLORS.sage,
  sand: COLORS.sand,
};

export default function SettingsTab() {
  const bottomClearance = useBottomClearance();
  const { t } = useTranslation();
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [timeSensitiveEnabled, setTimeSensitiveEnabled] = useState(true);
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(false);
  const SHOW_QUIET_HOURS = false;
  // Push / time-sensitive / sound switches were screen-local state that nothing read: turning
  // "Push Notifications" off still delivered every reminder, and all three reset on reopen. Hidden
  // (like quiet hours) until they are wired to the scheduler; per-dog switches below are real.
  const SHOW_UNWIRED_PREFS = false;
  const [soundEnabled, setSoundEnabled] = useState(true);
  const handleQuietHoursConfig = () => {
    Alert.alert(
      t("reminderSettings.quietHours", "Quiet Hours"),
      t("reminderSettings.quietHoursSoon", "Configure quiet hours (coming soon)"),
    );
  };

  // DEV-only: fastest on-device proof that local notifications fire at all.
  const handleSendTestNotification = async () => {
    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: t("reminderSettings.testNotifTitle", "🔔 Test notification"),
          body: t(
            "reminderSettings.testNotifBody",
            "If you see this, local notifications are working.",
          ),
        },
        // Typed DATE trigger — SDK 54 rejects a bare Date. channelId routes
        // Android to the "default" channel; iOS ignores it.
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(Date.now() + 10 * 1000),
          channelId: "default",
        },
      });
      Alert.alert(
        t("reminderSettings.testScheduledTitle", "Test scheduled"),
        t(
          "reminderSettings.testScheduledBody",
          "A test notification will fire in ~10 seconds. Background the app to see the banner.",
        ),
      );
    } catch (error) {
      Alert.alert(
        t("reminderSettings.testFailed", "Couldn't schedule test"),
        String(error?.message ?? error),
      );
    }
  };

  const SettingRow = ({
    icon: Icon,
    title,
    description,
    value,
    onValueChange,
    color,
  }) => (
    <View
      style={{
        backgroundColor: C.card,
        borderRadius: 16,
        padding: 16,
        borderWidth: 1,
        borderColor: C.peach,
        marginBottom: 12,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: (color || C.sage) + "20",
            justifyContent: "center",
            alignItems: "center",
            marginRight: 12,
          }}
        >
          <Icon size={20} color={color || C.sage} />
        </View>

        <View style={{ flex: 1 }}>
          <Text
            style={{
              fontSize: 15,
              fontWeight: "700",
              color: C.warmBrown,
              marginBottom: 2,
            }}
          >
            {title}
          </Text>
          {description && (
            <Text style={{ fontSize: 12, color: C.mutedBrown, lineHeight: 18 }}>
              {description}
            </Text>
          )}
        </View>

        <Switch
          accessibilityLabel={title}
          value={value}
          onValueChange={onValueChange}
          trackColor={{ false: C.sand, true: (color || C.sage) + "60" }}
          thumbColor={value ? color || C.sage : C.peach}
          ios_backgroundColor={C.sand}
        />
      </View>
    </View>
  );

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: bottomClearance + 16 }}>
      {/* Header */}
      <View style={{ marginBottom: 20 }}>
        <Text
          style={{
            fontSize: 20,
            fontWeight: "800",
            color: C.warmBrown,
            marginBottom: 4,
          }}
        >
          {t("reminderSettings.title", "Reminder Settings")}
        </Text>
        <Text style={{ fontSize: 14, color: C.mutedBrown, lineHeight: 20 }}>
          {t("reminderSettings.subtitle", "Customize how you receive reminders")}
        </Text>
      </View>

      {/* Permission Status */}
      <NotificationPermissionCard />

      {/* DEV-only diagnostic — fastest on-device proof local notifications fire */}
      {__DEV__ && (
        <TouchableOpacity
          accessibilityRole="button"
          onPress={handleSendTestNotification}
          style={{
            backgroundColor: C.warmBrown,
            borderRadius: 12,
            padding: 14,
            marginBottom: 20,
            alignItems: "center",
          }}
        >
          <Text style={{ fontSize: 14, fontWeight: "700", color: "#FFF" }}>
            {t("reminderSettings.sendTest", "Send test notification (10s)")}
          </Text>
        </TouchableOpacity>
      )}

      {/* Explanation */}
      <View
        style={{
          backgroundColor: C.sand,
          borderRadius: 16,
          padding: 16,
          borderWidth: 1,
          borderColor: C.peach,
          marginBottom: 20,
        }}
      >
        <Text
          style={{
            fontSize: 13,
            fontWeight: "700",
            color: C.warmBrown,
            marginBottom: 8,
          }}
        >
          {t("reminderSettings.howTitle", "How reminders work")}
        </Text>
        <Text style={{ fontSize: 13, color: C.mutedBrown, lineHeight: 19 }}>
          {t(
            "reminderSettings.howBody",
            "PawPi can remind you about feeding, walks, medication, and photo checks so your pet's care routine stays on track. Routines you create automatically generate reminders.",
          )}
        </Text>
      </View>

      {/* Per dog, on this phone only (PR5b 1D) */}
      <DogReminderSwitches />

      {SHOW_UNWIRED_PREFS && (
        <>
      {/* Notification Settings */}
      <Text
        style={{
          fontSize: 13,
          fontWeight: "700",
          color: C.mutedBrown,
          marginBottom: 12,
          textTransform: "uppercase",
          letterSpacing: 0.5,
        }}
      >
        {t("reminderSettings.preferences", "Preferences")}
      </Text>

      <SettingRow
        icon={Bell}
        title={t("reminderSettings.pushTitle", "Push Notifications")}
        description={t("reminderSettings.pushDesc", "Receive notifications for reminders")}
        value={notificationsEnabled}
        onValueChange={setNotificationsEnabled}
        color={C.coral}
      />

      <SettingRow
        icon={Clock}
        title={t("reminderSettings.timeSensitiveTitle", "Time-Sensitive Alerts")}
        description={t(
          "reminderSettings.timeSensitiveDesc",
          "Show prominent countdown for urgent reminders",
        )}
        value={timeSensitiveEnabled}
        onValueChange={setTimeSensitiveEnabled}
        color={C.coral}
      />

      <SettingRow
        icon={Volume2}
        title={t("reminderSettings.soundTitle", "Sound & Vibration")}
        description={t("reminderSettings.soundDesc", "Play sound and vibrate for reminders")}
        value={soundEnabled}
        onValueChange={setSoundEnabled}
        color={C.sage}
      />

        </>
      )}

      {/* Quiet hours is not built yet (its only action was a "coming soon" alert —
          AUDIT_2026-09 A-33). Hidden until it does something; flip to re-enable. */}
      {SHOW_QUIET_HOURS && (
      <SettingRow
        icon={Moon}
        title={t("reminderSettings.quietHoursTitle", "Quiet Hours")}
        description={t(
          "reminderSettings.quietHoursDesc",
          "Pause notifications during specific hours",
        )}
        value={quietHoursEnabled}
        onValueChange={setQuietHoursEnabled}
        color={C.terracotta}
      />
      )}

      {SHOW_QUIET_HOURS && quietHoursEnabled && (
        <TouchableOpacity
          accessibilityRole="button"
          onPress={handleQuietHoursConfig}
          style={{
            backgroundColor: C.sand,
            borderRadius: 12,
            padding: 14,
            marginBottom: 12,
            borderWidth: 1,
            borderColor: C.peach,
          }}
        >
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: C.warmBrown,
              marginBottom: 4,
            }}
          >
            {t("reminderSettings.configQuietHours", "Configure Quiet Hours")}
          </Text>
          <Text style={{ fontSize: 12, color: C.mutedBrown }}>
            {t(
              "reminderSettings.quietHoursDefault",
              "Default: 22:00 - 07:00 · Tap to customize",
            )}
          </Text>
        </TouchableOpacity>
      )}

      {/* A "Default Snooze Duration" card used to sit here: it only listed the snooze choices and could not be changed,
          so it read as a broken setting. The choices are offered where they are used (Snooze on a reminder). */}

      {/* Info */}
      <View
        style={{
          marginTop: 20,
          backgroundColor: C.sand,
          borderRadius: 16,
          padding: 16,
          borderWidth: 1,
          borderColor: C.peach,
        }}
      >
        <Text
          style={{
            fontSize: 13,
            color: C.mutedBrown,
            lineHeight: 19,
            textAlign: "center",
          }}
        >
          {t(
            "reminderSettings.tip",
            "💡 Time-sensitive reminders will show countdown cards and appear at the top of your notifications",
          )}
        </Text>
      </View>
    </ScrollView>
  );
}
