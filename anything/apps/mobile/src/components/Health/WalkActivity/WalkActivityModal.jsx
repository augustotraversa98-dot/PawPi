import React, { useState } from "react";
import useSingleFlight from "@/hooks/useSingleFlight";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  TextInput,
  ActivityIndicator,
  Alert,
} from "react-native";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { X, Check, Play, Edit3, Users, AlertCircle } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePageSheetTopInset } from "@/hooks/useSheetInsets";
import { useLogWalk } from "@/hooks/useHealthTracking";
import useDiscardGuard from "@/hooks/useDiscardGuard";
import WalkTrackingSettings from "./WalkTrackingSettings";
import DateField from "@/components/DateField";
import TimeField from "@/components/TimeField";
import { getLocalPostDateString } from "@/utils/dateUtils";
import StartWalkModal from "./StartWalkModal";
import PostWalkFeedbackModal from "./PostWalkFeedbackModal";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { speciesCan } from "@/constants/species";
import { speciesT } from "@/utils/speciesCopy";
import { WALK_TRACKING_INTEGRATIONS_ENABLED } from "@/constants/featureFlags";
import { useTranslation } from "react-i18next";
import {
  decimalToInput,
  DISTANCE_MAX,
  parseDistance,
  parseWholeNumber,
  WALK_MINUTES_MAX,
} from "@/utils/decimal";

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
};

// Today's date and the current time, as the date / time fields hold them ("YYYY-MM-DD", "HH:MM").
export function nowParts(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return { date: getLocalPostDateString(now), time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, changed: false };
}

// The walk's start as an ISO instant, from the local date + time picked; null when left at "now" or unreadable.
export function walkStartIso(when) {
  if (!when?.changed || !/^\d{4}-\d{2}-\d{2}$/.test(when.date || "") || !/^\d{2}:\d{2}/.test(when.time || "")) return null;
  const [y, m, d] = when.date.split("-").map(Number);
  const [hh, mm] = when.time.split(":").map(Number);
  const at = new Date(y, m - 1, d, hh, mm, 0, 0);
  return Number.isFinite(at.getTime()) ? at.toISOString() : null;
}

export default function WalkActivityModal({
  visible,
  onClose,
  initialMode = "quickChoice",
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  // iOS pageSheets already start below the status bar; only Android (full-screen, edge-to-edge) needs it.
  const sheetTop = usePageSheetTopInset();
  const logWalkMutation = useLogWalk();
  const { data: currentPet } = useCurrentPet();
  // Species without walks (a cat, a rabbit…) log an activity / play session by hand: no "Start walk" timer (0178).
  const canWalk = speciesCan(currentPet?.species, "walks");
  // "Start walk" times a real walk (StartWalkModal), then PostWalkFeedbackModal saves it. It used to only say
  // "Walk started!" and close, with nothing timed or saved.
  const [timerVisible, setTimerVisible] = useState(false);
  const [finishedWalk, setFinishedWalk] = useState(null);

  const [step, setStep] = useState(canWalk ? initialMode : "walkLog");
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [confirmationMessage, setConfirmationMessage] = useState("");

  // Walk log state
  // Both are the field's text, read on save: turning each keystroke into a number made "2,5" impossible to type.
  const [duration, setDuration] = useState("20");
  const [distance, setDistance] = useState(() => decimalToInput(1));
  const [pace, setPace] = useState("normal");
  const [energyAfter, setEnergyAfter] = useState("normal");
  const [pottyPoo, setPottyPoo] = useState(0);
  const [pottyPee, setPottyPee] = useState(0);
  const [route, setRoute] = useState("");
  const [location, setLocation] = useState("");
  const [walkNotes, setWalkNotes] = useState("");
  // When the walk started: a manual log is often this morning's walk (QA 2026-12-12 R2-12). Defaults to now; only a
  // changed value is sent (the server keeps "now" otherwise).
  const [walkWhen, setWalkWhen] = useState(nowParts);

  const resetForm = () => {
    setStep(canWalk ? "quickChoice" : "walkLog");
    setShowConfirmation(false);
    setConfirmationMessage("");
    setDuration("20");
    setDistance(decimalToInput(1));
    setPace("normal");
    setEnergyAfter("normal");
    setPottyPoo(0);
    setPottyPee(0);
    setRoute("");
    setLocation("");
    setWalkNotes("");
    setWalkWhen(nowParts());
  };

  const handleStartWalk = () => {
    setTimerVisible(true);
  };

  const handleTimedWalkFinished = (walkData) => {
    setTimerVisible(false);
    setFinishedWalk(walkData);
  };

  const handleTimedWalkSaved = () => {
    setFinishedWalk(null);
    resetForm();
    onClose();
  };

  // One tap, one log: the save buttons were disabled only through isPending, which turns true after a re-render,
  // so a quick double tap on a busy phone logged the same entry twice (Pee / Vomit got the same fix, night run 2).
  const singleFlight = useSingleFlight();
  const handleWalkLogSubmit = () => singleFlight(async () => {
    const minutes = parseWholeNumber(duration, { max: WALK_MINUTES_MAX });
    if (minutes.invalid) {
      Alert.alert(t("common.error"), t("common.invalidMinutes"));
      return;
    }
    const km = parseDistance(distance);
    if (km.invalid) {
      Alert.alert(t("common.error"), t("common.invalidDistance", { max: DISTANCE_MAX }));
      return;
    }
    const startTime = walkStartIso(walkWhen);
    if (startTime && new Date(startTime).getTime() > Date.now()) {
      Alert.alert(t("common.error"), t("trackers.walk.futureTime"));
      return;
    }
    try {
      await logWalkMutation.mutateAsync({
        startTime,
        duration: minutes.value ?? 0,
        distance: km.value ?? 0,
        pace,
        energyAfter,
        pottyEvents: {
          poo: pottyPoo,
          pee: pottyPee,
        },
        route,
        location,
        notes: walkNotes,
      });

      setConfirmationMessage(speciesT(t, currentPet?.species, "trackers.walk.loggedMsg"));
      setShowConfirmation(true);
      setTimeout(() => {
        resetForm();
        onClose();
      }, 1500);
    } catch (error) {
      console.error("Walk log submit failed:", error);
    }
  });

  const closeAndReset = () => {
    resetForm();
    onClose();
  };
  // Android Back / X on a filled manual walk log asks before throwing it away (R2-D-22), like the other
  // health logs. Untouched form, the quick-choice step or the "logged" confirmation close at once; Back
  // mid-save is ignored.
  const handleClose = useDiscardGuard({
    isDirty: () =>
      !showConfirmation &&
      step === "walkLog" &&
      (duration !== "20" ||
        distance !== decimalToInput(1) ||
        pace !== "normal" ||
        energyAfter !== "normal" ||
        pottyPoo !== 0 ||
        pottyPee !== 0 ||
        route.trim() !== "" ||
        location.trim() !== "" ||
        walkNotes.trim() !== "" ||
        !!walkWhen.changed),
    onClose: closeAndReset,
    busy: !!logWalkMutation.isPending,
  });

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleClose}
    >
      <View
        style={{ flex: 1, backgroundColor: C.cream, paddingTop: sheetTop }}
      >
        {/* Header */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 20,
            paddingVertical: 16,
            borderBottomWidth: 1,
            borderBottomColor: C.peach,
          }}
        >
          <Text style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown }}>
            {step === "walkLog" && speciesT(t, currentPet?.species, "trackers.walk.titleLog")}
            {step === "quickChoice" && t("trackers.walk.titleActivity")}
          </Text>
          <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            onPress={handleClose}
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              backgroundColor: C.sand,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <X size={18} color={C.warmBrown} />
          </TouchableOpacity>
        </View>

        <KeyboardAwareScrollView
          inPageSheet
          style={{ flex: 1 }}
          contentContainerStyle={{
            padding: 20,
            paddingBottom: insets.bottom + 20,
          }}
        >
          {/* Confirmation Screen */}
          {showConfirmation && (
            <View style={{ alignItems: "center", paddingVertical: 60 }}>
              <View
                style={{
                  width: 80,
                  height: 80,
                  borderRadius: 40,
                  backgroundColor: C.sage + "20",
                  justifyContent: "center",
                  alignItems: "center",
                  marginBottom: 20,
                }}
              >
                <Check size={40} color={C.sage} />
              </View>
              <Text
                style={{
                  fontSize: 22,
                  fontWeight: "800",
                  color: C.warmBrown,
                  marginBottom: 8,
                }}
              >
                {confirmationMessage}
              </Text>
            </View>
          )}

          {/* Quick Choice Screen */}
          {!showConfirmation && step === "quickChoice" && (
            <View style={{ gap: 12 }}>
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: "700",
                  color: C.warmBrown,
                  marginBottom: 4,
                }}
              >
                {t("trackers.walk.choosePrompt")}
              </Text>

              <TouchableOpacity
                accessibilityRole="button"
                onPress={handleStartWalk}
                style={{
                  backgroundColor: C.coral,
                  borderRadius: 18,
                  padding: 20,
                  alignItems: "center",
                  flexDirection: "row",
                  gap: 14,
                  shadowColor: C.coral,
                  shadowOffset: { width: 0, height: 4 },
                  shadowOpacity: 0.25,
                  shadowRadius: 8,
                  elevation: 4,
                }}
              >
                <View
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 24,
                    backgroundColor: "#FFF",
                    justifyContent: "center",
                    alignItems: "center",
                  }}
                >
                  <Play size={22} color={C.coral} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontSize: 16,
                      fontWeight: "800",
                      color: "#FFF",
                      marginBottom: 4,
                    }}
                  >
                    {t("trackers.walk.startWalk")}
                  </Text>
                  <Text
                    style={{
                      fontSize: 13,
                      color: "#FFF",
                      opacity: 0.9,
                    }}
                  >
                    {t("trackers.walk.startWalkDesc")}
                  </Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => setStep("walkLog")}
                style={{
                  backgroundColor: C.card,
                  borderRadius: 18,
                  padding: 20,
                  alignItems: "center",
                  flexDirection: "row",
                  gap: 14,
                  borderWidth: 1.5,
                  borderColor: C.peach,
                }}
              >
                <View
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 24,
                    backgroundColor: C.sage + "20",
                    justifyContent: "center",
                    alignItems: "center",
                  }}
                >
                  <Edit3 size={22} color={C.sage} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontSize: 16,
                      fontWeight: "800",
                      color: C.warmBrown,
                      marginBottom: 4,
                    }}
                  >
                    {t("trackers.walk.logManually")}
                  </Text>
                  <Text
                    style={{
                      fontSize: 13,
                      color: C.mutedBrown,
                    }}
                  >
                    {t("trackers.walk.logManuallyDesc")}
                  </Text>
                </View>
              </TouchableOpacity>
            </View>
          )}

          {/* Walk Log Form */}
          {!showConfirmation && step === "walkLog" && (
            <View style={{ gap: 20 }}>
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: "700",
                  color: C.warmBrown,
                  marginBottom: -8,
                }}
              >
                {t("trackers.walk.details")}
              </Text>

              {/* When it started (full-width fields, docs: DateField/TimeField convention) */}
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 14, fontWeight: "600", color: C.warmBrown }}>
                  {t("trackers.walk.whenLabel")}
                </Text>
                <DateField
                  testID="walk-log-date"
                  value={walkWhen.date}
                  maximumDate={new Date()}
                  onChange={(date) => setWalkWhen((w) => ({ ...w, date, changed: true }))}
                />
                <TimeField
                  testID="walk-log-time"
                  value={walkWhen.time}
                  onChange={(time) => setWalkWhen((w) => ({ ...w, time, changed: true }))}
                />
              </View>

              {/* Duration */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 8,
                  }}
                >
                  {t("trackers.walk.durationLabel")}
                </Text>
                <TextInput
                  accessibilityLabel={t("trackers.walk.durationLabel")}
                  value={duration}
                  onChangeText={setDuration}
                  keyboardType="number-pad"
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 12,
                    padding: 14,
                    fontSize: 14,
                    color: C.warmBrown,
                    borderWidth: 1.5,
                    borderColor: C.peach,
                  }}
                />
              </View>

              {/* Distance */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 8,
                  }}
                >
                  {t("trackers.walk.distanceLabel")}
                </Text>
                <TextInput
                  accessibilityLabel={t("trackers.walk.distanceLabel")}
                  value={distance}
                  onChangeText={setDistance}
                  keyboardType="decimal-pad"
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 12,
                    padding: 14,
                    fontSize: 14,
                    color: C.warmBrown,
                    borderWidth: 1.5,
                    borderColor: C.peach,
                  }}
                />
              </View>

              {/* Pace */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 10,
                  }}
                >
                  {t("trackers.walk.pace")}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {["relaxed", "normal", "active"].map((p) => (
                    <TouchableOpacity
                      accessibilityRole="button"
                      key={p}
                      onPress={() => setPace(p)}
                      style={{
                        flex: 1,
                        paddingVertical: 12,
                        borderRadius: 12,
                        backgroundColor: pace === p ? C.coral : C.sand,
                        borderWidth: 1.5,
                        borderColor: pace === p ? C.coral : C.peach,
                        alignItems: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: pace === p ? "700" : "600",
                          color: pace === p ? "#FFF" : C.warmBrown,
                        }}
                      >
                        {t(`walkFeedback.paceOpt.${p}`)}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* Energy after walk */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 10,
                  }}
                >
                  {t("trackers.walk.energyLabel")}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {["low", "normal", "high"].map((e) => (
                    <TouchableOpacity
                      accessibilityRole="button"
                      key={e}
                      onPress={() => setEnergyAfter(e)}
                      style={{
                        flex: 1,
                        paddingVertical: 12,
                        borderRadius: 12,
                        backgroundColor: energyAfter === e ? C.coral : C.sand,
                        borderWidth: 1.5,
                        borderColor: energyAfter === e ? C.coral : C.peach,
                        alignItems: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: energyAfter === e ? "700" : "600",
                          color: energyAfter === e ? "#FFF" : C.warmBrown,
                        }}
                      >
                        {t(`walkFeedback.level.${e}`)}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* Potty events */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 10,
                  }}
                >
                  {t("trackers.walk.pottyLabel")}
                </Text>
                <View style={{ flexDirection: "row", gap: 12 }}>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 12,
                        color: C.mutedBrown,
                        marginBottom: 6,
                      }}
                    >
                      {t("healthUi.walkActivityModal.poo")}
                    </Text>
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      {[0, 1, 2, 3].map((count) => (
                        <TouchableOpacity
                          accessibilityRole="button"
                          key={count}
                          onPress={() => setPottyPoo(count)}
                          style={{
                            flex: 1,
                            paddingVertical: 10,
                            borderRadius: 10,
                            backgroundColor:
                              pottyPoo === count ? COLORS.warmBrown : C.sand,
                            borderWidth: 1.5,
                            borderColor:
                              pottyPoo === count ? COLORS.warmBrown : C.peach,
                            alignItems: "center",
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: pottyPoo === count ? "700" : "600",
                              color: pottyPoo === count ? "#FFF" : C.warmBrown,
                            }}
                          >
                            {count}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 12,
                        color: C.mutedBrown,
                        marginBottom: 6,
                      }}
                    >
                      {t("healthUi.walkActivityModal.pee")}
                    </Text>
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      {[0, 1, 2, 3].map((count) => (
                        <TouchableOpacity
                          accessibilityRole="button"
                          key={count}
                          onPress={() => setPottyPee(count)}
                          style={{
                            flex: 1,
                            paddingVertical: 10,
                            borderRadius: 10,
                            backgroundColor:
                              pottyPee === count ? COLORS.coral : C.sand,
                            borderWidth: 1.5,
                            borderColor:
                              pottyPee === count ? COLORS.coral : C.peach,
                            alignItems: "center",
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: pottyPee === count ? "700" : "600",
                              color: pottyPee === count ? "#FFF" : C.warmBrown,
                            }}
                          >
                            {count}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                </View>
              </View>

              {/* Route */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 8,
                  }}
                >
                  {t("trackers.walk.routeLabel")}
                </Text>
                <TextInput
                  accessibilityLabel={t("trackers.walk.routeLabel")}
                  value={route}
                  onChangeText={setRoute}
                  placeholder={t("trackers.walk.routePlaceholder")}
                  placeholderTextColor={C.mutedBrown + "80"}
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 12,
                    padding: 14,
                    fontSize: 14,
                    color: C.warmBrown,
                    borderWidth: 1.5,
                    borderColor: C.peach,
                  }}
                />
              </View>

              {/* Notes */}
              <View>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: C.warmBrown,
                    marginBottom: 8,
                  }}
                >
                  {t("trackers.walk.notesLabel")}
                </Text>
                <TextInput
                  accessibilityLabel={t("trackers.walk.notesLabel")}
                  value={walkNotes}
                  onChangeText={setWalkNotes}
                  placeholder={t("trackers.walk.notesPlaceholder")}
                  placeholderTextColor={C.mutedBrown + "80"}
                  multiline
                  numberOfLines={3}
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 12,
                    padding: 14,
                    fontSize: 14,
                    color: C.warmBrown,
                    borderWidth: 1.5,
                    borderColor: C.peach,
                    minHeight: 80,
                    textAlignVertical: "top",
                  }}
                />
              </View>

              {/* Tracking Settings — hidden until Apple Health / Watch ship (featureFlags.js) */}
              {WALK_TRACKING_INTEGRATIONS_ENABLED && (
                <View
                  style={{
                    marginTop: 8,
                    paddingTop: 20,
                    borderTopWidth: 1,
                    borderTopColor: C.peach,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 18,
                      fontWeight: "700",
                      color: C.warmBrown,
                      marginBottom: 16,
                    }}
                  >
                    {t("trackers.walk.trackingSettings")}
                  </Text>
                  <WalkTrackingSettings />
                </View>
              )}

              {/* Submit */}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={handleWalkLogSubmit}
                disabled={logWalkMutation.isPending}
                style={{
                  backgroundColor: logWalkMutation.isPending
                    ? C.mutedBrown
                    : C.coral,
                  borderRadius: 16,
                  paddingVertical: 16,
                  alignItems: "center",
                  marginTop: 8,
                  shadowColor: C.coral,
                  shadowOffset: { width: 0, height: 4 },
                  shadowOpacity: 0.25,
                  shadowRadius: 8,
                  elevation: 4,
                }}
              >
                {logWalkMutation.isPending ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text
                    style={{ fontSize: 16, fontWeight: "800", color: "#FFF" }}
                  >
                    {t("trackers.walk.submit")}
                  </Text>
                )}
              </TouchableOpacity>

              {canWalk ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => setStep("quickChoice")}
                  style={{ alignItems: "center", paddingVertical: 8 }}
                >
                  <Text style={{ fontSize: 14, color: C.mutedBrown }}>
                    {t("trackers.walk.back")}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )}
        </KeyboardAwareScrollView>
      </View>
      <StartWalkModal
        visible={timerVisible}
        onClose={() => setTimerVisible(false)}
        petName={currentPet?.name}
        onWalkComplete={handleTimedWalkFinished}
      />
      <PostWalkFeedbackModal
        visible={!!finishedWalk}
        onClose={() => setFinishedWalk(null)}
        walkData={finishedWalk}
        onComplete={handleTimedWalkSaved}
      />
    </Modal>
  );
}
