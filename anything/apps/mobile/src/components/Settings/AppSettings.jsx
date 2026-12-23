import React, { useEffect, useState } from "react";
import { COLORS } from "@/constants/theme";
import { View, Text, TouchableOpacity, Alert, Linking, Platform } from "react-native";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { Switch } from "@/components/ui/Switch";
import NotificationPermissionCard, { useNotificationPermission } from "@/components/NotificationPermissionCard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTranslation, getI18n } from "react-i18next";
import {
  ArrowLeft,
  Bell,
  Globe,
  HelpCircle,
  PawPrint,
  Activity,
  Check,
  Footprints,
  Trash2,
  Calendar,
  CalendarClock,
  ShoppingBag,
  MessageCircle,
  Heart,
  Star,
  DollarSign,
  UserPlus,
  ShieldCheck,
  FileText,
  ScrollText,
  Sparkles,
} from "lucide-react-native";
import { useAuth } from "@/utils/auth/useAuth";
import { useAuthStore } from "@/utils/auth/store";
import { getAiDocConsent, setAiDocConsent, subscribeAiDocConsent } from "@/utils/aiDocConsent";
import { getInsightsContribution, setInsightsContribution } from "@/utils/insightsConsent";
import { queryClient } from "@/utils/queryClient";
import useBottomClearance from "@/hooks/useBottomClearance";
import WalkTrackingSettings from "@/components/Health/WalkActivity/WalkTrackingSettings";
import { WALK_TRACKING_INTEGRATIONS_ENABLED } from "@/constants/featureFlags";
import { formatAppVersion } from "@/utils/appVersion";
import {
  getLocalePreference,
  setLocalePreference,
} from "@/i18n/localePreference";
import {
  getNotificationPrefs,
  setCategoryEnabled,
} from "@/utils/notificationPreferences";
import { NOTIF_CATEGORIES, SCHEDULED_CATEGORIES } from "@/utils/notificationPolicy";
import {
  getOwnerNotificationPrefs,
  setOwnerCategoryEnabled,
  getQuietHours,
  setQuietHours,
  formatHour,
} from "@/utils/ownerNotificationPrefs";
import {
  BUSINESS_NOTIF_CATEGORIES,
  BUSINESS_NOTIF_INFO_CATEGORIES,
  CHANNEL_GROUP,
  categoryDefaultEnabled,
  getBusinessNotificationPrefs,
  setBusinessCategoryEnabled,
} from "@/utils/businessNotificationPrefs";
import {
  SUPPORT_EMAIL,
  HELP_CENTER_URL,
  PRIVACY_POLICY_URL,
  TERMS_OF_SERVICE_URL,
  EULA_URL,
} from "@/constants/legal";
import { withAppLanguage } from "@/utils/webLinks";
import { readTelemetryEnabled, setTelemetryEnabled } from "@/telemetry/telemetryControl";
import { markExpectedNavigation } from "@/telemetry/navExpect";
import { clearAccountStorage } from "@/utils/accountStorage";
import DeleteAccountModal from "@/components/Settings/DeleteAccountModal";
import AccountIdentityRows from "@/components/Settings/AccountIdentityRows";
import AccountPrivacyToggle from "@/components/Settings/AccountPrivacyToggle";
import { loadDeleteAccountContext, accountDeletionRequest } from "@/utils/deleteAccountContext";
import { goBackOr } from "@/utils/navigationBack";
import { reloadApp } from "@/utils/reloadApp";

const C = {
  coral: COLORS.coral,
  peach: COLORS.peach,
  terracotta: COLORS.terracotta,
  cream: COLORS.cream,
  sand: COLORS.sand,
  card: COLORS.card,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
};

// Language selector (ticket 2.29): System default / English / Español. Updates the app
// language immediately and persists the choice. "System default" follows the phone.
function LanguageSelector() {
  const { t } = useTranslation();
  const [pref, setPref] = useState("system");

  useEffect(() => {
    getLocalePreference().then(setPref);
  }, []);

  const choose = async (value) => {
    setPref(value);
    // getI18n(): the live instance. The `i18n` useTranslation hands a component is a snapshot that never sees the change.
    const before = getI18n().language;
    await setLocalePreference(value);
    // The iOS system tab bar doesn't re-lay out its items when their titles change after it is on screen (labels drop
    // and clip, "Tiendas" truncates: build 49). So on iOS a real language change restarts the app, which applies the
    // saved language before the bar first appears (root _layout holds the splash for it).
    if (Platform.OS === "ios" && getI18n().language !== before) reloadApp();
  };

  const OPTIONS = [
    { value: "system", label: t("settings.systemDefault") },
    { value: "en", label: t("settings.english") },
    { value: "es", label: t("settings.spanish") },
  ];

  return (
    <View>
      {OPTIONS.map((o, i) => (
        <TouchableOpacity
          key={o.value}
          testID={`lang-${o.value}`}
          accessibilityRole="radio"
          accessibilityState={{ selected: pref === o.value }}
          onPress={() => choose(o.value)}
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingVertical: 14,
            borderBottomWidth: i < OPTIONS.length - 1 ? 1 : 0,
            borderBottomColor: COLORS.peach,
          }}
        >
          <Text style={{ flex: 1, fontSize: 15, color: COLORS.warmBrown, fontWeight: "600" }}>
            {o.label}
          </Text>
          {pref === o.value ? <Check size={18} color={COLORS.coral} /> : null}
        </TouchableOpacity>
      ))}
    </View>
  );
}

// "Help improve PawPi (anonymous)": the anonymous usage-telemetry switch (docs/privacy/telemetry.md). Default ON.
// Turning it OFF runs the opt-out flow (queue cleared, ONE opt_out event, random install id deleted, nothing
// more is sent); turning it back ON starts over with a NEW random id.
function TelemetryToggle() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    let alive = true;
    readTelemetryEnabled()
      .then((value) => {
        if (alive) setEnabled(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const onChange = (value) => {
    setEnabled(value); // optimistic
    setTelemetryEnabled(value);
  };

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingVertical: 14,
        borderBottomWidth: 1,
        borderBottomColor: C.peach,
      }}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          backgroundColor: C.sand,
          justifyContent: "center",
          alignItems: "center",
          marginRight: 14,
          borderWidth: 1,
          borderColor: C.peach,
        }}
      >
        <Activity size={18} color={C.mutedBrown} />
      </View>
      <View style={{ flex: 1, marginRight: 8 }}>
        <Text style={{ fontSize: 15, color: C.warmBrown, fontWeight: "600" }}>
          {t("settings.telemetryTitle")}
        </Text>
        <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }} numberOfLines={2}>
          {t("settings.telemetryHint")}
        </Text>
        {/* The full explanation lives in the Privacy Policy page — keep this row to one short line. */}
        {PRIVACY_POLICY_URL ? (
          <TouchableOpacity
            testID="telemetry-learn-more"
            accessibilityRole="link"
            onPress={() => Linking.openURL(withAppLanguage(PRIVACY_POLICY_URL)).catch(() => {})}
            style={{ alignSelf: "flex-start", paddingVertical: 4 }}
          >
            <Text style={{ fontSize: 12, color: C.coral, fontWeight: "700" }}>
              {t("settings.learnMore")}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <Switch
        testID="telemetry-toggle"
        accessibilityLabel={t("settings.telemetryTitle")}
        value={enabled}
        onValueChange={onChange}
        trackColor={{ false: C.peach, true: C.coral }}
        thumbColor="#FFF"
      />
    </View>
  );
}

// "Help build anonymous pet insights": whether this owner's logs may be counted in anonymous monthly statistics (migration 0182,
// docs/insights-data-foundation.md). ON by default; the server keeps every change in an append-only ledger. Owners only.
function InsightsToggle() {
  const { t } = useTranslation();
  const userId = useAuthStore((s) => s.auth?.user?.id);
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    let alive = true;
    getInsightsContribution().then((value) => {
      if (alive) setEnabled(value);
    });
    return () => {
      alive = false;
    };
  }, [userId]);

  const onChange = async (value) => {
    setEnabled(value); // optimistic
    if (!(await setInsightsContribution(value))) {
      setEnabled(!value);
      Alert.alert(t("settings.insightsErrorTitle"), t("common.pleaseTryAgain"));
      return;
    }
  };

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingVertical: 14,
        borderBottomWidth: 1,
        borderBottomColor: C.peach,
      }}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          backgroundColor: C.sand,
          justifyContent: "center",
          alignItems: "center",
          marginRight: 14,
          borderWidth: 1,
          borderColor: C.peach,
        }}
      >
        <ShieldCheck size={18} color={C.mutedBrown} />
      </View>
      <View style={{ flex: 1, marginRight: 8 }}>
        <Text style={{ fontSize: 15, color: C.warmBrown, fontWeight: "600" }}>{t("settings.insightsTitle")}</Text>
        <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }}>{t("settings.insightsHint")}</Text>
        <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }}>{t("settings.insightsVoiceNote")}</Text>
        {PRIVACY_POLICY_URL ? (
          <TouchableOpacity
            testID="insights-learn-more"
            accessibilityRole="link"
            onPress={() => Linking.openURL(withAppLanguage(PRIVACY_POLICY_URL)).catch(() => {})}
            style={{ alignSelf: "flex-start", paddingVertical: 4 }}
          >
            <Text style={{ fontSize: 12, color: C.coral, fontWeight: "700" }}>{t("settings.insightsLearnMore")}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <Switch
        testID="insights-toggle"
        accessibilityLabel={t("settings.insightsTitle")}
        value={enabled}
        onValueChange={onChange}
        trackColor={{ false: C.peach, true: C.coral }}
        thumbColor="#FFF"
      />
    </View>
  );
}

// "Let PawPi read my documents": the permission to send Vet Record documents to Anthropic (utils/aiDocConsent). OFF until the person
// allows it, here or on the permission screen; switching it OFF revokes it for the next upload. The hint names the recipient and is
// never truncated: turning the switch on IS the permission.
function AiDocReadingToggle() {
  const { t } = useTranslation();
  const userId = useAuthStore((s) => s.auth?.user?.id);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let alive = true;
    setEnabled(false);
    getAiDocConsent(userId).then((value) => {
      if (alive) setEnabled(value === "granted");
    });
    const unsubscribe = subscribeAiDocConsent((changedUserId, value) => {
      if (changedUserId === userId) setEnabled(value === "granted");
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [userId]);

  const onChange = async (value) => {
    setEnabled(value); // optimistic
    if (!(await setAiDocConsent(userId, value))) {
      setEnabled(!value);
      Alert.alert(t("settings.aiDocsErrorTitle"), t("common.pleaseTryAgain"));
    }
  };

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingVertical: 14,
        borderBottomWidth: 1,
        borderBottomColor: C.peach,
      }}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          backgroundColor: C.sand,
          justifyContent: "center",
          alignItems: "center",
          marginRight: 14,
          borderWidth: 1,
          borderColor: C.peach,
        }}
      >
        <Sparkles size={18} color={C.mutedBrown} />
      </View>
      <View style={{ flex: 1, marginRight: 8 }}>
        <Text style={{ fontSize: 15, color: C.warmBrown, fontWeight: "600" }}>
          {t("settings.aiDocsTitle")}
        </Text>
        <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }}>
          {t("settings.aiDocsHint")}
        </Text>
        {PRIVACY_POLICY_URL ? (
          <TouchableOpacity
            testID="ai-docs-privacy"
            accessibilityRole="link"
            onPress={() => Linking.openURL(withAppLanguage(PRIVACY_POLICY_URL)).catch(() => {})}
            style={{ alignSelf: "flex-start", paddingVertical: 4 }}
          >
            <Text style={{ fontSize: 12, color: C.coral, fontWeight: "700" }}>
              {t("settings.aiDocsLearnMore")}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <Switch
        testID="ai-docs-toggle"
        accessibilityLabel={t("settings.aiDocsTitle")}
        value={enabled}
        onValueChange={onChange}
        trackColor={{ false: C.peach, true: C.coral }}
        thumbColor="#FFF"
      />
    </View>
  );
}

// E5 notification rewrite: real, persisted per-category toggles. Only categories that a scheduler really
// reads are shown (SCHEDULED_CATEGORIES: Streak reminder, Care reminders) — Friends & social and Milestones
// gate nothing yet, so they are hidden rather than faked. They gate the wanted-trigger schedulers via
// notificationPreferences (AsyncStorage). No guilt/chore categories exist anymore.
//
// Notifications v2: when the server offers owner preferences (its flag is on) a server-backed row for the
// win-back email consent is added below the local toggles. Default OFF; absent from the UI otherwise.
// `onTurnOn`: called when a push category is switched ON, so a phone that blocks notifications is
// asked (or sent to its settings) instead of the switch silently doing nothing (QA 2026-12-12 R2-06).
function NotificationToggles({ onTurnOn }) {
  const { t } = useTranslation();
  const [prefs, setPrefs] = useState(null);
  const [ownerPrefs, setOwnerPrefs] = useState(null);
  const [quiet, setQuiet] = useState(null);

  useEffect(() => {
    getNotificationPrefs().then(setPrefs);
    let alive = true;
    getOwnerNotificationPrefs().then((p) => {
      if (alive) setOwnerPrefs(p);
    });
    getQuietHours().then((q) => {
      if (alive) setQuiet(q);
    });
    return () => {
      alive = false;
    };
  }, []);

  const toggleOwner = async (category, value) => {
    if (value && !String(category).endsWith("_email")) onTurnOn?.();
    setOwnerPrefs((p) => ({ ...(p || {}), [category]: value })); // optimistic
    const ok = await setOwnerCategoryEnabled(category, value);
    if (!ok) setOwnerPrefs((p) => ({ ...(p || {}), [category]: !value })); // roll back: never show a false state
  };

  // Quiet hours: optimistic, then the server's saved value (roll back when the save failed).
  const changeQuiet = async (patch) => {
    const before = quiet;
    setQuiet((q) => ({ ...(q || {}), ...patch }));
    const saved = await setQuietHours(patch);
    setQuiet(saved || before);
  };
  const stepHour = (field, delta) => changeQuiet({ [field]: (quiet[field] + delta + 24) % 24 });

  const toggle = async (category, value) => {
    if (value) onTurnOn?.();
    setPrefs((p) => ({ ...(p || {}), [category]: value })); // optimistic
    const next = await setCategoryEnabled(category, value);
    setPrefs(next);
  };

  const ALL_ROWS = [
    {
      key: NOTIF_CATEGORIES.STREAK,
      icon: Activity,
      label: t("notifPrefs.streak"),
      hint: t("notifPrefs.streakHint"),
    },
    {
      key: NOTIF_CATEGORIES.CARE,
      icon: Check,
      label: t("notifPrefs.care"),
      hint: t("notifPrefs.careHint"),
    },
  ];
  const ROWS = ALL_ROWS.filter((r) => SCHEDULED_CATEGORIES.includes(r.key));
  // Server-backed owner preferences (shown only when the server offers them): promotional => default OFF.
  const OWNER_ROWS = [
    // transactional (default ON)
    { key: "owner_bookings", label: t("notifPrefs.ownerBookings"), hint: t("notifPrefs.ownerBookingsHint") },
    { key: "owner_adoption", label: t("notifPrefs.ownerAdoption"), hint: t("notifPrefs.ownerAdoptionHint") },
    { key: "owner_walk_requests", label: t("notifPrefs.ownerWalkRequests"), hint: t("notifPrefs.ownerWalkRequestsHint") },
    { key: "owner_lost_alerts", label: t("notifPrefs.ownerLostAlerts"), hint: t("notifPrefs.ownerLostAlertsHint") },
    { key: "owner_reports", label: t("notifPrefs.ownerReports"), hint: t("notifPrefs.ownerReportsHint") },
    { key: "owner_records", label: t("notifPrefs.ownerRecords"), hint: t("notifPrefs.ownerRecordsHint") },
    // promotional (opt-in, default OFF)
    {
      key: "weekly_digest_push",
      label: t("notifPrefs.weeklyDigestPush"),
      hint: t("notifPrefs.weeklyDigestPushHint"),
    },
    {
      key: "winback_push",
      label: t("notifPrefs.winbackPush"),
      hint: t("notifPrefs.winbackPushHint"),
    },
    {
      key: "winback_email",
      label: t("notifPrefs.winbackEmail"),
      hint: t("notifPrefs.winbackEmailHint"),
    },
  ];

  return (
    <View>
      {ROWS.map((row, i) => {
        const Icon = row.icon;
        const enabled = prefs ? prefs[row.key] !== false : true;
        return (
          <View
            key={row.key}
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingVertical: 14,
              borderBottomWidth: i < ROWS.length - 1 ? 1 : 0,
              borderBottomColor: C.peach,
            }}
          >
            <View
              style={{
                width: 38,
                height: 38,
                borderRadius: 12,
                backgroundColor: C.sand,
                justifyContent: "center",
                alignItems: "center",
                marginRight: 14,
                borderWidth: 1,
                borderColor: C.peach,
              }}
            >
              <Icon size={18} color={C.mutedBrown} />
            </View>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={{ fontSize: 15, color: C.warmBrown, fontWeight: "600" }}>
                {row.label}
              </Text>
              <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }}>
                {row.hint}
              </Text>
            </View>
            <Switch
              testID={`notif-toggle-${row.key}`}
              accessibilityLabel={row.label}
              value={enabled}
              onValueChange={(v) => toggle(row.key, v)}
              trackColor={{ false: C.peach, true: C.coral }}
              thumbColor="#FFF"
            />
          </View>
        );
      })}
      {OWNER_ROWS.filter((r) => ownerPrefs && typeof ownerPrefs[r.key] === "boolean").map((row) => (
        <View
          key={row.key}
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingVertical: 14,
            borderTopWidth: 1,
            borderTopColor: C.peach,
          }}
        >
          <View
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              backgroundColor: C.sand,
              justifyContent: "center",
              alignItems: "center",
              marginRight: 14,
              borderWidth: 1,
              borderColor: C.peach,
            }}
          >
            <Bell size={18} color={C.mutedBrown} />
          </View>
          <View style={{ flex: 1, marginRight: 8 }}>
            <Text style={{ fontSize: 15, color: C.warmBrown, fontWeight: "600" }}>{row.label}</Text>
            <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }}>{row.hint}</Text>
          </View>
          <Switch
            testID={`notif-owner-toggle-${row.key}`}
            accessibilityLabel={row.label}
            value={ownerPrefs[row.key] === true}
            onValueChange={(v) => toggleOwner(row.key, v)}
            trackColor={{ false: C.peach, true: C.coral }}
            thumbColor="#FFF"
          />
        </View>
      ))}
      {quiet && (
        <View style={{ paddingVertical: 14, borderTopWidth: 1, borderTopColor: C.peach }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={{ fontSize: 15, color: C.warmBrown, fontWeight: "600" }}>{t("notifPrefs.quietHours")}</Text>
              <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }}>{t("notifPrefs.quietHoursHint")}</Text>
            </View>
            <Switch
              testID="quiet-hours-toggle"
              accessibilityLabel={t("notifPrefs.quietHours")}
              value={quiet.enabled}
              onValueChange={(v) => changeQuiet({ enabled: v })}
              trackColor={{ false: C.peach, true: C.coral }}
              thumbColor="#FFF"
            />
          </View>
          {quiet.enabled && (
            <View style={{ flexDirection: "row", marginTop: 10, gap: 12 }}>
              {[
                { field: "start", label: t("notifPrefs.quietFrom") },
                { field: "end", label: t("notifPrefs.quietUntil") },
              ].map(({ field, label }) => (
                <View key={field} style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: C.sand, borderRadius: 12, borderWidth: 1, borderColor: C.peach, paddingHorizontal: 4, paddingVertical: 4 }}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    testID={`quiet-${field}-dec`}
                    accessibilityLabel={`${label} -1`}
                    onPress={() => stepHour(field, -1)}
                    hitSlop={4}
                    // 36pt + 4pt slop = 44pt target (was the bare 20px glyph).
                    style={{ minWidth: 36, minHeight: 36, alignItems: "center", justifyContent: "center" }}
                  >
                    <Text style={{ fontSize: 20, color: C.warmBrown, fontWeight: "700" }}>−</Text>
                  </TouchableOpacity>
                  <View style={{ alignItems: "center" }}>
                    <Text style={{ fontSize: 11, color: C.mutedBrown }}>{label}</Text>
                    <Text testID={`quiet-${field}-value`} style={{ fontSize: 15, color: C.warmBrown, fontWeight: "700" }}>
                      {formatHour(quiet[field])}
                    </Text>
                  </View>
                  <TouchableOpacity
                    accessibilityRole="button"
                    testID={`quiet-${field}-inc`}
                    accessibilityLabel={`${label} +1`}
                    onPress={() => stepHour(field, 1)}
                    hitSlop={4}
                    // 36pt + 4pt slop = 44pt target (was the bare 20px glyph).
                    style={{ minWidth: 36, minHeight: 36, alignItems: "center", justifyContent: "center" }}
                  >
                    <Text style={{ fontSize: 20, color: C.warmBrown, fontWeight: "700" }}>+</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

// BX4 + BN2 business-mode notifications: SERVER-BACKED per-category preferences that gate real,
// server-sent business notifications (migration 0108 / GET+PUT /api/notification-prefs). Distinct
// from the pet-owner E5 toggles above (client-side AsyncStorage). BN2 groups the categories by their
// PUSH channel class (businessNotificationPrefs.js):
//   • "Notify my phone" (PUSH, default ON)   — booking / order / message / adoption / walk requests.
//   • "Optional push"   (OPTIONAL, default OFF) — reviews / payouts (opt-in).
//   • "In-app only"     (info, no toggle)     — post activity / followers: always a bell, never a push.
// Every category ALWAYS writes an in-app bell; a toggle only governs the phone push. Icons live here;
// labels/hints are i18n keys under bizNotif.*.
const BUSINESS_NOTIF_ICON = {
  walk_requests: Footprints,
  biz_booking: Calendar,
  biz_booking_change: CalendarClock,
  biz_order: ShoppingBag,
  biz_message: MessageCircle,
  biz_adoption_application: Heart,
  biz_review: Star,
  biz_payout: DollarSign,
  biz_post_engagement: PawPrint,
  biz_follow: UserPlus,
};

// A small header above each channel group.
function GroupHeader({ label }) {
  return (
    <Text
      style={{
        fontSize: 11,
        fontWeight: "800",
        color: C.mutedBrown,
        letterSpacing: 0.6,
        marginTop: 8,
        marginBottom: 4,
      }}
    >
      {label}
    </Text>
  );
}

// One category row. `onToggle` present → a Switch (push categories); absent → an info row with a
// "bell only" tag (in-app-only categories are shown for transparency but can't be turned off).
function BusinessNotifRow({ row, enabled, onToggle, isLast, t, disabled }) {
  const Icon = BUSINESS_NOTIF_ICON[row.key] || Bell;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingVertical: 14,
        borderBottomWidth: isLast ? 0 : 1,
        borderBottomColor: C.peach,
      }}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          backgroundColor: C.sand,
          justifyContent: "center",
          alignItems: "center",
          marginRight: 14,
          borderWidth: 1,
          borderColor: C.peach,
        }}
      >
        <Icon size={18} color={C.mutedBrown} />
      </View>
      <View style={{ flex: 1, marginRight: 8 }}>
        <Text style={{ fontSize: 15, color: C.warmBrown, fontWeight: "600" }}>
          {t(row.labelKey)}
        </Text>
        <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }}>
          {t(row.hintKey)}
        </Text>
      </View>
      {onToggle ? (
        <Switch
          testID={`biz-notif-toggle-${row.key}`}
          accessibilityLabel={t(row.labelKey)}
          value={enabled}
          onValueChange={(v) => onToggle(row.key, v)}
          disabled={disabled}
          trackColor={{ false: C.peach, true: C.coral }}
          thumbColor="#FFF"
        />
      ) : (
        <View
          testID={`biz-notif-info-${row.key}`}
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderRadius: 8,
            backgroundColor: C.sand,
          }}
        >
          <Bell size={12} color={C.mutedBrown} />
        </View>
      )}
    </View>
  );
}

function BusinessNotificationToggles({ onTurnOn }) {
  const { t } = useTranslation();
  const [prefs, setPrefs] = useState(null);

  useEffect(() => {
    getBusinessNotificationPrefs().then(setPrefs);
  }, []);

  const toggle = async (category, value) => {
    if (value) onTurnOn?.();
    setPrefs((p) => ({ ...(p || {}), [category]: value })); // optimistic
    const next = await setBusinessCategoryEnabled(category, value);
    setPrefs(next);
  };

  // The enabled state to display: the loaded pref, else the category's catalog default.
  // (AUDIT_2026-12 A-41) The catalog default is only a guess until prefs load, so the toggle
  // is disabled (not just rendered) until then — otherwise a push category the owner actually
  // turned off briefly shows as ON for one round trip.
  const isEnabled = (key) =>
    prefs && prefs[key] !== undefined ? prefs[key] : categoryDefaultEnabled(key);

  const pushRows = BUSINESS_NOTIF_CATEGORIES.filter((c) => c.group === CHANNEL_GROUP.PUSH);
  const optionalRows = BUSINESS_NOTIF_CATEGORIES.filter((c) => c.group === CHANNEL_GROUP.OPTIONAL);

  return (
    <View>
      {/* Notify my phone (PUSH, default ON) */}
      <GroupHeader label={t("bizNotif.groupPush")} />
      {pushRows.map((row, i) => (
        <BusinessNotifRow
          key={row.key}
          row={row}
          t={t}
          enabled={isEnabled(row.key)}
          onToggle={toggle}
          disabled={!prefs}
          isLast={i === pushRows.length - 1}
        />
      ))}

      {/* Optional push (OPTIONAL_PUSH, default OFF) */}
      {optionalRows.length > 0 && (
        <>
          <GroupHeader label={t("bizNotif.groupOptional")} />
          {optionalRows.map((row, i) => (
            <BusinessNotifRow
              key={row.key}
              row={row}
              t={t}
              enabled={isEnabled(row.key)}
              onToggle={toggle}
              disabled={!prefs}
              isLast={i === optionalRows.length - 1}
            />
          ))}
        </>
      )}

      {/* In-app only (info group — shown, never pushed, no toggle) */}
      {BUSINESS_NOTIF_INFO_CATEGORIES.length > 0 && (
        <>
          <GroupHeader label={t("bizNotif.groupInApp")} />
          <Text style={{ fontSize: 12, color: C.mutedBrown, marginBottom: 4 }}>
            {t("bizNotif.groupInAppNote")}
          </Text>
          {BUSINESS_NOTIF_INFO_CATEGORIES.map((row, i) => (
            <BusinessNotifRow
              key={row.key}
              row={row}
              t={t}
              onToggle={null}
              isLast={i === BUSINESS_NOTIF_INFO_CATEGORIES.length - 1}
            />
          ))}
        </>
      )}
    </View>
  );
}

// Shared, route-agnostic app-settings body (BX3 + BX4). Both the pet-owner route
// app/(tabs)/more/settings.jsx AND the business route app/business/settings.jsx render this
// component, so the SAME settings UI is reachable from either host without the business host
// having to jump into the (tabs) pet-owner group. The header back button is always router.back(),
// so it returns to whichever screen pushed it (More in the pet app, Profile in business mode).
//
// mode (BX4): "petOwner" (default) renders the pet-owner notification categories + the
// Walk-tracking / Apple Health block, exactly as before — the pet route is byte-for-byte
// unchanged. "business" swaps in the server-backed business categories and HIDES the pet-owner
// categories + the walk-tracking block; Language / Help / Contact / Delete account stay in both.

// Module scope (keyboard-safety guard rule 6): declared inside AppSettings, this would be a new
// component type on every render, remounting AccountIdentityRows (and the in-progress name edit
// it holds) along with it.
const SectionCard = ({ children }) => (
  <View
    style={{
      backgroundColor: C.card,
      borderRadius: 18,
      paddingHorizontal: 16,
      marginBottom: 22,
      borderWidth: 1,
      borderColor: C.peach,
      shadowColor: C.terracotta,
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: 0.05,
      shadowRadius: 8,
    }}
  >
    {children}
  </View>
);

export default function AppSettings({ mode = "petOwner" }) {
  const isBusiness = mode === "business";
  // The phone's notification permission: the switches below are only preferences, so when the phone
  // blocks notifications the screen says so and offers to turn them on (QA 2026-12-12 R2-06).
  const notifPermission = useNotificationPermission();
  const notifBlocked = !!notifPermission.status && !notifPermission.granted;
  const askNotifIfBlocked = () => {
    if (notifBlocked) notifPermission.askOrOpenSettings();
  };
  const insets = useSafeAreaInsets();
  // Keep the last rows / footer clear of the native tab bar (QA 2026-10-16 bug 03).
  const bottomClearance = useBottomClearance();
  const router = useRouter();
  const { t } = useTranslation();
  const { setAuth } = useAuth();
  const [deleting, setDeleting] = useState(false);
  const [preparingDelete, setPreparingDelete] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  // What the confirmation may show (docs/delete-account-contributions-options.md, Option B): the "also delete my posts" switch only for a
  // member of a dog that is not their own, the owner sentence only for the owner of a dog shared with others. Unknown → neither.
  const [deleteCtx, setDeleteCtx] = useState({ isMember: false, sharedDogNames: [] });

  // In-app account deletion (App Store 5.1.1(v)). Confirm (modal, with the member's choice) → permanent-confirm Alert →
  // DELETE /api/account (irreversibly removes the account + owner-scoped data server-side; ?delete_contributions=1 only when the
  // member switched it on) → clear local session → welcome.
  const performDelete = async (deleteContributions = false) => {
    try {
      setDeleting(true);
      const { url, init } = accountDeletionRequest(deleteContributions);
      const res = await fetch(url, init);
      if (!res.ok) throw new Error("account deletion failed");
      await clearAccountStorage(); // account data only; language / notification prefs / telemetry opt-out stay
      if (setAuth) setAuth(null);
      markExpectedNavigation(); // anonymous telemetry: this landing on Welcome is a user action
      router.replace("/welcome");
    } catch {
      setDeleting(false);
      // Never a technical message: one friendly sentence, about deleting (not "saving").
      Alert.alert(t("settings.deleteErrorTitle"), t("settings.deleteErrorBody"));
    }
  };

  const confirmDeleteAccount = async () => {
    if (preparingDelete || deleting) return;
    setPreparingDelete(true);
    try {
      // Never throws: if the app cannot tell, the switch and the owner sentence are simply not shown.
      setDeleteCtx(await loadDeleteAccountContext());
    } finally {
      setPreparingDelete(false);
    }
    setDeleteModalOpen(true);
  };

  const onDeleteModalConfirm = (deleteContributions) => {
    setDeleteModalOpen(false);
    Alert.alert(t("settings.deletePermanentTitle"), t("settings.deletePermanentBody"), [
      { text: t("settings.keepAccount"), style: "cancel" },
      {
        text: t("settings.deleteForever"),
        style: "destructive",
        onPress: () => performDelete(deleteContributions),
      },
    ]);
  };

  // Contact Us → opens the user's mail app to the support address (Guideline 1.2 / App Store
  // "Support URL"). Always works — SUPPORT_EMAIL has a default.
  const openContactUs = () => {
    const url = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(t("settings.supportSubject"))}`;
    Linking.openURL(url).catch(() =>
      Alert.alert(t("settings.contactUs"), t("settings.emailUsAt", { email: SUPPORT_EMAIL })),
    );
  };

  // Help Center → the hosted help/contact page when configured, otherwise falls back to email.
  const openHelpCenter = () => {
    if (HELP_CENTER_URL) {
      Linking.openURL(withAppLanguage(HELP_CENTER_URL)).catch(() => openContactUs());
    } else {
      openContactUs();
    }
  };

  // Privacy Policy / Terms / EULA → the hosted pages on www.pawpi.info (constants/legal.js). A row only
  // renders when its URL is configured, so there is never a dead link.
  // The failure alert is titled with the link that failed (it said "Privacy Policy" for Terms / EULA too).
  const openLegalUrl = (url, label = t("settings.privacyPolicy")) => {
    Linking.openURL(withAppLanguage(url)).catch(() =>
      Alert.alert(label, t("common.pleaseTryAgain")),
    );
  };

  const SettingRow = ({
    label,
    icon: Icon,
    value,
    isSwitch = false,
    onValueChange,
    onPress,
  }) => {
    // A row with an onPress becomes a real tappable link (Help Center / Contact Us); otherwise
    // it stays a plain View. Switch rows are never pressable as a whole.
    const RowContainer = onPress && !isSwitch ? TouchableOpacity : View;
    return (
    <RowContainer
      {...(onPress && !isSwitch
        ? { onPress, accessibilityRole: "button", accessibilityLabel: label }
        : {})}
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingVertical: 14,
        borderBottomWidth: 1,
        borderBottomColor: C.peach,
      }}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          backgroundColor: C.sand,
          justifyContent: "center",
          alignItems: "center",
          marginRight: 14,
          borderWidth: 1,
          borderColor: C.peach,
        }}
      >
        <Icon size={18} color={C.mutedBrown} />
      </View>
      <Text
        style={{ flex: 1, fontSize: 15, color: C.warmBrown, fontWeight: "600" }}
      >
        {label}
      </Text>
      {isSwitch ? (
        <Switch
          accessibilityLabel={label}
          value={value}
          onValueChange={onValueChange}
          trackColor={{ false: C.peach, true: C.coral }}
          thumbColor="#FFF"
        />
      ) : (
        <Text
          numberOfLines={2}
          style={{ flexShrink: 1, maxWidth: "50%", textAlign: "right", color: C.mutedBrown, fontSize: 13, fontWeight: "600" }}
        >
          {value}
        </Text>
      )}
    </RowContainer>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.cream }}>
      <View
        style={{
          paddingTop: insets.top,
          paddingHorizontal: 20,
          paddingBottom: 14,
          backgroundColor: C.card,
          flexDirection: "row",
          alignItems: "center",
          borderBottomWidth: 1,
          borderBottomColor: C.peach,
        }}
      >
        <TouchableOpacity accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          onPress={() => goBackOr(router, mode === "business" ? "/business" : "/(tabs)/more")}
          style={{ marginRight: 14 }}
        >
          <ArrowLeft size={22} color={C.warmBrown} />
        </TouchableOpacity>
        <Text style={{ fontSize: 22, fontWeight: "800", color: C.warmBrown }}>
          {t("settings.title")} ⚙️
        </Text>
      </View>

      <KeyboardAwareScrollView contentContainerStyle={{ padding: 16, paddingBottom: bottomClearance + 24 }}>
        <Text
          style={{
            fontSize: 11,
            fontWeight: "800",
            color: C.mutedBrown,
            marginBottom: 10,
            letterSpacing: 0.8,
          }}
        >
          {t("notifications.title").toUpperCase()}
        </Text>
        <NotificationPermissionCard permission={notifPermission} hideWhenGranted style={{ marginBottom: 12 }} />
        <SectionCard>
          <View style={{ opacity: notifBlocked ? 0.55 : 1 }}>
            {isBusiness ? (
              <BusinessNotificationToggles onTurnOn={askNotifIfBlocked} />
            ) : (
              <NotificationToggles onTurnOn={askNotifIfBlocked} />
            )}
          </View>
        </SectionCard>

        {!isBusiness && WALK_TRACKING_INTEGRATIONS_ENABLED && (
          <>
            <Text
              style={{
                fontSize: 11,
                fontWeight: "800",
                color: C.mutedBrown,
                marginBottom: 10,
                letterSpacing: 0.8,
              }}
            >
  {t("settings.walkTrackingSection")}
            </Text>
            <SectionCard>
              <View style={{ paddingVertical: 6 }}>
                <WalkTrackingSettings />
              </View>
            </SectionCard>
          </>
        )}

        <Text
          style={{
            fontSize: 11,
            fontWeight: "800",
            color: C.mutedBrown,
            marginBottom: 10,
            letterSpacing: 0.8,
          }}
        >
          {t("settings.language").toUpperCase()}
        </Text>
        <SectionCard>
          <LanguageSelector />
        </SectionCard>

        <Text
          style={{
            fontSize: 11,
            fontWeight: "800",
            color: C.mutedBrown,
            marginBottom: 10,
            letterSpacing: 0.8,
          }}
        >
{t("settings.privacyDataSection")}
        </Text>
        <SectionCard>
          <AccountPrivacyToggle />
          <TelemetryToggle />
          {isBusiness ? null : <AiDocReadingToggle />}
          {isBusiness ? null : <InsightsToggle />}
        </SectionCard>

        <Text
          style={{
            fontSize: 11,
            fontWeight: "800",
            color: C.mutedBrown,
            marginBottom: 10,
            letterSpacing: 0.8,
          }}
        >
{t("settings.supportSection")}
        </Text>
        <SectionCard>
          <SettingRow label={t("settings.helpCenter")} icon={HelpCircle} value="→" onPress={openHelpCenter} />
          <SettingRow label={t("settings.contactUs")} icon={Globe} value="→" onPress={openContactUs} />
          {PRIVACY_POLICY_URL ? (
            <SettingRow
              label={t("settings.privacyPolicy")}
              icon={ShieldCheck}
              value="→"
              onPress={() => openLegalUrl(PRIVACY_POLICY_URL)}
            />
          ) : null}
          {TERMS_OF_SERVICE_URL ? (
            <SettingRow
              label={t("settings.termsOfService")}
              icon={FileText}
              value="→"
              onPress={() => openLegalUrl(TERMS_OF_SERVICE_URL, t("settings.termsOfService"))}
            />
          ) : null}
          {EULA_URL ? (
            <SettingRow
              label={t("settings.eula")}
              icon={ScrollText}
              value="→"
              onPress={() => openLegalUrl(EULA_URL, t("settings.eula"))}
            />
          ) : null}
        </SectionCard>

        <Text
          style={{
            fontSize: 11,
            fontWeight: "800",
            color: C.mutedBrown,
            marginBottom: 10,
            letterSpacing: 0.8,
          }}
        >
{t("settings.accountSection")}
        </Text>
        <SectionCard>
          {/* Which email this phone is signed in with, and Change password (an emailed reset link). */}
          <AccountIdentityRows />
          <TouchableOpacity
            testID="delete-account"
            accessibilityRole="button"
            accessibilityState={{ disabled: deleting || preparingDelete, busy: deleting || preparingDelete }}
            onPress={confirmDeleteAccount}
            disabled={deleting || preparingDelete}
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingVertical: 14,
              opacity: deleting || preparingDelete ? 0.5 : 1,
            }}
          >
            <View
              style={{
                width: 38,
                height: 38,
                borderRadius: 12,
                backgroundColor: "#FBE7E4",
                justifyContent: "center",
                alignItems: "center",
                marginRight: 14,
                borderWidth: 1,
                borderColor: "#F3B5AD",
              }}
            >
              <Trash2 size={18} color="#B23A2E" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, color: "#B23A2E", fontWeight: "700" }}>
                {deleting ? t("settings.deleting") : t("settings.deleteAccount")}
              </Text>
              <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }}>
                {t("settings.deleteAccountHint")}
              </Text>
            </View>
          </TouchableOpacity>
        </SectionCard>

        <DeleteAccountModal
          visible={deleteModalOpen}
          isMember={deleteCtx.isMember}
          sharedDogNames={deleteCtx.sharedDogNames}
          onCancel={() => setDeleteModalOpen(false)}
          onConfirm={onDeleteModalConfirm}
        />

        <View style={{ alignItems: "center", marginTop: 12, gap: 6 }}>
          <PawPrint size={20} color={C.peach} />
          <Text
            style={{ color: C.mutedBrown, fontSize: 12, fontWeight: "600" }}
          >
            {`PawPi ${formatAppVersion()}`.trim()}
          </Text>
          {/* mutedBrown, not peach: peach on cream was close to invisible (QA night N-36). */}
          <Text testID="settings-made-with" style={{ color: C.mutedBrown, fontSize: 11 }}>
            {t("settings.madeWith")}
          </Text>
        </View>
      </KeyboardAwareScrollView>
    </View>
  );
}
