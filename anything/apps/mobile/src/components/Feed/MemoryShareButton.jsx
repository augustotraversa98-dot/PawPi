import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, View, TouchableOpacity, Text } from "react-native";
import { Share2 } from "lucide-react-native";
import { captureRef } from "react-native-view-shot";
import * as Sharing from "expo-sharing";
import { COLORS } from "@/constants/colors";
import ShareableMemoryCard from "./ShareableMemoryCard";
import { translate } from "@/utils/appAlert";
import { translateVars } from "@/utils/translateVars";

// A share that could not happen (photo never loaded, snapshot failed, no share target) says so in the app
// language instead of a tap that silently does nothing (R6-3-02). Dismissing the share sheet is not a failure.
const alertShareFailed = () =>
  Alert.alert(translate("common.shareFailed", "Couldn't share. Please try again."));

// Share a Memory / Wrapped slide to IG/X (ticket 2.49). REUSES the 2.28 capture+share flow:
// mounts an off-screen ShareableMemoryCard, snapshots it, opens the system share sheet. Any
// failure (capture or sharing unavailable) shows a short message — never a crash.
// Give a slow photo slide up to this long to decode before giving up (ticket 2.62).
const CAPTURE_TIMEOUT_MS = 5000;

export function MemoryShareButton({ card, label = "Share", petName }) {
  const cardRef = useRef(null);
  const [capturing, setCapturing] = useState(false);
  const doneRef = useRef(false);
  const timeoutRef = useRef(null);

  const clearTimer = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const abort = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    clearTimer();
    setCapturing(false);
    alertShareFailed();
  }, [clearTimer]);

  // Fires once the slide is ready: image decoded (photo slide) or laid out
  // (stat/emoji slide). Never snapshots a half-loaded photo card (ticket 2.62).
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
        dialogTitle: translateVars(
          "leftoverUi.onPawpi",
          { name: petName || translate("leftoverUi.myPup", "My pup") },
          "{{name}} on PawPi 🐾",
        ),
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
    // A second tap while the card is still being captured/shared would restart the timeout and later report a
    // failure over a share that is in progress.
    if (capturing) return;
    doneRef.current = false;
    clearTimer();
    timeoutRef.current = setTimeout(abort, CAPTURE_TIMEOUT_MS);
    setCapturing(true);
  };

  return (
    <>
      <TouchableOpacity
        testID="memory-share"
        onPress={onPress}
        accessibilityRole="button"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          backgroundColor: COLORS.coral,
          borderRadius: 14,
          paddingHorizontal: 16,
          paddingVertical: 10,
        }}
      >
        <Share2 size={16} color="#FFF" />
        <Text style={{ flexShrink: 1, fontSize: 14, fontWeight: "800", color: "#FFF" }}>{label}</Text>
      </TouchableOpacity>

      {capturing && (
        <View
          testID="memory-capture-card"
          pointerEvents="none"
          style={{ position: "absolute", left: -9999, top: -9999 }}
        >
          <ShareableMemoryCard
            ref={cardRef}
            petName={petName}
            {...card}
            onReady={onReady}
            onError={abort}
          />
        </View>
      )}
    </>
  );
}

export default MemoryShareButton;
