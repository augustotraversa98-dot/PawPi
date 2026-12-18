import React, { useState } from "react";
import { View, Text, ScrollView, TouchableOpacity, Alert } from "react-native";
import {
  Activity,
  Droplet,
  UtensilsCrossed,
  Pill,
  Weight,
  ArrowRight,
  Camera,
  Salad,
  ClipboardCheck,
  History,
  X,
  HeartPulse,
} from "lucide-react-native";
import PhotoCheckModal from "./PhotoCheck/PhotoCheckModal";
import PhotoCheckCaptureModal from "./PhotoCheck/PhotoCheckCaptureModal";
import FoodWaterTrackerModal from "./FoodWater/FoodWaterTrackerModal";
import PooTrackerModal from "./Poo/PooTrackerModal";
import PeeTrackerModal from "./Pee/PeeTrackerModal";
import VomitTrackerModal from "./Vomit/VomitTrackerModal";
import WalkActivityModal from "./WalkActivity/WalkActivityModal";
import GeneralCheckModal from "./GeneralCheck/GeneralCheckModal";
import MedicationModal from "./Medication/MedicationModal";
import WeightModal from "./Weight/WeightModal";
import LogCycleModal from "./ReproductiveCycle/LogCycleModal";
import LogHistoryModal from "./LogHistory/LogHistoryModal";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { useCycleEligibility } from "@/hooks/useReproductiveCycle";
import { speciesT } from "@/utils/speciesCopy";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  ELEVATION,
} from "@/constants/theme";
import { Card, PressableScale } from "@/components/ui";
import { SheetModal } from "@/components/SheetModal";

// Track is two sections mapped to how owners think:
//   • Everyday — quick daily logs (these fill the Care Ring)
//   • Health records — care / medical history for the vet
// Labels + descriptions come from i18n (`health.trackScreen.<id>Label/Desc`) so the
// whole screen is bilingual. Each tile carries an `id` (the i18n slug) and either an
// `action` (a real logging surface) OR `comingSoon: true` (display-only). See the
// structural invariant below — a coming-soon tile can NEVER carry an `action`.
//
// Exported for the test that asserts the structural invariant.
export const TRACKERS = [
  // ── Everyday ─────────────────────────────────────────────────────────────
  {
    id: "foodWater",
    section: "everyday",
    icon: UtensilsCrossed,
    color: COLORS.sage,
    action: "foodWater",
  },
  {
    id: "bathroom",
    section: "everyday",
    icon: Droplet,
    color: COLORS.coral,
    action: "bathroom",
  },
  {
    id: "walk",
    section: "everyday",
    icon: Activity,
    color: COLORS.coral,
    action: "walkActivity",
  },
  {
    id: "weight",
    section: "everyday",
    icon: Weight,
    color: COLORS.warmBrown,
    action: "weight",
  },
  {
    id: "quickCheck",
    section: "everyday",
    icon: ClipboardCheck,
    color: COLORS.coral,
    action: "generalCheck",
  },
  // ── Health records ───────────────────────────────────────────────────────
  // Medications & Care covers meds, vaccines, and preventives (its modal has all
  // three tabs) — there is no separate Vaccines tile. Vet visits are vet-authored
  // medical history surfaced read-only in the Vet Record, not an owner quick-log,
  // so there is no Vet Visits tile here either.
  {
    id: "medications",
    section: "records",
    icon: Pill,
    color: "#FFB74D",
    action: "medications",
  },
  // Only shown for an eligible pet (useCycleEligibility: female, dog or cat, not already
  // spayed) — filtered out of the rendered list below, never removed from TRACKERS itself.
  {
    id: "reproductiveCycle",
    section: "records",
    icon: HeartPulse,
    color: COLORS.terracotta,
    action: "reproductiveCycle",
    eligibleOnly: true,
  },
  {
    id: "photoCheck",
    section: "records",
    icon: Camera,
    color: "#64B5F6",
    action: "photoCheck",
  },
  // No coming-soon tiles remain — every tile opens a real logging surface. The
  // structural invariant below still holds vacuously (and guards future additions).
];

const SECTIONS = [
  { key: "everyday", headerKey: "sectionEveryday" },
  { key: "records", headerKey: "sectionRecords", hintKey: "sectionRecordsHint" },
];

// Structural invariant (Care Ring / Track integrity): a coming-soon tile must be
// display-only — it can NEVER carry an `action`, so it can never open a logging
// modal, POST a health log, or invalidate ["care-ring"]. Only real logs fill the
// ring. If this ever fails, a comingSoon tile has been wired to a write path.
export const comingSoonTrackersHaveNoAction = TRACKERS.every(
  (t) => !t.comingSoon || t.action == null,
);
if (__DEV__ && !comingSoonTrackersHaveNoAction) {
  console.error(
    "[HealthTrack] A coming-soon tracker carries an `action` — it could write a log/fill the Care Ring. Remove the action.",
  );
}

export default function HealthTrack() {
  const { t } = useTranslation();
  // The chooser is a transparent Modal, edge-to-edge on Android: keep its last row above the nav bar (H-08).
  const insets = useSafeAreaInsets();
  const { data: currentPet } = useCurrentPet();
  const petName = currentPet?.name || t("common.yourPet");
  const cycleEligible = useCycleEligibility();

  const [photoCheckModalVisible, setPhotoCheckModalVisible] = useState(false);
  // The Registrar (records) Photo Check is a two-step: PhotoCheckModal is the
  // body-area PICKER, then we hand off to PhotoCheckCaptureModal — the SAME
  // working flow the Hoy tab uses (capture → private upload {visibility:"private",
  // petId} → POST /api/health/photo-checks). This replaces the old stub handler
  // that yielded a device-local file:// URI and persisted nothing.
  const [photoCheckCaptureVisible, setPhotoCheckCaptureVisible] = useState(false);
  const [photoCheckBodyArea, setPhotoCheckBodyArea] = useState(null);
  const [foodWaterModalVisible, setFoodWaterModalVisible] = useState(false);
  const [foodWaterModalType, setFoodWaterModalType] = useState("food");
  const [bathroomChooserVisible, setBathroomChooserVisible] = useState(false);
  const [pooModalVisible, setPooModalVisible] = useState(false);
  const [peeModalVisible, setPeeModalVisible] = useState(false);
  const [vomitModalVisible, setVomitModalVisible] = useState(false);
  const [walkActivityModalVisible, setWalkActivityModalVisible] =
    useState(false);
  const [generalCheckModalVisible, setGeneralCheckModalVisible] =
    useState(false);
  const [medicationModalVisible, setMedicationModalVisible] = useState(false);
  const [medicationTab, setMedicationTab] = useState("medications");
  const [weightModalVisible, setWeightModalVisible] = useState(false);
  const [logCycleModalVisible, setLogCycleModalVisible] = useState(false);
  // Historial: every log of the last 30 days, to find one again, add or fix its note, or delete a mistake.
  const [historyVisible, setHistoryVisible] = useState(false);

  // The walk tile reads "Play & activity" for a cat, "Activity" for other species without walks (0178).
  const labelFor = (id) => speciesT(t, currentPet?.species, `health.trackScreen.${id}Label`);
  const descFor = (id) => speciesT(t, currentPet?.species, `health.trackScreen.${id}Desc`);

  // Registrar Photo Check now PERSISTS: the picker (PhotoCheckModal) hands the chosen
  // body area to PhotoCheckCaptureModal, which uploads the photo privately (per pet)
  // and POSTs to /api/health/photo-checks so it lands in Photo History via the
  // auth-gated streamer. No more silent data-loss dead-end.
  const handlePhotoCheckAreaSelected = (bodyAreaId) => {
    setPhotoCheckModalVisible(false);
    setPhotoCheckBodyArea(bodyAreaId || "other");
    setPhotoCheckCaptureVisible(true);
  };

  const handleTrackerPress = (tracker) => {
    // STRUCTURAL guard first: a coming-soon tile shows honest feedback and writes
    // NOTHING — no modal, no log, no ["care-ring"] invalidation. Return before any
    // action dispatch so an unbuilt tracker can never fill a Care Ring segment.
    if (tracker.comingSoon) {
      const label = labelFor(tracker.id);
      Alert.alert(
        t("health.trackerSoonTitle", { label }),
        t("health.trackerSoonBody", { label, pet: petName }),
      );
      return;
    }
    switch (tracker.action) {
      case "photoCheck":
        setPhotoCheckModalVisible(true);
        break;
      case "generalCheck":
        setGeneralCheckModalVisible(true);
        break;
      case "medications":
        setMedicationTab("medications");
        setMedicationModalVisible(true);
        break;
      case "foodWater":
        setFoodWaterModalType("food");
        setFoodWaterModalVisible(true);
        break;
      case "bathroom":
        setBathroomChooserVisible(true);
        break;
      case "walkActivity":
        setWalkActivityModalVisible(true);
        break;
      case "weight":
        setWeightModalVisible(true);
        break;
      case "reproductiveCycle":
        setLogCycleModalVisible(true);
        break;
      default:
        break;
    }
  };

  const openBathroom = (which) => {
    setBathroomChooserVisible(false);
    if (which === "pee") setPeeModalVisible(true);
    else if (which === "poo") setPooModalVisible(true);
    else if (which === "vomit") setVomitModalVisible(true);
  };

  const renderTile = (tracker) => {
    const Icon = tracker.icon;
    return (
      <PressableScale
        key={tracker.id}
        onPress={() => handleTrackerPress(tracker)}
        accessibilityRole="button"
        style={{
          backgroundColor: MATERIALS.surface,
          borderRadius: RADIUS.card,
          padding: SPACING.lg,
          borderWidth: 1,
          borderColor: MATERIALS.hairline,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACING.md,
          ...ELEVATION.sm,
        }}
      >
        <View
          style={{
            width: 50,
            height: 50,
            borderRadius: 25,
            backgroundColor: tracker.color + "20",
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Icon size={24} color={tracker.color} />
        </View>
        <View style={{ flex: 1 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: SPACING.xs,
              marginBottom: 3,
            }}
          >
            <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
              {labelFor(tracker.id)}
            </Text>
            {tracker.comingSoon && (
              <View
                style={{
                  backgroundColor: MATERIALS.surfaceSunken,
                  borderRadius: RADIUS.chip,
                  paddingHorizontal: SPACING.sm,
                  paddingVertical: 2,
                  borderWidth: 1,
                  borderColor: MATERIALS.hairline,
                }}
              >
                <Text style={[TYPE.caption, { color: COLORS.mutedBrown, fontWeight: "700" }]}>
                  {t("health.trackerSoon")}
                </Text>
              </View>
            )}
          </View>
          <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, lineHeight: 17 }]}>
            {descFor(tracker.id)}
          </Text>
        </View>
        <ArrowRight size={20} color={COLORS.mutedBrown} />
      </PressableScale>
    );
  };

  return (
    <ScrollView style={{ flex: 1 }}>
      <View style={{ padding: SPACING.lg }}>
        {/* Section Title */}
        <View style={{ marginBottom: SPACING.xl }}>
          <Text style={[TYPE.title2, { color: COLORS.warmBrown, marginBottom: SPACING.xs }]}>
            {t("health.trackScreen.title")}
          </Text>
          <Text style={[TYPE.callout, { color: COLORS.mutedBrown }]}>
            {t("health.trackScreen.subtitle", { pet: petName })}
          </Text>
        </View>

        {/* Historial: what was already logged, to find it, add a note or fix it (Tats, Dec 2026) */}
        <PressableScale
          testID="track-history-open"
          onPress={() => setHistoryVisible(true)}
          accessibilityRole="button"
          accessibilityLabel={t("health.logHistory.openButton")}
          accessibilityHint={t("health.logHistory.openHint")}
          style={{
            backgroundColor: MATERIALS.surface,
            borderRadius: RADIUS.card,
            padding: SPACING.lg,
            marginBottom: SPACING.xl,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACING.md,
            borderWidth: 1,
            borderColor: MATERIALS.hairline,
          }}
        >
          <History size={22} color={COLORS.terracotta} />
          <View style={{ flex: 1 }}>
            <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>{t("health.logHistory.openButton")}</Text>
            <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, lineHeight: 17 }]}>
              {t("health.logHistory.openHint")}
            </Text>
          </View>
          <ArrowRight size={20} color={COLORS.mutedBrown} />
        </PressableScale>

        {/* Two sections: Everyday · Health records */}
        {SECTIONS.map((section) => (
          <View key={section.key} style={{ marginBottom: SPACING.xl }}>
            <Text
              style={[
                TYPE.overline,
                {
                  color: COLORS.coral,
                  textTransform: "uppercase",
                  // Without a hint line the header itself keeps the gap above the tiles.
                  marginBottom: section.hintKey ? 2 : SPACING.md,
                },
              ]}
            >
              {t(`health.trackScreen.${section.headerKey}`)}
            </Text>
            {section.hintKey ? (
              <Text
                style={[TYPE.footnote, { color: COLORS.mutedBrown, marginBottom: SPACING.md }]}
              >
                {t(`health.trackScreen.${section.hintKey}`, { pet: petName })}
              </Text>
            ) : null}
            <View style={{ gap: SPACING.md }}>
              {TRACKERS.filter(
                (tr) => tr.section === section.key && (!tr.eligibleOnly || cycleEligible),
              ).map(renderTile)}
            </View>
          </View>
        ))}

        {/* Info Box */}
        <Card
          level="none"
          radius={RADIUS.card}
          color={MATERIALS.surfaceSunken}
          borderColor={MATERIALS.hairline}
          style={{ marginTop: SPACING.xs, padding: SPACING.lg }}
        >
          <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, lineHeight: 19, textAlign: "center", fontWeight: "500" }]}>
            {t("health.trackScreen.infoBox")}
          </Text>
        </Card>
      </View>

      <LogHistoryModal
        visible={historyVisible}
        petId={currentPet?.id ?? null}
        petName={currentPet?.name ?? ""}
        onClose={() => setHistoryVisible(false)}
      />

      {/* Bathroom & Digestion chooser — folds pee / poo / vomit behind one entry.
          The three existing modals already persist to their own APIs. */}
      <SheetModal
        visible={bathroomChooserVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setBathroomChooserVisible(false)}
      >
        <View style={{ flex: 1, backgroundColor: "transparent" /* dim drawn by SheetModal */, justifyContent: "flex-end" }}>
          {/* Tap outside the sheet closes it. */}
          <TouchableOpacity
            style={{ flex: 1 }}
            activeOpacity={1}
            onPress={() => setBathroomChooserVisible(false)}
            accessibilityRole="button"
            accessibilityLabel={t("common.close")}
            testID="bathroom-chooser-backdrop"
          />
          <View
            style={{
              backgroundColor: MATERIALS.surface,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: SPACING.lg,
              paddingBottom: SPACING.xxl + insets.bottom,
            }}
            testID="bathroom-chooser-sheet"
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: SPACING.xs,
              }}
            >
              <Text style={[TYPE.title2, { flexShrink: 1, color: COLORS.warmBrown }]}>
                {t("health.trackScreen.chooserTitle")}
              </Text>
              <TouchableOpacity
                onPress={() => setBathroomChooserVisible(false)}
                accessibilityLabel={t("common.close")}
                accessibilityRole="button"
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              >
                <X size={22} color={COLORS.mutedBrown} />
              </TouchableOpacity>
            </View>
            <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginBottom: SPACING.lg }]}>
              {t("health.trackScreen.chooserSubtitle", { pet: petName })}
            </Text>

            <View style={{ gap: SPACING.md }}>
              {[
                { key: "pee", icon: Droplet, color: COLORS.coral },
                { key: "poo", icon: Activity, color: COLORS.warmBrown },
                { key: "vomit", icon: Salad, color: "#FFB74D" },
              ].map((opt) => {
                const OptIcon = opt.icon;
                const cap = opt.key.charAt(0).toUpperCase() + opt.key.slice(1);
                return (
                  <PressableScale
                    key={opt.key}
                    onPress={() => openBathroom(opt.key)}
                    accessibilityRole="button"
                    style={{
                      backgroundColor: MATERIALS.surfaceSunken,
                      borderRadius: RADIUS.card,
                      padding: SPACING.lg,
                      borderWidth: 1,
                      borderColor: MATERIALS.hairline,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACING.md,
                    }}
                  >
                    <View
                      style={{
                        width: 46,
                        height: 46,
                        borderRadius: 23,
                        backgroundColor: opt.color + "20",
                        justifyContent: "center",
                        alignItems: "center",
                      }}
                    >
                      <OptIcon size={22} color={opt.color} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
                        {t(`health.trackScreen.chooser${cap}`)}
                      </Text>
                      <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>
                        {t(`health.trackScreen.chooser${cap}Desc`)}
                      </Text>
                    </View>
                    <ArrowRight size={18} color={COLORS.mutedBrown} />
                  </PressableScale>
                );
              })}
            </View>
          </View>
        </View>
      </SheetModal>

      {/* Photo Check — body-area picker. Selecting an area hands off to the
          capture modal below (the real, persisting upload+POST path). */}
      <PhotoCheckModal
        visible={photoCheckModalVisible}
        onClose={() => setPhotoCheckModalVisible(false)}
        onSelectArea={handlePhotoCheckAreaSelected}
      />

      {/* Photo Check — capture + private upload + POST /api/health/photo-checks
          (same working flow as the Hoy tab). Scoped to the current pet. */}
      <PhotoCheckCaptureModal
        visible={photoCheckCaptureVisible}
        onClose={() => {
          setPhotoCheckCaptureVisible(false);
          setPhotoCheckBodyArea(null);
        }}
        bodyArea={photoCheckBodyArea || "other"}
      />

      {/* Food & Water Tracker Modal */}
      <FoodWaterTrackerModal
        visible={foodWaterModalVisible}
        onClose={() => setFoodWaterModalVisible(false)}
        initialType={foodWaterModalType}
      />

      {/* Poo Tracker Modal */}
      <PooTrackerModal
        visible={pooModalVisible}
        onClose={() => setPooModalVisible(false)}
      />

      {/* Pee Tracker Modal */}
      <PeeTrackerModal
        visible={peeModalVisible}
        onClose={() => setPeeModalVisible(false)}
      />

      {/* Vomit Tracker Modal */}
      <VomitTrackerModal
        visible={vomitModalVisible}
        onClose={() => setVomitModalVisible(false)}
      />

      {/* Walk Activity Modal */}
      <WalkActivityModal
        visible={walkActivityModalVisible}
        onClose={() => setWalkActivityModalVisible(false)}
      />

      {/* General Check Modal (Quick Check) */}
      <GeneralCheckModal
        visible={generalCheckModalVisible}
        onClose={() => setGeneralCheckModalVisible(false)}
      />

      {/* Medication Modal — Medications & Care opens this; its meds / vaccines /
          preventives tabs cover the whole care surface. */}
      <MedicationModal
        visible={medicationModalVisible}
        onClose={() => setMedicationModalVisible(false)}
        initialTab={medicationTab}
        petId={currentPet?.id}
      />

      {/* Weight Modal */}
      <WeightModal
        visible={weightModalVisible}
        onClose={() => setWeightModalVisible(false)}
      />

      {/* Log Cycle Modal */}
      <LogCycleModal
        visible={logCycleModalVisible}
        onClose={() => setLogCycleModalVisible(false)}
      />
    </ScrollView>
  );
}
