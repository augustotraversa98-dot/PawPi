import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, View, TouchableOpacity, Text } from "react-native";
import { Share2 } from "lucide-react-native";
import { captureRef } from "react-native-view-shot";
import * as Sharing from "expo-sharing";
import { COLORS } from "@/constants/colors";
import ShareableDailyCard from "./ShareableDailyCard";
import { translate } from "@/utils/appAlert";
import { translateVars } from "@/utils/translateVars";

// A share that could not happen (photo never loaded, snapshot failed, no share target) says so in the app
// language instead of a tap that silently does nothing (R6-3-02). Dismissing the share sheet is not a failure.
const alertShareFailed = () =>
  Alert.alert(translate("common.shareFailed", "Couldn't share. Please try again."));

// The enhanced default text for X / the share sheet (ticket 2.28).
export function shareCaption(petName) {
  const name = petName || translate("leftoverUi.myPupLower", "my pup");
  return translateVars(
    "leftoverUi.dailyShareCaption",
    { name },
    "Meet {{name}} 🐾 today's daily on PawPi — one honest moment a day.",
  );
}

// A Share affordance for a daily photo (ticket 2.28). Tapping mounts an off-screen
// ShareableDailyCard, snapshots it to an image (react-native-view-shot), and opens the
// system share sheet (expo-sharing → Instagram Stories / X / etc.). Optional + graceful:
// any failure (capture or sharing unavailable) shows a short message, never a crash. The daily-post
// flow + BeReal lock are untouched.
// How long to wait for the photo to decode before giving up (ticket 2.62). A slow
// image must never hang the share forever — and we never snapshot a blank card.
const CAPTURE_TIMEOUT_MS = 5000;

export function DailyShareButton({ petName, photoUri, locked, size = 20, color, label }) {
  const { t } = useTranslation();
  const cardRef = useRef(null);
  const [capturing, setCapturing] = useState(false);
  const doneRef = useRef(false); // guards against onReady/onError/timeout double-firing
  const timeoutRef = useRef(null);

  const clearTimer = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  // Tear down a pending capture without sharing — used on error/timeout.
  const abort = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    clearTimer();
    setCapturing(false);
    alertShareFailed();
  }, [clearTimer]);

  // Fires only once the hero image has actually decoded (ticket 2.62), so the
  // snapshot contains the real photo, not the blank cream center.
  const onReady = useCallback(async () => {
    if (doneRef.current) return;
    doneRef.current = true;
    clearTimer();
    try {
      const uri = await captureRef(cardRef, { format: "png", quality: 1 });
      const available = await Sharing.isAvailableAsync().catch(() => false);
      if (!available || !uri) throw new Error("share-unavailable");
      await Sharing.shareAsync(uri, {
        mimeType: "image/png",
        dialogTitle: shareCaption(petName),
        UTI: "public.png",
      });
    } catch {
      alertShareFailed();
    } finally {
      setCapturing(false);
    }
  }, [petName, clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);

  const onPress = () => {
    if (locked || !photoUri) return;
    // A second tap while the card is still being captured/shared would restart the timeout and later report a
    // failure over a share that is in progress.
    if (capturing) return;
    doneRef.current = false;
    clearTimer();
    timeoutRef.current = setTimeout(abort, CAPTURE_TIMEOUT_MS);
    setCapturing(true); // mounts the off-screen card; capture waits for image load
  };

  return (
    <>
      {label ? (
        <TouchableOpacity
          testID="daily-share"
          onPress={onPress}
          disabled={locked}
          accessibilityRole="button"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            paddingVertical: 10,
            paddingHorizontal: 16,
            borderRadius: 999,
            backgroundColor: COLORS.coral,
          }}
        >
          <Share2 size={size} color="#FFF" />
          <Text style={{ flexShrink: 1, color: "#FFF", fontWeight: "800", fontSize: 14 }}>{label}</Text>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={t("common.share")} testID="daily-share" onPress={onPress} disabled={locked}>
          <Share2 size={size} color={locked ? COLORS.peach : color || COLORS.mutedBrown} />
        </TouchableOpacity>
      )}

      {capturing && (
        <View
          testID="share-capture-card"
          pointerEvents="none"
          style={{ position: "absolute", left: -9999, top: -9999 }}
        >
          <ShareableDailyCard
            ref={cardRef}
            petName={petName}
            photoUri={photoUri}
            onReady={onReady}
            onError={abort}
          />
        </View>
      )}
    </>
  );
}

export default DailyShareButton;
