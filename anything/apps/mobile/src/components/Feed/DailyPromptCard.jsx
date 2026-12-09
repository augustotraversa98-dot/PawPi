import React from "react";
import { View, Text } from "react-native";
import { Camera, Sparkles, PawPrint, Plus } from "lucide-react-native";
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
function addLabelKey(allowance) {
  if (allowance.lucky) return "feed.promptAddMore";
  if (allowance.can_post_video && !allowance.can_post_photo) return "feed.promptAddVideo";
  if (allowance.can_post_photo && !allowance.can_post_video) return "feed.promptAddPhoto";
  return "feed.promptAddMore";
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
        <>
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
          <View
            style={{
              marginTop: SPACING.md,
              padding: SPACING.sm,
              backgroundColor: COLORS.sand,
              borderRadius: RADIUS.control,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            <PawPrint size={13} color={COLORS.terracotta} />
            <Text style={[TYPE.footnote, { flexShrink: 1, color: COLORS.terracotta, fontWeight: "600" }]}>
              {t("feed.promptReminder", { petName })}
            </Text>
          </View>
        </>
      ) : (
        <View
          style={{
            backgroundColor: "#E8F5E9",
            borderRadius: RADIUS.control,
            padding: SPACING.lg,
            alignItems: "center",
            gap: SPACING.xs,
            borderWidth: 1,
            borderColor: "#C8E6C9",
          }}
        >
          <Text style={{ fontSize: 22 }}>✨</Text>
          <Text style={[TYPE.body, { color: "#2E7D32", fontWeight: "800" }]}>
            {t("feed.promptPostedTitle")}
          </Text>
          <Text
            style={[
              TYPE.footnote,
              { color: "#388E3C", textAlign: "center", marginBottom: SPACING.sm },
            ]}
          >
            {canAddToToday(dailyAllowance)
              ? t("feed.promptPostedAddBody", { petName })
              : t("feed.promptPostedBody", { petName })}
          </Text>
          {canAddToToday(dailyAllowance) && onPostPress ? (
            <PressableScale
              onPress={onPostPress}
              accessibilityRole="button"
              testID="daily-prompt-add-more"
              style={{
                backgroundColor: COLORS.coral,
                borderRadius: RADIUS.control,
                paddingVertical: SPACING.sm,
                paddingHorizontal: SPACING.lg,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                marginBottom: SPACING.xs,
              }}
            >
              <Plus size={16} color="#FFF" />
              <Text style={[TYPE.subhead, { color: "#FFF", flexShrink: 1 }]}>
                {t(addLabelKey(dailyAllowance), { count: dailyAllowance.remaining })}
              </Text>
            </PressableScale>
          ) : null}
          {todayPostId && onViewTodayPost && (
            <PressableScale
              onPress={onViewTodayPost}
              accessibilityRole="button"
              style={{
                backgroundColor: COLORS.sage,
                borderRadius: RADIUS.control,
                paddingVertical: SPACING.sm,
                paddingHorizontal: SPACING.lg,
              }}
            >
              <Text style={[TYPE.subhead, { color: "#FFF" }]}>
                {t("feed.promptViewToday")}
              </Text>
            </PressableScale>
          )}
        </View>
      )}
    </Card>
  );
}
