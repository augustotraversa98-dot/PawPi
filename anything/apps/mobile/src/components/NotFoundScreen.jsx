// What a person sees when a link opens a screen PawPi doesn't have (an old or broken link, a deep link
// the router can't map). Release builds used to show the app-template's developer page here — English
// only, listing every internal route. This is the friendly version: one line, one way home. "Home" is
// "/", the EntryPoint, which sends a signed-in person to their feed and anyone else to Welcome.

import React from "react";
import { View, Text } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { COLORS, SPACING, TYPE } from "@/constants/theme";
import { Button } from "@/components/ui/Button";

export function NotFoundScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <View
      testID="not-found-screen"
      style={{
        flex: 1,
        backgroundColor: COLORS.cream,
        alignItems: "center",
        justifyContent: "center",
        paddingTop: insets.top + SPACING.xl,
        paddingBottom: insets.bottom + SPACING.xl,
        paddingHorizontal: SPACING.xxl,
      }}
    >
      <Text style={[TYPE.title2, { color: COLORS.warmBrown, textAlign: "center" }]}>
        {t("notFoundScreen.title")}
      </Text>
      <Text
        style={[
          TYPE.body,
          { color: COLORS.mutedBrown, textAlign: "center", marginTop: SPACING.md, marginBottom: SPACING.xl },
        ]}
      >
        {t("notFoundScreen.body")}
      </Text>
      <Button
        title={t("notFoundScreen.goHome")}
        variant="primary"
        size="lg"
        testID="not-found-go-home"
        onPress={() => router.replace("/")}
      />
    </View>
  );
}

export default NotFoundScreen;
