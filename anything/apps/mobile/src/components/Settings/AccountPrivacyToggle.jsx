import React, { useEffect, useState } from "react";
import { View, Text, Alert } from "react-native";
import { useTranslation } from "react-i18next";
import { Lock } from "lucide-react-native";
import { Switch } from "@/components/ui/Switch";
import { COLORS } from "@/constants/theme";
import { queryClient } from "@/utils/queryClient";
import { getAccountPrivacy, setAccountPrivacy } from "@/utils/accountPrivacy";

// Settings → Privacy & data → "Private account" (migration 0191). Until the server supports it (available: false) the row
// stays the old read-only "Account privacy · Public", so the app never offers a switch that cannot be saved.
export default function AccountPrivacyToggle() {
  const { t } = useTranslation();
  const [state, setState] = useState(null); // { isPrivate, available }

  useEffect(() => {
    let alive = true;
    getAccountPrivacy().then((s) => {
      if (alive) setState(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  const onChange = async (value) => {
    setState((s) => ({ ...(s || { available: true }), isPrivate: value })); // optimistic
    if (!(await setAccountPrivacy(value))) {
      setState((s) => ({ ...(s || { available: true }), isPrivate: !value }));
      Alert.alert(t("settings.privateAccountErrorTitle"), t("common.pleaseTryAgain"));
      return;
    }
    // Going public accepts pending requests: the bell and the pet profiles change.
    queryClient.invalidateQueries({ queryKey: ["followRequests"] });
    queryClient.invalidateQueries({ queryKey: ["petProfile"] });
  };

  const available = state?.available === true;
  return (
    <View
      testID="account-privacy-row"
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingVertical: 14,
        borderBottomWidth: 1,
        borderBottomColor: COLORS.peach,
      }}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          backgroundColor: COLORS.sand,
          justifyContent: "center",
          alignItems: "center",
          marginRight: 14,
          borderWidth: 1,
          borderColor: COLORS.peach,
        }}
      >
        <Lock size={18} color={COLORS.mutedBrown} />
      </View>
      <View style={{ flex: 1, marginRight: 8 }}>
        <Text style={{ fontSize: 15, color: COLORS.warmBrown, fontWeight: "600" }}>
          {available ? t("settings.privateAccountTitle") : t("settings.accountPrivacy")}
        </Text>
        {available ? (
          <Text style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 2 }}>
            {t("settings.privateAccountHint")}
          </Text>
        ) : null}
      </View>
      {available ? (
        <Switch
          testID="account-privacy-toggle"
          accessibilityLabel={t("settings.privateAccountTitle")}
          value={state.isPrivate === true}
          onValueChange={onChange}
          trackColor={{ false: COLORS.peach, true: COLORS.coral }}
          thumbColor="#FFF"
        />
      ) : (
        <Text style={{ fontSize: 14, color: COLORS.mutedBrown }}>{t("settings.accountPublic")}</Text>
      )}
    </View>
  );
}
