import React, { useState } from "react";
import { COLORS } from "@/constants/theme";
import { View, Text, TouchableOpacity } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Repeat, Settings } from "lucide-react-native";

// Import only Routines and Settings tabs
import RoutinesTab from "@/components/Health/Reminders/RoutinesTab";
import SettingsTab from "@/components/Health/Reminders/SettingsTab";
import { goBackOr } from "@/utils/navigationBack";

const C = {
  coral: COLORS.coral,
  apricot: COLORS.apricot,
  peach: COLORS.peach,
  terracotta: COLORS.terracotta,
  cream: COLORS.cream,
  sand: COLORS.sand,
  card: COLORS.card,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
};

const TABS = {
  ROUTINES: "routines",
  SETTINGS: "settings",
};

export default function RemindersRoutinesScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // Optional deep-link from Health → Today's heads-up "Edit": open this routine
  // for editing once the Routines tab has loaded it.
  const { editRoutineId } = useLocalSearchParams();
  const [activeTab, setActiveTab] = useState(TABS.ROUTINES);

  const TabButton = ({ tab, label, icon: Icon }) => {
    const isActive = activeTab === tab;
    return (
      <TouchableOpacity
        onPress={() => setActiveTab(tab)}
        accessibilityRole="tab"
        accessibilityState={{ selected: isActive }}
        style={{
          flex: 1,
          paddingVertical: 12,
          alignItems: "center",
          borderBottomWidth: 2,
          borderBottomColor: isActive ? C.coral : "transparent",
        }}
      >
        <Icon
          size={20}
          color={isActive ? C.coral : C.mutedBrown}
          strokeWidth={isActive ? 2.5 : 2}
        />
        <Text
          style={{
            fontSize: 12,
            fontWeight: isActive ? "700" : "600",
            color: isActive ? C.coral : C.mutedBrown,
            marginTop: 4,
          }}
        >
          {label}
        </Text>
      </TouchableOpacity>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.cream }}>
      {/* Header */}
      <View
        style={{
          paddingTop: insets.top,
          paddingHorizontal: 20,
          paddingBottom: 14,
          backgroundColor: C.card,
          borderBottomWidth: 1,
          borderBottomColor: C.peach,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            marginBottom: 8,
          }}
        >
          <TouchableOpacity accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            onPress={() => goBackOr(router, "/(tabs)/more")}
            style={{ marginRight: 12 }}
          >
            <ArrowLeft size={22} color={C.warmBrown} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text
              style={{
                fontSize: 22,
                fontWeight: "800",
                color: C.warmBrown,
                letterSpacing: -0.5,
              }}
            >
              {t("remindersScreen.title")}
            </Text>
            <Text
              style={{
                fontSize: 13,
                color: C.mutedBrown,
                marginTop: 2,
              }}
            >
              {t("remindersScreen.subtitle")}
            </Text>
          </View>
        </View>
      </View>

      {/* Tab Bar - Only Routines and Settings */}
      <View
        style={{
          backgroundColor: C.card,
          borderBottomWidth: 1,
          borderBottomColor: C.peach,
          flexDirection: "row",
        }}
      >
        <TabButton tab={TABS.ROUTINES} label={t("remindersScreen.tabRoutines")} icon={Repeat} />
        <TabButton tab={TABS.SETTINGS} label={t("remindersScreen.tabSettings")} icon={Settings} />
      </View>

      {/* Tab Content */}
      {activeTab === TABS.ROUTINES && (
        <RoutinesTab editRoutineId={editRoutineId} />
      )}
      {activeTab === TABS.SETTINGS && <SettingsTab />}
    </View>
  );
}
