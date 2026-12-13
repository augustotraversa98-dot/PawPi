import React from "react";
import { View, Text } from "react-native";
import { Camera, Check, Sparkles, Plus } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  ELEVATION,
} from "@/constants/theme";
import { Card, PressableScale } from "@/components/ui";
import { speciesEmoji } from "@/constants/species";
import { canAddToToday } from "@/hooks/useDailyAllowance";

// Daily carousel (0181): after the first item of the day, the card offers the next one — the video
// after a photo, the photo after a video, or (lucky day) "add more, N left". It joins today's post.
// The short chip label in the compact "posted" row (the full sentence stays the accessibility label).
const SHORT_ADD = {
  "feed.promptAddVideo": "feed.promptAddVideoShort",
  "feed.promptAddPhoto": "feed.promptAddPhotoShort",
  "feed.promptAddMore": "feed.promptAddMoreShort",
};

function addLabelKey(allowance) {
  if (allowance.lucky) return "feed.promptAddMore";
  if (allowance.can_post_video && !allowance.can_post_photo) return "feed.promptAddVideo";
  if (allowance.can_post_photo && !allowance.can_post_video) return "feed.promptAddPhoto";
  return "feed.promptAddMore";
}

/** What the "add" button names, so the composer can skip "Photo or video?": "photo" | "video" | undefined. */
export function addKind(allowance) {
  const key = addLabelKey(allowance);
  return key === "feed.promptAddVideo" ? "video" : key === "feed.promptAddPhoto" ? "photo" : undefined;
}

export function DailyPromptCard({
  petName,
  petSpecies,
  hasPostedToday,
  todayPostId,
  // What the viewer may still add to today's post (null/undefined = unknown → no "add" button).
  dailyAllowance = null,
  onPostPress,
  onViewTodayPost,
  // The viewer cannot post for this dog (a caregiver): its name. No post button, only what is going on.
  waitingFor = null,
}) {
  const { t } = useTranslation();
  // Once today's moment is posted the card shrinks to one row (Tats, build 50: the big green box
  // pushed friends' moments below the fold): ✓ posted · + Video · View.
  if (hasPostedToday) {
    const canAdd = canAddToToday(dailyAllowance) && onPostPress;
    const addKey = canAdd ? addLabelKey(dailyAllowance) : null;
    return (
      <Card
        level="sm"
        radius={RADIUS.card}
        testID="daily-prompt-posted"
        style={{
          marginHorizontal: SPACING.lg,
          marginTop: SPACING.md,
          marginBottom: SPACING.sm,
          paddingVertical: SPACING.sm,
          paddingHorizontal: SPACING.md,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACING.sm,
        }}
      >
        <View
          style={{
            width: 28,
            height: 28,
            borderRadius: 14,
            backgroundColor: COLORS.sageDark,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Check size={16} color="#FFF" strokeWidth={3} />
        </View>
        <Text
          numberOfLines={1}
          style={[TYPE.subhead, { flex: 1, color: COLORS.warmBrown, fontWeight: "700" }]}
        >
          {t("feed.promptPostedTitle")}
        </Text>
        {canAdd ? (
          <PressableScale
            // "Add a video" / "Add a photo" already made the choice: open that camera, don't ask again.
            onPress={() => onPostPress(addKind(dailyAllowance))}
            accessibilityRole="button"
            accessibilityLabel={t(addKey, { count: dailyAllowance.remaining })}
            testID="daily-prompt-add-more"
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            style={{
              backgroundColor: COLORS.coral,
              borderRadius: RADIUS.chip,
              paddingVertical: 6,
              paddingHorizontal: SPACING.md,
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
            }}
          >
            <Plus size={14} color="#FFF" strokeWidth={3} />
            <Text style={[TYPE.footnote, { color: "#FFF", fontWeight: "800" }]}>
              {t(SHORT_ADD[addKey], { count: dailyAllowance.remaining })}
            </Text>
          </PressableScale>
        ) : null}
        {todayPostId && onViewTodayPost ? (
          <PressableScale
            onPress={onViewTodayPost}
            accessibilityRole="button"
            accessibilityLabel={t("feed.promptViewToday")}
            testID="daily-prompt-view-today"
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
            style={{ paddingVertical: 6, paddingHorizontal: SPACING.xs }}
          >
            <Text style={[TYPE.footnote, { color: COLORS.terracotta, fontWeight: "800" }]}>
              {t("feed.promptViewShort")}
            </Text>
          </PressableScale>
        ) : null}
      </Card>
    );
  }
  return (
    <Card
      level="md"
      radius={RADIUS.card}
      style={{ margin: SPACING.lg, padding: SPACING.xl }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          marginBottom: SPACING.md,
        }}
      >
        <View
          style={{
            width: 46,
            height: 46,
            borderRadius: 23,
            backgroundColor: COLORS.coral,
            justifyContent: "center",
            alignItems: "center",
            marginRight: 13,
            shadowColor: COLORS.coral,
            shadowOffset: { width: 0, height: 3 },
            shadowOpacity: 0.3,
            shadowRadius: 6,
          }}
        >
          <Sparkles size={22} color="#FFF" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
            {t("feed.promptTitle")}
          </Text>
          <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, marginTop: 2 }]}>
            {t("feed.promptSubtitle", { petName, emoji: speciesEmoji(petSpecies) }).trim()}
          </Text>
        </View>
      </View>

      {!hasPostedToday && waitingFor ? (
        <View
          testID="daily-prompt-waiting"
          style={{ padding: SPACING.md, backgroundColor: COLORS.sand, borderRadius: RADIUS.control }}
        >
          <Text style={[TYPE.footnote, { color: COLORS.terracotta, fontWeight: "600", textAlign: "center" }]}>
            {t("feed.lockedWaiting", { petName: waitingFor })}
          </Text>
        </View>
      ) : !hasPostedToday ? (
        // One button, no extra reminder line under it (the card already says it; Tats, 2026-12-10).
        <PressableScale
          onPress={onPostPress}
          accessibilityRole="button"
          style={{
            borderRadius: RADIUS.control,
            padding: SPACING.lg,
            alignItems: "center",
            flexDirection: "row",
            justifyContent: "center",
            gap: SPACING.sm,
            backgroundColor: COLORS.coral,
            shadowColor: COLORS.coral,
            ...ELEVATION.sm,
          }}
        >
          <Camera size={20} color="#FFF" />
          <Text style={[TYPE.headline, { flexShrink: 1, color: "#FFF" }]}>
            {t("feed.promptPostToday")}
          </Text>
        </PressableScale>
      ) : null}
    </Card>
  );
}
