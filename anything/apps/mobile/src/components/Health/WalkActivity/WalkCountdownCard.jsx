import React, { useState } from "react";
import { COLORS } from "@/constants/theme";
import { useTranslation } from "react-i18next";
import { View, Text, TouchableOpacity, Alert } from "react-native";
import {
  CheckCircle,
  Clock,
  Zap,
  Play,
  Calendar as CalendarIcon,
} from "lucide-react-native";
import { getTimeDisplay } from "@/data/remindersData";
import { formatScheduledTime } from "@/utils/scheduledTimeFormat";
import StartWalkModal from "./StartWalkModal";
import PostWalkFeedbackModal from "./PostWalkFeedbackModal";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { addWalkToCalendar } from "@/utils/calendarIntegration";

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
  honey: "#FFB74D",
};

// onComplete(reminder, extra): "Paseo hecho" (no timer) — Today saves a quick walk log. onLogged(reminder): the timer's
// feedback sheet already saved the walk, so Today only marks the instance done (no second walk log).
export default function WalkCountdownCard({ reminder, onComplete, onLogged, onSnooze }) {
  const [startWalkVisible, setStartWalkVisible] = useState(false);
  const [postWalkVisible, setPostWalkVisible] = useState(false);
  const [walkData, setWalkData] = useState(null);
  const { t } = useTranslation();
  const { data: currentPet } = useCurrentPet();

  const timeDisplay = getTimeDisplay(reminder);
  const petName = currentPet?.name || t("walkFeedback.yourDog");

  // Extract walk info from reminder
  const walk = reminder.relatedWalk || {
    name: reminder.title || t("walkItem.walk"),
    durationMinutes: reminder.walkDuration || 30,
    pace: reminder.walkPace || "normal",
    notes: reminder.notes || "",
  };

  const handleStartWalk = () => {
    setStartWalkVisible(true);
  };

  const handleWalkComplete = (completedWalkData) => {
    setStartWalkVisible(false);
    setWalkData(completedWalkData);
    setPostWalkVisible(true);
  };

  const handlePostWalkComplete = () => {
    setPostWalkVisible(false);
    setWalkData(null);
    (onLogged ?? onComplete)(reminder);
    Alert.alert(t("walkCountdownAlerts.completedTitle"), t("walkCountdownAlerts.completedBody", { name: walk.name }));
  };

  // "Paseo hecho": the walk happened without the timer. Today saves it as a walk (it shows in "Hecho hoy", where a note
  // can be added) and confirms on screen. It used to only dismiss the reminder, so the walk was never recorded.
  const handleLogManually = () => {
    onComplete(reminder, { action: "walked" });
  };

  return (
    <>
      <View
        style={{
          backgroundColor: "#FFF4E5",
          borderRadius: 20,
          padding: 20,
          marginBottom: 16,
          borderWidth: 2,
          borderColor: "#FFD699",
          shadowColor: C.honey,
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: 0.3,
          shadowRadius: 12,
          elevation: 6,
        }}
      >
        {/* Time-sensitive badge */}
        {reminder.timeSensitive && (
          <View
            style={{
              position: "absolute",
              top: 12,
              right: 12,
              backgroundColor: C.coral,
              borderRadius: 16,
              paddingHorizontal: 10,
              paddingVertical: 4,
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
            }}
          >
            <Zap size={12} color="#FFF" />
            <Text style={{ fontSize: 10, fontWeight: "800", color: "#FFF" }}>
              {t("healthUi.walkCountdownCard.timeSensitive")}
            </Text>
          </View>
        )}

        {/* Icon and countdown */}
        <View style={{ alignItems: "center", marginBottom: 16, marginTop: 8 }}>
          <Text style={{ fontSize: 48, marginBottom: 8 }}>🚶</Text>
          <Text
            style={{
              fontSize: 32,
              fontWeight: "800",
              color: C.coral,
              marginBottom: 4,
            }}
          >
            {timeDisplay}
          </Text>
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: C.mutedBrown,
              marginBottom: 4,
            }}
          >
            {formatScheduledTime(reminder.scheduledAt ?? reminder.nextTriggerAt)}
          </Text>
          <Text
            style={{
              fontSize: 18,
              fontWeight: "700",
              color: C.warmBrown,
              marginBottom: 2,
            }}
          >
            {walk.name}
          </Text>
          <Text
            style={{
              fontSize: 12,
              color: C.mutedBrown,
              marginTop: 4,
              fontWeight: "600",
            }}
          >
            {t("healthUi.walkCountdownCard.summary", {
              name: petName,
              minutes: walk.durationMinutes,
              pace: t(`walkFeedback.paceOpt.${walk.pace || "normal"}`, { defaultValue: walk.pace }),
            })}
          </Text>

          {/* Add to Calendar */}
          <TouchableOpacity
            accessibilityRole="button"
            onPress={async () => {
              await addWalkToCalendar(walk, petName);
            }}
            style={{
              marginTop: 8,
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 10,
              backgroundColor: C.card,
              borderWidth: 1,
              borderColor: C.sage + "40",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              alignSelf: "center",
            }}
          >
            <CalendarIcon size={12} color={C.sage} />
            <Text
              style={{
                flexShrink: 1,
                fontSize: 11,
                fontWeight: "600",
                color: C.sage,
              }}
            >
              {t("healthUi.walkCountdownCard.addToCalendar")}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Action Buttons */}
        <View style={{ gap: 10 }}>
          {/* Primary: Start walk */}
          <TouchableOpacity
            accessibilityRole="button"
            onPress={handleStartWalk}
            style={{
              backgroundColor: C.coral,
              borderRadius: 14,
              paddingVertical: 14,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              shadowColor: C.coral,
              shadowOffset: { width: 0, height: 3 },
              shadowOpacity: 0.3,
              shadowRadius: 6,
              elevation: 4,
            }}
          >
            <Play size={18} color="#FFF" />
            <Text style={{ fontSize: 15, fontWeight: "800", color: "#FFF" }}>
              {t("healthUi.walkCountdownCard.startWalk")}
            </Text>
          </TouchableOpacity>

          {/* Secondary: Log manually */}
          <TouchableOpacity
            accessibilityRole="button"
            onPress={handleLogManually}
            style={{
              backgroundColor: C.sand,
              borderRadius: 14,
              paddingVertical: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              borderWidth: 1.5,
              borderColor: C.peach,
            }}
          >
            <CheckCircle size={16} color={C.mutedBrown} />
            <Text
              style={{ fontSize: 14, fontWeight: "700", color: C.mutedBrown }}
            >
              {t("healthUi.walkCountdownCard.walkDone")}
            </Text>
          </TouchableOpacity>

          {/* Tertiary: Snooze */}
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => onSnooze(reminder)}
            style={{
              backgroundColor: C.sand,
              borderRadius: 14,
              paddingVertical: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              borderWidth: 1.5,
              borderColor: C.peach,
            }}
          >
            <Clock size={16} color={C.mutedBrown} />
            <Text
              style={{ fontSize: 14, fontWeight: "700", color: C.mutedBrown }}
            >
              {t("healthUi.walkCountdownCard.snooze")}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Start Walk Modal */}
      <StartWalkModal
        visible={startWalkVisible}
        onClose={() => setStartWalkVisible(false)}
        walk={walk}
        petName={petName}
        onWalkComplete={handleWalkComplete}
      />

      {/* Post-Walk Feedback Modal */}
      <PostWalkFeedbackModal
        visible={postWalkVisible}
        onClose={() => setPostWalkVisible(false)}
        walkData={walkData}
        onComplete={handlePostWalkComplete}
      />
    </>
  );
}
