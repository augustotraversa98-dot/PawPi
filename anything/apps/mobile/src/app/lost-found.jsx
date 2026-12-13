import React, { useState, useEffect } from "react";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  ActivityIndicator,
  Alert,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePageSheetTopInset } from "@/hooks/useSheetInsets";
import { useRouter } from "expo-router";
import * as Location from "expo-location";
import { requestLocationWithRationale } from "@/utils/permissionAlert";
import { ArrowLeft, MapPin, AlertTriangle, X, Send, CheckCircle2, Bell } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { useCurrentPet } from "@/hooks/usePetProfile";
import WalkMapPicker from "@/components/SocialWalks/WalkMapPicker";
import { isValidCoord } from "@/utils/walkBuddies";
import { PawMark, ErrorState } from "@/components/ui";
import {
  useLostReports,
  useMyLostReports,
  useLostReport,
  useMarkLost,
  useReportSighting,
  useResolveLost,
} from "@/hooks/useLostFound";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { goBackOr } from "@/utils/navigationBack";
import { confirmDiscard } from "@/hooks/useRouteDiscardGuard";
import { rewardLine } from "@/utils/rewardText";
import { speciesEmoji } from "@/constants/species";
import { keyboardFirstBack } from "@/utils/keyboardFirstBack";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  red: "#D7553F",
  peach: COLORS.peach,
  sand: COLORS.sand,
  sage: COLORS.sage,
  sageDark: COLORS.sageDark,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
};

export default function LostFoundScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const { data: currentPet } = useCurrentPet();

  const [tab, setTab] = useState("near"); // 'near' | 'mine'
  const [location, setLocation] = useState(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await requestLocationWithRationale(Location, t);
        if (status !== "granted") return;
        const pos = await Location.getCurrentPositionAsync({});
        if (active && isValidCoord(pos?.coords?.latitude, pos?.coords?.longitude)) {
          setLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        }
      } catch {}
    })();
    return () => { active = false; };
  }, []);

  const { data: nearby, isLoading: nearbyLoading, isError: nearbyError, refetch: refetchNearby } = useLostReports(location);
  const { data: mine, isLoading: mineLoading } = useMyLostReports();
  const markLost = useMarkLost();
  const resolve = useResolveLost();

  const myActive = (mine || []).find(
    (r) => r.pet_id === currentPet?.id && r.status === "active",
  );

  // "Found" ends lost mode for everyone nearby: one stray tap used to do it with no question.
  const confirmResolve = (report) => {
    if (resolve.isPending) return;
    Alert.alert(
      t("lostFound.resolveConfirmTitle", { name: report.pet_name || t("lostFound.yourPet") }),
      t("lostFound.resolveConfirmBody"),
      [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("lostFound.resolveConfirm"), onPress: () => resolve.mutate(report.id) },
      ],
    );
  };

  const [sightingFor, setSightingFor] = useState(null); // a report
  const [markVisible, setMarkVisible] = useState(false);

  return (
    <View style={{ flex: 1, backgroundColor: C.cream, paddingTop: insets.top }}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} testID="lost-back" onPress={() => goBackOr(router, "/(tabs)/more")} style={{ marginRight: 12 }}>
          <ArrowLeft size={22} color={C.warmBrown} />
        </TouchableOpacity>
        <Text style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown }}>{t("lostFound.title")}</Text>
      </View>

      {/* Tabs */}
      <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 20, paddingTop: 14 }}>
        {[
          { key: "near", label: t("lostFound.tabNear") },
          { key: "mine", label: t("lostFound.tabMine") },
        ].map(({ key, label }) => (
          <TouchableOpacity
            key={key}
            testID={`tab-${key}`}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === key }}
            onPress={() => setTab(key)}
            style={{
              paddingVertical: 9, paddingHorizontal: 16, borderRadius: 20,
              backgroundColor: tab === key ? C.red : C.sand,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: "700", color: tab === key ? "#FFF" : C.warmBrown }}>
              {label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40 }}>
        {tab === "near" ? (
          <>
            {nearbyLoading && <ActivityIndicator color={C.red} />}
            {/* A failed fetch must not read as "no lost pets nearby" (safety-relevant). */}
            {!nearbyLoading && nearbyError && !nearby && (
              <ErrorState testID="lost-error" onRetry={() => refetchNearby?.()} />
            )}
            {!nearbyLoading && nearby && nearby.length === 0 && (
              <View style={{ alignItems: "center", padding: 40 }}>
                <PawMark size={34} color={C.warmBrown} />
                <Text style={{ fontSize: 15, fontWeight: "700", color: C.warmBrown, marginTop: 10 }}>
                  {t("lostFound.noneNearby")}
                </Text>
                <Text style={{ fontSize: 13, color: C.mutedBrown, marginTop: 4 }}>
                  {t("lostFound.noneNearbyHint")}
                </Text>
              </View>
            )}
            {nearby?.map((r) => (
              <View key={r.id} testID={`alert-${r.id}`} style={styles.alertCard}>
                <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 8 }}>
                  <View style={styles.lostBadge}>
                    <AlertTriangle size={13} color="#FFF" />
                    <Text style={{ fontSize: 11, fontWeight: "800", color: "#FFF" }}>{t("lostFound.badgeLost")}</Text>
                  </View>
                  <Text style={{ fontSize: 16, fontWeight: "800", color: C.warmBrown, marginLeft: 10 }}>
                    {r.pet_name}
                  </Text>
                </View>
                {r.pet_breed ? (
                  <Text style={{ fontSize: 13, color: C.mutedBrown, marginBottom: 4 }}>{r.pet_breed}</Text>
                ) : null}
                {r.last_seen_area ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 }}>
                    <MapPin size={13} color={C.red} />
                    <Text style={{ fontSize: 13, color: C.warmBrown }}>{t("lostFound.lastSeen", { area: r.last_seen_area })}</Text>
                  </View>
                ) : null}
                {r.notes ? (
                  <Text style={{ fontSize: 13, color: C.mutedBrown, marginBottom: 10 }}>{r.notes}</Text>
                ) : null}
                {rewardLine(r.reward, t) ? (
                  <Text style={{ fontSize: 13, fontWeight: "700", color: C.sageDark, marginBottom: 10 }}>
                    {rewardLine(r.reward, t)}
                  </Text>
                ) : null}
                <TouchableOpacity
                  testID={`report-sighting-${r.id}`}
                  accessibilityRole="button"
                  onPress={() => setSightingFor(r)}
                  style={styles.sightingBtn}
                >
                  <Text style={{ fontSize: 14, fontWeight: "700", color: "#FFF" }}>{t("lostFound.seenThis")}</Text>
                </TouchableOpacity>
              </View>
            ))}
          </>
        ) : (
          <>
            {/* While my reports load, show a spinner: "is safe" + "Mark as lost" used to flash before an active report (R2-G-22). */}
            {mineLoading && !mine ? (
              <ActivityIndicator testID="my-reports-loading" color={C.red} style={{ marginTop: 32 }} />
            ) : myActive ? (
              <MyActiveReport report={myActive} onResolve={() => confirmResolve(myActive)} resolving={resolve.isPending} />
            ) : (
              <View style={{ alignItems: "center", padding: 20 }}>
                {speciesEmoji(currentPet?.species) ? <Text style={{ fontSize: 40 }}>{speciesEmoji(currentPet?.species)}</Text> : null}
                <Text style={{ fontSize: 16, fontWeight: "800", color: C.warmBrown, marginTop: 12 }}>
                  {t("lostFound.petIsSafe", { name: currentPet?.name || t("lostFound.yourPet") })}
                </Text>
                <Text style={{ fontSize: 13, color: C.mutedBrown, marginTop: 4, textAlign: "center" }}>
                  {t("lostFound.ifMissingHint")}
                </Text>
                <TouchableOpacity
                  testID="mark-lost-open"
                  accessibilityRole="button"
                  onPress={() => setMarkVisible(true)}
                  disabled={!currentPet?.id}
                  style={[styles.markLostBtn, !currentPet?.id && { opacity: 0.5 }]}
                >
                  <AlertTriangle size={18} color="#FFF" />
                  <Text style={{ fontSize: 16, fontWeight: "800", color: "#FFF" }}>{t("lostFound.markAsLost")}</Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        )}
      </ScrollView>

      {/* Report sighting modal */}
      <SightingModal report={sightingFor} onClose={() => setSightingFor(null)} insets={insets} />

      {/* Mark lost modal */}
      <MarkLostModal
        visible={markVisible}
        pet={currentPet}
        onClose={() => setMarkVisible(false)}
        markLost={markLost}
        insets={insets}
        startCoord={location}
      />
    </View>
  );
}

function MyActiveReport({ report, onResolve, resolving }) {
  const { t } = useTranslation();
  const { data } = useLostReport(report.id);
  const sightings = data?.sightings || [];
  return (
    <View>
      <View style={[styles.alertCard, { borderColor: C.red }]}>
        <View style={styles.lostBadge}>
          <AlertTriangle size={13} color="#FFF" />
          <Text style={{ fontSize: 11, fontWeight: "800", color: "#FFF" }}>{t("lostFound.lostModeOn")}</Text>
        </View>
        <Text style={{ fontSize: 17, fontWeight: "800", color: C.warmBrown, marginTop: 8 }}>
          {report.pet_name}
        </Text>
        {report.last_seen_area ? (
          <Text style={{ fontSize: 13, color: C.mutedBrown, marginTop: 4 }}>
            {t("lostFound.lastSeen", { area: report.last_seen_area })}
          </Text>
        ) : null}
        <TouchableOpacity testID="resolve-lost" accessibilityRole="button" onPress={onResolve} disabled={resolving} style={styles.resolveBtn}>
          {resolving ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <>
              <CheckCircle2 size={18} color="#FFF" />
              <Text style={{ fontSize: 15, fontWeight: "800", color: "#FFF" }}>{t("lostFound.foundResolve")}</Text>
            </>
          )}
        </TouchableOpacity>
      </View>

      <Text style={styles.sectionLabel}>{t("lostFound.sightingsHeader", { count: sightings.length })}</Text>
      {sightings.length === 0 && (
        <Text style={{ fontSize: 13, color: C.mutedBrown }}>{t("lostFound.noSightings")}</Text>
      )}
      {sightings.map((s) => (
        <View key={s.id} testID={`sighting-${s.id}`} style={styles.sightingRow}>
          <Bell size={16} color={C.coral} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14, color: C.warmBrown }}>{s.note || t("lostFound.spotted")}</Text>
            <Text style={{ fontSize: 12, color: C.mutedBrown }}>
              {t("lostFound.byUser", { user: s.reporter_username || t("lostFound.someone") })}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function SightingModal({ report, onClose, insets }) {
  const { t } = useTranslation();
  // iOS pageSheets already start below the status bar; only Android (full-screen, edge-to-edge) needs it.
  const sheetTop = usePageSheetTopInset();
  const reportSighting = useReportSighting(report?.id);
  const [note, setNote] = useState("");
  // A note typed for one dog must not show up when the sheet opens for another one.
  useEffect(() => {
    setNote("");
  }, [report?.id]);
  const submit = () => {
    if (!note.trim() || reportSighting.isPending) return;
    reportSighting.mutate({ note: note.trim() }, { onSuccess: () => { setNote(""); onClose(); } });
  };
  // Back / the X with a typed note asks before throwing it away.
  const requestClose = () => {
    if (reportSighting.isPending) return;
    if (!note.trim()) return onClose();
    confirmDiscard(t, () => {
      setNote("");
      onClose();
    });
  };
  return (
    <Modal visible={!!report} animationType="slide" presentationStyle="pageSheet" onRequestClose={keyboardFirstBack(requestClose)}>
      <View style={{ flex: 1, backgroundColor: C.cream, paddingTop: sheetTop }}>
        <View style={styles.header}>
          <Text style={{ flex: 1, fontSize: 18, fontWeight: "800", color: C.warmBrown }}>
            {t("lostFound.reportSightingTitle")}
          </Text>
          <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} testID="sighting-close" onPress={requestClose}>
            <X size={20} color={C.warmBrown} />
          </TouchableOpacity>
        </View>
        <KeyboardAwareScrollView inPageSheet contentContainerStyle={{ padding: 20, paddingBottom: 20 + insets.bottom }}>
          <Text style={{ fontSize: 14, color: C.mutedBrown, marginBottom: 14 }}>
            {t("lostFound.sightingHint", { name: report?.pet_name || "" })}
          </Text>
          <TextInput
            accessibilityLabel={t("lostFound.notePlaceholder")}
            testID="sighting-note"
            value={note}
            onChangeText={setNote}
            placeholder={t("lostFound.notePlaceholder")}
            placeholderTextColor={C.mutedBrown + "90"}
            multiline
            style={styles.input}
          />
          <TouchableOpacity
            testID="sighting-submit"
            accessibilityRole="button"
            onPress={submit}
            disabled={!note.trim() || reportSighting.isPending}
            style={[styles.submitBtn, (!note.trim() || reportSighting.isPending) && { opacity: 0.6 }]}
          >
            {reportSighting.isPending ? (
              <ActivityIndicator size="small" color="#FFF" />
            ) : (
              <>
                <Send size={18} color="#FFF" />
                <Text style={{ fontSize: 16, fontWeight: "800", color: "#FFF" }}>{t("lostFound.sendSighting")}</Text>
              </>
            )}
          </TouchableOpacity>
        </KeyboardAwareScrollView>
      </View>
    </Modal>
  );
}

function MarkLostModal({ visible, pet, onClose, markLost, insets, startCoord }) {
  const { t } = useTranslation();
  const [coord, setCoord] = useState(null);
  // Start the pin where the owner is (the screen already has their location): a panicking owner
  // should not have to find themselves on a map first. They can still move it.
  useEffect(() => {
    if (visible && !coord && startCoord) setCoord(startCoord);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, startCoord]);
  const [area, setArea] = useState("");
  const [notes, setNotes] = useState("");
  const [reward, setReward] = useState("");

  const reset = () => { setArea(""); setNotes(""); setReward(""); setCoord(null); };
  const requestClose = () => {
    if (markLost.isPending) return;
    const movedPin = coord && coord !== startCoord;
    if (!(movedPin || area.trim() || notes.trim() || reward.trim())) {
      setCoord(null);
      return onClose();
    }
    confirmDiscard(t, () => {
      reset();
      onClose();
    });
  };

  const submit = () => {
    if (!pet?.id || markLost.isPending) return;
    markLost.mutate(
      {
        petId: pet.id,
        lat: coord?.lat ?? null,
        lng: coord?.lng ?? null,
        lastSeenArea: area.trim() || null,
        notes: notes.trim() || null,
        reward: reward.trim() || null,
      },
      { onSuccess: () => { reset(); onClose(); } },
    );
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={keyboardFirstBack(requestClose)}>
      <View style={{ flex: 1, backgroundColor: C.cream, paddingTop: insets.top }}>
        <View style={styles.header}>
          <Text style={{ flex: 1, fontSize: 18, fontWeight: "800", color: C.warmBrown }}>
            {t("lostFound.markTitle", { name: pet?.name || t("lostFound.pet") })}
          </Text>
          <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} testID="mark-close" onPress={requestClose}>
            <X size={20} color={C.warmBrown} />
          </TouchableOpacity>
        </View>
        <KeyboardAwareScrollView contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40 }} keyboardShouldPersistTaps="handled">
          <Text style={styles.label}>{t("lostFound.lastSeenLocation")}</Text>
          <WalkMapPicker coord={coord} onPick={setCoord} testID="lost-map-picker" />
          <TextInput
            accessibilityLabel={t("lostFound.lastSeenLocation")}
            testID="lost-area"
            value={area}
            onChangeText={setArea}
            placeholder={t("lostFound.areaPlaceholder")}
            placeholderTextColor={C.mutedBrown + "90"}
            style={[styles.input, { marginTop: 10 }]}
          />
          <Text style={[styles.label, { marginTop: 16 }]}>{t("lostFound.notesLabel")}</Text>
          <TextInput
            accessibilityLabel={t("lostFound.notesLabel")}
            testID="lost-notes"
            value={notes}
            onChangeText={setNotes}
            placeholder={t("lostFound.notesPlaceholder")}
            placeholderTextColor={C.mutedBrown + "90"}
            multiline
            style={[styles.input, { minHeight: 70, textAlignVertical: "top" }]}
          />
          <Text style={[styles.label, { marginTop: 16 }]}>{t("lostFound.rewardLabel")}</Text>
          <TextInput
            accessibilityLabel={t("lostFound.rewardLabel")}
            testID="lost-reward"
            value={reward}
            onChangeText={setReward}
            placeholder={t("lostFound.rewardPlaceholder")}
            placeholderTextColor={C.mutedBrown + "90"}
            style={styles.input}
          />
          <TouchableOpacity
            testID="mark-lost-submit"
            accessibilityRole="button"
            onPress={submit}
            disabled={markLost.isPending}
            style={[styles.markLostBtn, { marginTop: 24 }, markLost.isPending && { opacity: 0.6 }]}
          >
            {markLost.isPending ? (
              <ActivityIndicator size="small" color="#FFF" />
            ) : (
              <>
                <AlertTriangle size={18} color="#FFF" />
                <Text style={{ fontSize: 16, fontWeight: "800", color: "#FFF" }}>{t("lostFound.activateLostMode")}</Text>
              </>
            )}
          </TouchableOpacity>
        </KeyboardAwareScrollView>
      </View>
    </Modal>
  );
}

const styles = {
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.peach,
  },
  alertCard: {
    backgroundColor: C.card,
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1.5,
    borderColor: C.peach,
  },
  lostBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
    backgroundColor: C.red,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  sightingBtn: {
    backgroundColor: C.coral,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: "center",
  },
  markLostBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: C.red,
    borderRadius: 16,
    paddingVertical: 16,
    marginTop: 20,
    paddingHorizontal: 20,
  },
  resolveBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: C.sageDark,
    borderRadius: 14,
    paddingVertical: 13,
    marginTop: 14,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "800",
    color: C.mutedBrown,
    letterSpacing: 0.8,
    marginTop: 24,
    marginBottom: 12,
  },
  sightingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: C.card,
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: C.peach,
  },
  label: { fontSize: 14, fontWeight: "700", color: C.warmBrown, marginBottom: 8 },
  input: {
    backgroundColor: C.card,
    borderRadius: 12,
    padding: 14,
    fontSize: 15,
    color: C.warmBrown,
    borderWidth: 1,
    borderColor: C.peach,
  },
  submitBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: C.coral,
    borderRadius: 16,
    paddingVertical: 16,
    marginTop: 20,
  },
};

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
