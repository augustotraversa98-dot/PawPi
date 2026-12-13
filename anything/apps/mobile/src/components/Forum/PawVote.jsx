import React from "react";
import { useTranslation } from "react-i18next";
import { View, Text, TouchableOpacity } from "react-native";
import { PawPrint } from "lucide-react-native";
import { COLORS, TYPE } from "@/constants/theme";

/**
 * PawVote — the Comunidad "patita" for a forum thread or comment, the same gesture as a feed post:
 * tap to give one, tap again to take it back. It replaced Reddit-style up/down arrows with a bare
 * score on the left of each card, which read as unexplained numbers (iOS build 50). There is no
 * downvote; reporting covers bad posts. It still talks to /api/forum/vote, sending only 1 or 0.
 * A score left lower by an old downvote never shows below 0.
 */
export default function PawVote({ score = 0, myVote = null, onVote, testIDPrefix = "paw", size = 16 }) {
  const { t } = useTranslation();
  const given = myVote === 1;
  const count = Math.max(0, Number(score) || 0);
  const color = given ? COLORS.coral : COLORS.mutedBrown;
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={t("feed.pawsCount", { count })}
      accessibilityState={{ selected: given }}
      testID={`${testIDPrefix}-paw`}
      onPress={() => onVote(given ? 0 : 1)}
      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
        <PawPrint size={size} color={color} fill={given ? COLORS.coral : "none"} />
        <Text testID={`${testIDPrefix}-count`} style={[TYPE.footnote, { color, fontWeight: "700" }]}>
          {count}
        </Text>
      </View>
    </TouchableOpacity>
  );
}
