import React, { useRef } from "react";
import { View, Text } from "react-native";
import ReanimatedSwipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import { Trash2 } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/colors";
import { TYPE, RADIUS, SPACING } from "@/constants/theme";

// How far (px) a row must be dragged left before letting go deletes it. Shorter drags spring back.
const DELETE_THRESHOLD = 96;

// A bell row that is deleted by swiping it LEFT (Tats, 2026-12-12). Only a right-side action exists, so any open
// is a delete: no second "Are you sure?" step and no button to aim for (remove friction). The coral panel with
// the bin shows under the row while dragging. Screen readers get the same thing as a "Delete" action on the row
// itself (see accessibilityActions in the bell), since they cannot swipe a row.
export default function SwipeToDelete({ onDelete, children, testID, style }) {
  const { t } = useTranslation();
  const fired = useRef(false);

  const renderRightActions = () => (
    <View
      testID={testID ? `${testID}-delete-action` : undefined}
      style={{
        flex: 1,
        // The visible part (after the corner tuck) is at least the swipe threshold wide, so the word fits: at 96 minus
        // the tuck, "Eliminar" was cut to "liminar" on Android (QA, 2026-12-12).
        minWidth: DELETE_THRESHOLD + RADIUS.card,
        marginLeft: -RADIUS.card, // tucks under the row's rounded corner so no cream gap shows
        paddingLeft: RADIUS.card,
        backgroundColor: COLORS.coral,
        borderTopRightRadius: RADIUS.card,
        borderBottomRightRadius: RADIUS.card,
        alignItems: "flex-end",
        justifyContent: "center",
        paddingRight: SPACING.lg,
      }}
    >
      <View style={{ alignItems: "center", gap: SPACING.xs }}>
        <Trash2 size={22} color={COLORS.cream} />
        <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={[TYPE.caption, { color: COLORS.cream, fontWeight: "800" }]}>
          {t("notifications.delete")}
        </Text>
      </View>
    </View>
  );

  return (
    <View style={style}>
      <ReanimatedSwipeable
        testID={testID}
        friction={1.5}
        rightThreshold={DELETE_THRESHOLD}
        overshootRight
        renderRightActions={renderRightActions}
        onSwipeableWillOpen={() => {
          if (fired.current) return; // one delete per row, even if the gesture reports twice
          fired.current = true;
          onDelete();
        }}
      >
        {children}
      </ReanimatedSwipeable>
    </View>
  );
}
