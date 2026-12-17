import React from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  useWindowDimensions,
} from "react-native";
import { Image } from "expo-image";
import { useTranslation } from "react-i18next";
import { Play } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { FEED_IMAGE_PROPS } from "@/utils/feedImageProps";


// Shared "daily moments" image grid — the pet social profile and the business storefront show
// the SAME 3-up tile grid so posts read as a gallery, not a flat list. Presentational only.
//
// `moments`: [{ id, imageUri?, body?, badge? }]
//   • imageUri — when set, the tile is that image; otherwise it's a text tile (body preview),
//     so text-only business posts stay reachable.
//   • isVideo — a video moment: the tile shows its poster (imageUri) with a play mark, or a plain
//     play tile when it has no poster, so a video never reads as an empty square.
//   • badge — optional { icon, count } rendered as a dark pill bottom-left (pet: paws;
//     business: comments).
// `onOpen(moment)` opens the detail. `isLoading` shows a spinner while the first page loads.
// `empty` is the caller's own empty-state node (each screen keeps its own copy), rendered when
// there are no moments and nothing is loading. `tileTestID` tags each tappable tile.
export function MomentsGrid({
  moments = [],
  onOpen,
  isLoading = false,
  empty = null,
  tileTestID,
}) {
  // 3-up grid: full width minus the two SPACING.lg page gutters (16 each) minus the two
  // inter-tile gaps (SPACING.xs = 4 each), divided by three. Matches pet-profile's original math.
  // Live window width (not read once at load: on Android it can be stale, and it changes on rotate / split screen / foldables).
  const { width: SCREEN_W } = useWindowDimensions();
  const { t } = useTranslation();
  const TILE = (SCREEN_W - 32 - 8) / 3;
  if (isLoading && moments.length === 0) {
    return (
      <View style={{ alignItems: "center", paddingVertical: SPACING.huge }}>
        <ActivityIndicator size="large" color={COLORS.coral} />
      </View>
    );
  }

  if (moments.length === 0) {
    return empty;
  }

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs }}>
      {moments.map((m, i) => (
        <TouchableOpacity
          key={m.id}
          testID={tileTestID}
          accessibilityRole="imagebutton"
          // A media tile has no text of its own, so without a name a screen reader only says
          // "button". Text tiles already read their own body preview, so they keep no label.
          accessibilityLabel={
            m.imageUri || m.isVideo
              ? t(m.isVideo ? "momentsGrid.videoA11y" : "momentsGrid.photoA11y", {
                  index: i + 1,
                  total: moments.length,
                })
              : undefined
          }
          activeOpacity={0.88}
          onPress={() => onOpen?.(m)}
          style={{ position: "relative" }}
        >
          {m.imageUri ? (
            <Image
              {...FEED_IMAGE_PROPS}
              testID="moments-grid-image"
              source={{ uri: m.imageUri }}
              style={{
                width: TILE,
                height: TILE,
                borderRadius: RADIUS.control,
                backgroundColor: MATERIALS.surfaceSunken,
              }}
              contentFit="cover"
            />
          ) : m.isVideo ? (
            <View
              testID="moments-grid-video-placeholder"
              style={{
                width: TILE,
                height: TILE,
                borderRadius: RADIUS.control,
                backgroundColor: COLORS.warmBrown,
              }}
            />
          ) : (
            <View
              style={{
                width: TILE,
                height: TILE,
                borderRadius: RADIUS.control,
                backgroundColor: COLORS.sand,
                borderWidth: 1,
                borderColor: COLORS.peach,
                padding: SPACING.sm,
                justifyContent: "center",
              }}
            >
              <Text
                numberOfLines={5}
                style={[TYPE.caption, { color: COLORS.warmBrown, lineHeight: 15 }]}
              >
                {m.body || ""}
              </Text>
            </View>
          )}

          {m.isVideo ? (
            <View
              testID="moments-grid-video-mark"
              pointerEvents="none"
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: TILE,
                height: TILE,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: "rgba(59,36,27,0.6)",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Play size={16} color={COLORS.cream} fill={COLORS.cream} />
              </View>
            </View>
          ) : null}

          {m.badge ? (
            <View
              style={{
                position: "absolute",
                bottom: SPACING.xs + 2,
                left: SPACING.xs + 2,
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: "rgba(59,36,27,0.6)",
                borderRadius: RADIUS.chip,
                paddingHorizontal: 7,
                paddingVertical: 3,
                gap: 3,
              }}
            >
              {m.badge.icon}
              <Text
                style={[
                  TYPE.caption,
                  { color: "#FFF", fontWeight: "700", letterSpacing: 0 },
                ]}
              >
                {m.badge.count}
              </Text>
            </View>
          ) : null}
        </TouchableOpacity>
      ))}
    </View>
  );
}

export default MomentsGrid;
