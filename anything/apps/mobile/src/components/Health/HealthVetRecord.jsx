import { normalizeWeightUnit } from "@/utils/weightUnitAlias";
import { decimalToInput } from "@/utils/decimal";
import React, { useState, useCallback } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
  Linking,
  Pressable,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import useBottomClearance from "@/hooks/useBottomClearance";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { usePetVaccinations } from "@/hooks/usePetVaccinations";
import { useClinicRecordSync } from "@/hooks/useClinicInvite";
import { formatPetAge, getDisplayAgeParts } from "@/utils/petAge";
import { resolvePrivateMediaUrl } from "@/utils/privateMedia";
import { formatDisplayDate, formatDisplayTime, toValidDate } from "@/utils/canonicalDateTime";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import {
  FileText,
  Calendar,
  Stethoscope,
  Syringe,
  Pill,
  Plus,
  Share2,
  Camera,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Heart,
  Scissors,
  FlaskConical,
  Edit,
  User,
  X,
  ClipboardList,
  Trash2,
  Pencil,
  History,
  HeartPulse,
} from "lucide-react-native";
import { AddDocumentModal } from "./VetRecord/AddDocumentModal";
import { RecordInboxCard } from "./VetRecord/RecordInboxCard";
import CycleHistorySection from "./ReproductiveCycle/CycleHistorySection";
import EditCycleSheet from "./ReproductiveCycle/EditCycleSheet";
import AddCycleNoteSheet from "./ReproductiveCycle/AddCycleNoteSheet";
import { useCycleEligibility, useReproductiveCycles, useDeleteCycle } from "@/hooks/useReproductiveCycle";
import { ForwardingAddressCard } from "./VetRecord/ForwardingAddressCard";
import { AddVetNoteModal } from "./VetRecord/AddVetNoteModal";
import { AddVetRecordModal } from "./VetRecord/AddVetRecordModal";
import { RecordChangesModal } from "./VetRecord/RecordChangesModal";
import { usePetMedications } from "@/hooks/usePetMedications";
import MedicationModal from "./Medication/MedicationModal";
import RoutineMedsSection from "./Medication/RoutineMedsSection";
import { useRoutineMeds } from "@/hooks/useRoutineMeds";
import VetAppointmentDetailModal from "./VetAppointmentDetailModal";
import VetAppointmentRoutineModal from "./Reminders/VetAppointmentRoutineModal";
import PhotoHistory from "./PhotoCheck/PhotoHistory";
import VetSummaryDashboard from "./VetSummary/VetSummaryDashboard";
import { PrescriptionsSection } from "./VetRecord/PrescriptionsSection";
import { VisitSummariesSection } from "./VetRecord/VisitSummariesSection";
import ShareWithVetSheet from "./VetShare/ShareWithVetSheet";
import EditMedicalProfileModal from "./VetRecord/EditMedicalProfileModal";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  ELEVATION,
} from "@/constants/theme";
import { Card, ErrorState, PressableScale } from "@/components/ui";
import { breedLabel } from "@/data/dogBreeds";
import { spayNeuterLabel } from "@/utils/healthText";
import { allergySeverityLabel, conditionStatusLabel } from "@/utils/vetRecordLabels";
import {
  memberDisplayName,
  vetAddedLine,
  vetNoteAuthor,
  vetNoteSummaryAuthor,
} from "@/utils/sharingLabels";
import { usePetPermissions } from "@/hooks/usePetPermissions";
import { petT } from "@/utils/speciesCopy";
import { SheetModal } from "@/components/SheetModal";

// Ordered sub-tabs of the "Medical history" group. Each key drives its own
// list/query/modal below; the parent chip sub-nav renders in this order and the
// screen defaults to the first non-empty tab (or "vaccines").
const HISTORY_TABS = [
  { key: "vaccines", labelKey: "tabVaccines", icon: Syringe },
  { key: "visits", labelKey: "tabVisits", icon: Stethoscope },
  { key: "medications", labelKey: "tabMedications", icon: Pill },
  { key: "labs", labelKey: "tabLabs", icon: FlaskConical },
  { key: "conditions", labelKey: "tabConditions", icon: Heart },
  { key: "notes", labelKey: "tabNotes", icon: ClipboardList },
  { key: "documents", labelKey: "tabDocuments", icon: FileText },
  { key: "photos", labelKey: "tabPhotos", icon: Camera },
  // Only for an eligible pet (useCycleEligibility: female, dog or cat, not already spayed).
  { key: "cycles", labelKey: "tabCycles", icon: HeartPulse, eligibleOnly: true },
];

// When a row was added is a moment: it reads as the date on this device, not the date inside the UTC timestamp.
// (A date with no time, like a note's own date, is formatted as written.)
const addedOn = (createdAt) => formatDisplayDate(toValidDate(createdAt) ?? createdAt);

// Delete route + list query per record kind (see deleteRecord below).
const RECORD_DELETE = {
  allergy: { path: "allergies", queryKey: "vet-record-allergies" },
  condition: { path: "conditions", queryKey: "vet-record-conditions" },
  surgery: { path: "surgeries", queryKey: "vet-record-surgeries" },
  lab: { path: "lab-results", queryKey: "vet-record-lab-results" },
  vaccine: { url: "/api/pet-vaccinations", queryKey: "pet-vaccinations" },
};

export default function HealthVetRecord() {
  const insets = useSafeAreaInsets();
  // The Health tab's iOS tab bar floats over the screen: insets.bottom alone left the last records
  // under it (night run 2026-12-02). Modals keep insets.bottom (no tab bar there).
  const bottomClearance = useBottomClearance();
  const router = useRouter();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data: currentPet } = useCurrentPet();
  // Deleting a vet-record entry is the owner's (the server filters on the owner); a family member can add and edit but not delete.
  const { can } = usePetPermissions();
  const canDeleteRecords = can("deleteVetRecord");
  // Owner and family correct an entry in place (PATCH); an entry a vet added stays the vet's (the server answers 409).
  const canEditRecords = can("editVetRecord");
  const canEditAppointments = can("editAppointments");
  // "No upcoming appointment" offers the same form as Routines → Vet visit (QA night N-08: the card was a dead end).
  const [showScheduleVisit, setShowScheduleVisit] = useState(false);

  // Localized "N items" for section count badges (explicit key select so it works
  // under the test i18n resolver, which doesn't do i18next plural suffixing).
  const countLabel = (n) =>
    t(n === 1 ? "health.vetRecord.count_one" : "health.vetRecord.count_other", {
      count: n,
    });

  // Pull-to-refresh: invalidate every vet-record query for the active pet.
  // Expanded sections refetch immediately; collapsed ones (disabled queries)
  // are marked stale and refetch when next opened.
  const refetchVetRecord = useCallback(async () => {
    if (currentPet?.id == null) return;
    await Promise.all(
      [
        "vet-record-summary",
        "pet-medical-profile",
        "vet-record-allergies",
        "vet-record-conditions",
        "vet-record-surgeries",
        "vet-record-lab-results",
        "vet-record-documents",
        "vet-record-notes",
        "vet-appointments",
        "pet-vaccinations",
        "pet-medications",
        "vet-record-changes",
      ].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key, currentPet.id] }),
      ),
    );
  }, [queryClient, currentPet?.id]);

  // Three top-level groups (VR2): profile · next visit · history.
  const [expandedSections, setExpandedSections] = useState({
    profile: false,
    nextVisit: true,
    // The history is what the owner comes here for: open from the start (it was one more tap every time).
    history: true,
  });

  // Active sub-tab of the Medical history group. `null` = auto (first non-empty);
  // once the owner taps a chip we honor their choice.
  const [historyTab, setHistoryTab] = useState(null);

  const [showAddRecordPicker, setShowAddRecordPicker] = useState(false);
  // Two-step "Allergy or condition" picker: the add-record sheet closes, this one opens.
  const [showAllergyConditionChooser, setShowAllergyConditionChooser] =
    useState(false);
  const [showEditMedicalProfile, setShowEditMedicalProfile] = useState(false);
  const [showShareSheet, setShowShareSheet] = useState(false);
  const [selectedSurgery, setSelectedSurgery] = useState(null);
  const [selectedAppointment, setSelectedAppointment] = useState(null);
  const [selectedLab, setSelectedLab] = useState(null);
  // VR-B: real add flows for the record types the picker used to stub as "Soon".
  // vetRecordModalType drives the shared AddVetRecordModal (allergy/condition/surgery/lab);
  // medicationModalTab drives the reused MedicationModal ("medications"|"vaccines").
  const [vetRecordModalType, setVetRecordModalType] = useState(null);
  // An entry being corrected in place: { type: "allergy"|"condition"|"surgery"|"lab", record }.
  const [editingRecord, setEditingRecord] = useState(null);
  const [editingCycle, setEditingCycle] = useState(null);
  const [addingNoteCycle, setAddingNoteCycle] = useState(null);
  const [showChanges, setShowChanges] = useState(false);
  const [medicationModalTab, setMedicationModalTab] = useState(null);

  // Localized "Added by {name} · {role} · {date}" line for a record row (VR-B, 0120). A row a vet added, through
  // their business or a record link, says that instead: it is never "added by" the owner or a family member.
  const renderAttribution = (row) => {
    if (!row) return null;
    let line = vetAddedLine(t, row, addedOn);
    if (!line) {
      const isEditor = row.created_by_role === "editor";
      const name =
        memberDisplayName(t, row.created_by_name) ||
        t(isEditor ? "health.vetRecord.roleEditor" : "health.vetRecord.you");
      const role = t(isEditor ? "health.vetRecord.roleEditor" : "health.vetRecord.roleOwner");
      const date = row.created_at ? addedOn(row.created_at) : null;
      line = date
        ? t("health.vetRecord.addedBy", { name, role, date })
        : t("health.vetRecord.addedByNoDate", { name, role });
    }
    // Who corrected it last, when someone did (0176: written by the database, never by the app). A vet's own correction
    // of their note already reads "edited" in the line above.
    const edited =
      row.updated_by_user_id != null && !row.vet_edited_at
        ? t("health.vetRecord.editedBy", {
            name:
              memberDisplayName(t, row.updated_by_name) || t("health.vetRecord.changes.aFamilyMember"),
            date: row.updated_at ? addedOn(row.updated_at) : "",
          }).replace(/\s*·\s*$/, "")
        : null;
    return (
      <Text
        style={{
          fontSize: 11,
          color: COLORS.mutedBrown,
          marginTop: 8,
          fontWeight: "500",
        }}
      >
        {line}
        {edited ? `\n${edited}` : ""}
      </Text>
    );
  };

  // Fetch summary counts
  const { data: summary, isLoading: summaryLoading } = useQuery({
    queryKey: ["vet-record-summary", currentPet?.id],
    queryFn: async () => {
      if (!currentPet?.id) return null;
      const response = await fetch(
        `/api/vet-record/summary?petId=${currentPet.id}`,
      );
      if (!response.ok) throw new Error("Failed to fetch summary");
      return response.json();
    },
    enabled: !!currentPet?.id,
    // The counts come from 11 tables, several written OUTSIDE this screen (photo checks and medical-care logs from
    // Today/Track, appointments from Routines / Smart Entry, vaccines from Track's Medications): re-read on every
    // opening of the Vet record instead of showing up-to-5-minute-old badges.
    refetchOnMount: "always",
  });

  const historyOpen = expandedSections.history;

  // Fetch vaccinations — pet_vaccinations is the source of truth post-#87.
  // Owner-scoped; the list length drives the Vaccines tab count badge. Declared
  // up here so the history sub-tab counts (and the auto-selected tab) are known
  // before the per-tab queries decide whether to run.
  const {
    data: vaccinations = [],
    isLoading: vaccinationsLoading,
    error: vaccinationsError,
    refetch: refetchVaccinations,
  } = usePetVaccinations(currentPet?.id);
  useClinicRecordSync(currentPet?.id);

  const cycleEligible = useCycleEligibility();
  const {
    data: cycles = [],
    isLoading: cyclesLoading,
  } = useReproductiveCycles(cycleEligible ? currentPet?.id : null);
  const historyTabs = HISTORY_TABS.filter((tabDef) => !tabDef.eligibleOnly || cycleEligible);
  const deleteCycle = useDeleteCycle();
  const confirmDeleteCycle = useCallback(
    (cycle) => {
      Alert.alert(
        t("health.vetRecord.deleteRecordTitle"),
        t("health.vetRecord.deleteRecordBody", { name: formatDisplayDate(cycle.start_date) }),
        [
          { text: t("health.vetRecord.cancel"), style: "cancel" },
          {
            text: t("health.vetRecord.delete"),
            style: "destructive",
            onPress: () => deleteCycle.mutate(cycle.id),
          },
        ],
      );
    },
    [t, deleteCycle],
  );

  // Per-tab counts (summary drives all but vaccines, which comes from its own hook).
  const counts = {
    vaccines: vaccinations.length,
    visits:
      (summary?.completedAppointmentsCount || 0) +
      (summary?.surgeriesCount || 0),
    medications: summary?.medicationsCount || 0,
    labs: summary?.labResultsCount || 0,
    conditions:
      (summary?.allergiesCount || 0) + (summary?.conditionsCount || 0),
    notes: summary?.vetNotesCount || 0,
    documents: summary?.documentsCount || 0,
    photos: summary?.photoChecksCount || 0,
    cycles: cycles.length,
  };
  const totalHistoryCount = Object.values(counts).reduce((a, b) => a + b, 0);

  // Default sub-tab: first non-empty, else the first tab. Honors an explicit tap.
  const autoTab =
    historyTabs.find((tabDef) => counts[tabDef.key] > 0)?.key || "vaccines";
  const activeTab = historyTab ?? autoTab;

  // Fetch medical profile
  const { data: medicalProfileData, refetch: refetchMedicalProfile } = useQuery(
    {
      queryKey: ["pet-medical-profile", currentPet?.id],
      queryFn: async () => {
        if (!currentPet?.id) return null;
        const response = await fetch(
          `/api/pet-medical-profiles?petId=${currentPet.id}`,
        );
        if (!response.ok) throw new Error("Failed to fetch medical profile");
        return response.json();
      },
      enabled: !!currentPet?.id,
    },
  );

  // Fetch allergies (Conditions & allergies tab)
  const allergiesQ = useQuery({
    queryKey: ["vet-record-allergies", currentPet?.id],
    queryFn: async () => {
      if (!currentPet?.id) return { allergies: [] };
      const response = await fetch(
        `/api/vet-record/allergies?petId=${currentPet.id}`,
      );
      if (!response.ok) throw new Error("Failed to fetch allergies");
      return response.json();
    },
    enabled: !!currentPet?.id && historyOpen && activeTab === "conditions",
  });
  const allergiesData = allergiesQ.data;

  // Fetch conditions (Conditions & allergies tab)
  const conditionsQ = useQuery({
    queryKey: ["vet-record-conditions", currentPet?.id],
    queryFn: async () => {
      if (!currentPet?.id) return { conditions: [] };
      const response = await fetch(
        `/api/vet-record/conditions?petId=${currentPet.id}`,
      );
      if (!response.ok) throw new Error("Failed to fetch conditions");
      return response.json();
    },
    enabled: !!currentPet?.id && historyOpen && activeTab === "conditions",
  });
  const conditionsData = conditionsQ.data;

  // Fetch surgeries (Visits & procedures tab)
  const surgeriesQ = useQuery({
    queryKey: ["vet-record-surgeries", currentPet?.id],
    queryFn: async () => {
      if (!currentPet?.id) return { surgeries: [] };
      const response = await fetch(
        `/api/vet-record/surgeries?petId=${currentPet.id}`,
      );
      if (!response.ok) throw new Error("Failed to fetch surgeries");
      return response.json();
    },
    enabled: !!currentPet?.id && historyOpen && activeTab === "visits",
  });
  const surgeriesData = surgeriesQ.data;

  // Fetch lab results (Labs tab)
  const labResultsQ = useQuery({
    queryKey: ["vet-record-lab-results", currentPet?.id],
    queryFn: async () => {
      if (!currentPet?.id) return { labResults: [] };
      const response = await fetch(
        `/api/vet-record/lab-results?petId=${currentPet.id}`,
      );
      if (!response.ok) throw new Error("Failed to fetch lab results");
      return response.json();
    },
    enabled: !!currentPet?.id && historyOpen && activeTab === "labs",
  });
  const labResultsData = labResultsQ.data;

  // Fetch documents (Documents tab)
  const {
    data: documentsData,
    isLoading: documentsLoading,
    isError: documentsError,
    refetch: refetchDocumentsList,
  } = useQuery({
    queryKey: ["vet-record-documents", currentPet?.id],
    queryFn: async () => {
      if (!currentPet?.id) return { documents: [] };
      const response = await fetch(
        `/api/vet-record/documents?petId=${currentPet.id}`,
      );
      if (!response.ok) throw new Error("Failed to fetch documents");
      return response.json();
    },
    enabled: !!currentPet?.id && historyOpen && activeTab === "documents",
  });

  // Owner document upload + management (ticket 2.41).
  const [addDocVisible, setAddDocVisible] = useState(false);
  // VR-C: filter the Documents tab by canonical category (null = all).
  const [docCategoryFilter, setDocCategoryFilter] = useState(null);
  const DOC_CATEGORIES = ["vaccine", "lab", "visit", "invoice", "other"];
  const refetchDocuments = useCallback(() => {
    queryClient.invalidateQueries({
      queryKey: ["vet-record-documents", currentPet?.id],
    });
    queryClient.invalidateQueries({
      queryKey: ["vet-record-summary", currentPet?.id],
    });
  }, [queryClient, currentPet?.id]);

  const openDocument = useCallback(async (doc) => {
    if (!doc?.file_url) return;
    // (AUDIT A-04) file_url may be a PRIVATE object key or a legacy public URL.
    // Resolve a key to a short-lived signed URL via the streamer before opening;
    // a URL passes through unchanged. Linking can't carry auth headers, so we
    // must hand it a directly-openable URL.
    try {
      const url = await resolvePrivateMediaUrl(doc.file_url);
      // Only a web address is handed to the OS: a stored value such as javascript:, intent: or file: (a
      // document row written by someone else, or a bad import) must not open another app (R6-1-03).
      if (!url || !/^https?:\/\//i.test(String(url).trim())) throw new Error("no-url");
      await Linking.openURL(url);
    } catch {
      // Signing or opening failed (offline, expired key, no app for the file on Android):
      // say so instead of a tap that silently does nothing.
      Alert.alert(
        t("health.vetRecord.errorTitle"),
        t("health.vetRecord.openDocError"),
      );
    }
  }, [t]);

  const deleteDocument = useCallback(
    (doc) => {
      Alert.alert(
        t("health.vetRecord.deleteDocTitle"),
        t("health.vetRecord.deleteDocBody", { name: doc.name }),
        [
          { text: t("health.vetRecord.cancel"), style: "cancel" },
          {
            text: t("health.vetRecord.delete"),
            style: "destructive",
            onPress: async () => {
              try {
                const res = await fetch(
                  `/api/vet-record/documents?id=${doc.id}`,
                  { method: "DELETE" },
                );
                if (!res.ok) throw new Error("Failed to delete");
                refetchDocuments();
              } catch (e) {
                Alert.alert(
                  t("health.vetRecord.errorTitle"),
                  t("health.vetRecord.deleteDocError"),
                );
              }
            },
          },
        ],
      );
    },
    [refetchDocuments, t],
  );

  // Fetch vet notes (Notes tab)
  const vetNotesQ = useQuery({
    queryKey: ["vet-record-notes", currentPet?.id],
    queryFn: async () => {
      if (!currentPet?.id) return { notes: [] };
      const response = await fetch(
        `/api/vet-record/notes?petId=${currentPet.id}`,
      );
      if (!response.ok) throw new Error("Failed to fetch notes");
      return response.json();
    },
    enabled: !!currentPet?.id && historyOpen && activeTab === "notes",
  });
  const vetNotesData = vetNotesQ.data;

  // Medications tab (pet_medications). Same query as Track → Medications, so a change there shows here at once.
  const medicationsQ = usePetMedications(
    historyOpen && activeTab === "medications" ? currentPet?.id : null,
  );
  // Meds set up as routines (ibuprofen, flea & tick…): listed under the same tab with their dose history.
  const routineMedsQ = useRoutineMeds(historyOpen && activeTab === "medications" ? currentPet?.id : null);

  // Append-only clinical history log (ticket 2.42): owner can add + delete; vets
  // append via their clinical route and can't edit/delete (RLS-enforced).
  const [addNoteVisible, setAddNoteVisible] = useState(false);
  const [editingNote, setEditingNote] = useState(null);
  const refetchVetNotes = useCallback(() => {
    queryClient.invalidateQueries({
      queryKey: ["vet-record-notes", currentPet?.id],
    });
    queryClient.invalidateQueries({
      queryKey: ["vet-record-summary", currentPet?.id],
    });
    // The notifications bell lists recent vet-authored notes (useRecentVetNotes): a deleted one must leave it.
    queryClient.invalidateQueries({
      queryKey: ["recent-vet-notes", currentPet?.id],
    });
  }, [queryClient, currentPet?.id]);

  const deleteVetNote = useCallback(
    (note) => {
      Alert.alert(
        t("health.vetRecord.deleteNoteTitle"),
        t("health.vetRecord.deleteNoteBody"),
        [
          { text: t("health.vetRecord.cancel"), style: "cancel" },
          {
            text: t("health.vetRecord.delete"),
            style: "destructive",
            onPress: async () => {
              try {
                const res = await fetch(`/api/vet-record/notes?id=${note.id}`, {
                  method: "DELETE",
                });
                if (!res.ok) throw new Error("Failed");
                refetchVetNotes();
              } catch (e) {
                Alert.alert(
                  t("health.vetRecord.errorTitle"),
                  t("health.vetRecord.deleteNoteError"),
                );
              }
            },
          },
        ],
      );
    },
    [refetchVetNotes, t],
  );

  // Allergies, conditions, surgeries and lab results: the owner can remove a wrong entry
  // (typo, or a Smart Entry proposal saved by mistake). The routes already support DELETE
  // (owner-only); before this there was no way to do it in the app (QA 2026-12-04, F-16).
  const deleteRecord = useCallback(
    (kind, id, name) => {
      const cfg = RECORD_DELETE[kind];
      if (!cfg || id == null) return;
      Alert.alert(
        t("health.vetRecord.deleteRecordTitle"),
        t("health.vetRecord.deleteRecordBody", { name: name || "" }),
        [
          { text: t("health.vetRecord.cancel"), style: "cancel" },
          {
            text: t("health.vetRecord.delete"),
            style: "destructive",
            onPress: async () => {
              try {
                const res = await fetch(
                  `${cfg.url || `/api/vet-record/${cfg.path}`}?id=${encodeURIComponent(id)}`,
                  { method: "DELETE" },
                );
                if (!res.ok) throw new Error("Failed");
                [cfg.queryKey, "vet-record-summary", "pet-medical-profile"].forEach(
                  (key) =>
                    queryClient.invalidateQueries({
                      queryKey: [key, currentPet?.id],
                    }),
                );
              } catch (e) {
                Alert.alert(
                  t("health.vetRecord.errorTitle"),
                  t("health.vetRecord.deleteRecordError"),
                );
              }
            },
          },
        ],
      );
    },
    [queryClient, currentPet?.id, t],
  );

  // An entry a vet added (through their business or a record link) is the vet's: no pencil on it.
  const isVetEntry = (record) =>
    record?.added_by_provider_id != null || record?.via_record_link === true;
  const canEditRecord = (record) => canEditRecords && !isVetEntry(record);
  // Room to leave on the right of a row for its icons.
  const actionsWidth = (record) =>
    16 + (canDeleteRecords ? 28 : 0) + (canEditRecord(record) ? 28 : 0);

  const renderRecordActions = (kind, record, name) => {
    const showEdit = canEditRecord(record);
    if (!canDeleteRecords && !showEdit) return null;
    return (
      <View
        style={{ position: "absolute", top: 14, right: 14, flexDirection: "row", gap: 12, zIndex: 1 }}
      >
        {showEdit && (
          <TouchableOpacity
            accessibilityLabel={t("health.vetRecord.editForm.a11y", { name: name || "" })}
            accessibilityRole="button"
            testID={`edit-${kind}`}
            onPress={() => setEditingRecord({ type: kind, record })}
            hitSlop={8}
          >
            <Pencil size={16} color={COLORS.mutedBrown} />
          </TouchableOpacity>
        )}
        {canDeleteRecords && (
          <TouchableOpacity
            accessibilityLabel={t("common.delete")}
            accessibilityRole="button"
            testID={`delete-${kind}`}
            onPress={() => deleteRecord(kind, record.id, name)}
            hitSlop={8}
          >
            <Trash2 size={16} color={COLORS.mutedBrown} />
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const historyNotes = vetNotesData?.notes || [];

  // Fetch appointments — SAME source as the Health → Today VetAppointmentCountdownCard
  // (`/api/vet-appointments`, queryKey ["vet-appointments", petId]). Always enabled so
  // the Next visit card can surface the soonest scheduled appointment.
  const appointmentsQ = useQuery({
    queryKey: ["vet-appointments", currentPet?.id],
    queryFn: async () => {
      if (!currentPet?.id) return { appointments: [] };
      const response = await fetch(
        `/api/vet-appointments?petId=${currentPet.id}`,
      );
      if (!response.ok) throw new Error("Failed to fetch appointments");
      return response.json();
    },
    enabled: !!currentPet?.id,
  });
  const upcomingAppointmentsData = appointmentsQ.data;

  // The next upcoming appointment: soonest scheduled one that is still in the FUTURE
  // (a past scheduled appointment nobody marked complete belongs to history, not here —
  // otherwise "Next visit" shows a date in the past). We compare each appointment's local
  // date+time to now; a date with no time counts as end-of-day so a same-day appointment
  // stays "upcoming" for the whole day.
  const upcomingAppointments = (() => {
    const appts = upcomingAppointmentsData?.appointments || [];
    const nowMs = Date.now();
    const instantMs = (a) => {
      const [Y, Mo, D] = String(a.appointment_date ?? "")
        .slice(0, 10)
        .split("-")
        .map(Number);
      if (!Y || !Mo || !D) return NaN;
      const hm =
        typeof a.appointment_time === "string" &&
        /^\d{1,2}:\d{2}/.test(a.appointment_time)
          ? a.appointment_time.slice(0, 5)
          : "23:59";
      const [h, m] = hm.split(":").map(Number);
      return new Date(Y, Mo - 1, D, h, m, 0, 0).getTime();
    };
    const upcoming = appts
      .filter((a) => a.status === "scheduled" || a.status == null)
      // A business booking that was cancelled / declined is not a coming visit.
      .filter((a) => a.booking_status !== "cancelled" && a.booking_status !== "declined")
      .filter((a) => {
        const ms = instantMs(a);
        return Number.isNaN(ms) || ms >= nowMs; // keep undated (defensive) + future
      })
      .sort((a, b) =>
        `${a.appointment_date}T${a.appointment_time || ""}`.localeCompare(
          `${b.appointment_date}T${b.appointment_time || ""}`,
        ),
      );
    return upcoming;
  })();
  const nextAppointment = upcomingAppointments[0] || null;
  // A booking made with a business opens its booking screen (status, payment, location, share, cancel).
  const openAppointment = (a) => {
    if (a?.provider_id == null) return;
    router.push({ pathname: "/service/booking-summary", params: { id: a.id } });
  };

  const toggleSection = (section) => {
    setExpandedSections((prev) => ({
      ...prev,
      [section]: !prev[section],
    }));
  };

  // "Share with your vet": give a vet read access to the record, or revoke it. Opens in place; pending requests
  // are still answered on the Data Access screen.
  const handleShare = () => {
    if (currentPet?.id == null) return;
    setShowShareSheet(true);
  };

  const handleAddRecord = () => {
    setShowAddRecordPicker(true);
  };

  // Open the Emergency Card (ticket 2.51) for the active pet.
  const handleEmergencyCard = () => {
    if (currentPet?.id == null) return;
    router.push(`/emergency-card?petId=${currentPet.id}`);
  };

  // VR-B: every record type now opens a real add flow. Each opens the Medical history
  // group on the sub-tab where the new entry will appear, then launches the right modal:
  //   note/visit/other → AddVetNoteModal · document → AddDocumentModal
  //   vaccination/medication → MedicationModal (reused) · allergy/condition/surgery/lab
  //   → the shared AddVetRecordModal.
  const openHistoryTab = (tab) => {
    setExpandedSections((prev) => ({ ...prev, history: true }));
    setHistoryTab(tab);
  };

  const handleRecordTypeSelect = (record) => {
    setShowAddRecordPicker(false);
    switch (record?.key) {
      case "vetVisitNote":
        openHistoryTab("notes");
        setAddNoteVisible(true);
        return;
      case "document":
        openHistoryTab("documents");
        setAddDocVisible(true);
        return;
      // "Medication, vaccine or preventive" opens the shared Medications & Care
      // modal on its Medications tab; its own tab chooser lets the owner switch
      // to Vaccines or Preventive.
      case "medVaccine":
        openHistoryTab("medications");
        setMedicationModalTab("medications");
        return;
      // "Allergy or condition" first asks which one, then opens the shared record
      // form on that type (both surface on the Conditions tab).
      case "allergyCondition":
        setShowAllergyConditionChooser(true);
        return;
      case "surgery":
        openHistoryTab("visits");
        setVetRecordModalType("surgery");
        return;
      case "lab":
        openHistoryTab("labs");
        setVetRecordModalType("lab");
        return;
      default:
        return;
    }
  };

  // Second step of "Allergy or condition": pick the concrete type, then open the
  // shared AddVetRecordModal on the Conditions tab.
  const handleAllergyConditionChoice = (type) => {
    setShowAllergyConditionChooser(false);
    openHistoryTab("conditions");
    setVetRecordModalType(type);
  };

  // Invalidate the record queries touched by an add flow (+ the summary counts).
  const invalidateRecordKeys = useCallback(
    (keys) => {
      if (currentPet?.id == null) return;
      [...keys, "vet-record-summary", "vet-record-changes"].forEach((k) =>
        queryClient.invalidateQueries({ queryKey: [k, currentPet.id] }),
      );
    },
    [queryClient, currentPet?.id],
  );

  const SectionHeader = ({ title, icon: Icon, section, count }) => (
    <PressableScale
      accessibilityRole="button"
      onPress={() => toggleSection(section)}
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          backgroundColor: MATERIALS.surface,
          borderRadius: RADIUS.control,
          padding: SPACING.lg,
          marginBottom: expandedSections[section] ? SPACING.md : SPACING.lg,
          borderWidth: 1.5,
          borderColor: expandedSections[section]
            ? COLORS.coral
            : MATERIALS.hairline,
        },
        ELEVATION.sm,
      ]}
    >
      <View
        style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md }}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            backgroundColor: COLORS.coral + "20",
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Icon size={18} color={COLORS.coral} />
        </View>
        <View>
          <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
            {title}
          </Text>
          {count !== undefined && (
            <Text
              style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: 2 }]}
            >
              {countLabel(count)}
            </Text>
          )}
        </View>
      </View>
      {expandedSections[section] ? (
        <ChevronUp size={20} color={COLORS.mutedBrown} />
      ) : (
        <ChevronDown size={20} color={COLORS.mutedBrown} />
      )}
    </PressableScale>
  );

  const EmptyState = ({ icon: Icon, title, description }) => (
    <Card
      level="none"
      style={{
        padding: SPACING.xxl,
        marginBottom: SPACING.lg,
        borderWidth: 1.5,
        alignItems: "center",
      }}
    >
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: 32,
          backgroundColor: MATERIALS.surfaceSunken,
          justifyContent: "center",
          alignItems: "center",
          marginBottom: SPACING.lg,
        }}
      >
        <Icon size={28} color={COLORS.mutedBrown} />
      </View>
      <Text
        style={[
          TYPE.headline,
          {
            color: COLORS.warmBrown,
            marginBottom: SPACING.sm,
            textAlign: "center",
          },
        ]}
      >
        {title}
      </Text>
      <Text
        style={[
          TYPE.subhead,
          { color: COLORS.mutedBrown, textAlign: "center", lineHeight: 19 },
        ]}
      >
        {description}
      </Text>
    </Card>
  );

  if (summaryLoading) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          padding: 40,
        }}
      >
        <ActivityIndicator size="large" color={COLORS.sage} />
        <Text style={{ marginTop: 16, fontSize: 14, color: COLORS.mutedBrown }}>
          {t("health.vetRecord.loading")}
        </Text>
      </View>
    );
  }

  if (!currentPet) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          padding: 40,
        }}
      >
        <Text
          style={{ fontSize: 16, color: COLORS.mutedBrown, textAlign: "center" }}
        >
          {t("health.vetRecord.noPet")}
        </Text>
      </View>
    );
  }

  // D-07: a tab whose list is still loading, or failed to load, must not read
  // as "nothing recorded". Returns a spinner / error-with-Retry, or null once
  // every query backing the tab has data (or is simply disabled).
  const renderTabLoadState = (queries, testID) => {
    if (queries.some((q) => q?.isLoading && !q?.data)) {
      return (
        <ActivityIndicator
          testID={`${testID}-loading`}
          size="small"
          color={COLORS.coral}
          style={{ marginVertical: 24 }}
        />
      );
    }
    if (queries.some((q) => q?.isError && !q?.data)) {
      return (
        <ErrorState
          testID={`${testID}-error`}
          message={t("health.vetRecord.tabLoadError")}
          onRetry={() =>
            queries.forEach((q) => {
              if (q?.isError) q.refetch?.();
            })
          }
        />
      );
    }
    return null;
  };

  // ------- Medical history sub-tab content -------
  const renderHistoryContent = () => {
    switch (activeTab) {
      case "vaccines":
        return (
          <View style={{ marginBottom: 16 }}>
            {vaccinationsLoading ? (
              <View
                style={{
                  backgroundColor: MATERIALS.surface,
                  borderRadius: 16,
                  padding: 24,
                  borderWidth: 1.5,
                  borderColor: MATERIALS.hairline,
                  alignItems: "center",
                }}
              >
                <ActivityIndicator size="small" color={COLORS.sage} />
              </View>
            ) : vaccinationsError ? (
              // Same error + Retry as the other history tabs (R2-E-14); it used to say only "Pull to refresh".
              <ErrorState
                testID="vaccines-error"
                message={t("health.vetRecord.tabLoadError")}
                onRetry={() => refetchVaccinations?.()}
              />
            ) : vaccinations.length === 0 ? (
              <EmptyState
                icon={Syringe}
                title={t("health.vetRecord.vaccinesEmptyTitle")}
                description={petT(t, currentPet?.species, "health.vetRecord.vaccinesEmptyDesc")}
              />
            ) : (
              vaccinations.map((vaccine) => (
                <View
                  key={vaccine.id}
                  testID={`vaccine-${vaccine.id}`}
                  style={{
                    backgroundColor: MATERIALS.surface,
                    borderRadius: 16,
                    padding: 16,
                    paddingRight: actionsWidth(vaccine),
                    marginBottom: 12,
                    borderWidth: 1.5,
                    borderColor: MATERIALS.hairline,
                  }}
                >
                  {renderRecordActions("vaccine", vaccine, vaccine.name)}
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: "700",
                      color: COLORS.warmBrown,
                      marginBottom: 6,
                    }}
                  >
                    {vaccine.name}
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      color: COLORS.mutedBrown,
                      marginBottom: vaccine.expires_on || vaccine.lot ? 4 : 0,
                    }}
                  >
                    {vaccine.date_given
                      ? formatDisplayDate(vaccine.date_given)
                      : t("health.vetRecord.dateNotRecorded")}
                  </Text>
                  {vaccine.expires_on && (
                    <Text
                      style={{
                        fontSize: 11,
                        color: COLORS.mutedBrown,
                        marginBottom: vaccine.lot ? 4 : 0,
                      }}
                    >
                      {t("health.vetRecord.expires", {
                        date: formatDisplayDate(vaccine.expires_on),
                      })}
                    </Text>
                  )}
                  {vaccine.lot && (
                    <Text
                      style={{
                        fontSize: 11,
                        color: COLORS.mutedBrown,
                      }}
                    >
                      {t("health.vetRecord.lot", { lot: vaccine.lot })}
                    </Text>
                  )}
                  {renderAttribution(vaccine)}
                </View>
              ))
            )}
          </View>
        );

      case "visits": {
        // Merge the two things the badge counts — completed/past vet appointments
        // (the same set `completedAppointmentsCount` sums: status "completed" OR a
        // date before today, on non-deleted rows) and surgeries — into one list so
        // the rendered count matches counts.visits (bug: the tab used to drop every
        // past appointment and show only surgeries). Reuses the already-fetched
        // ["vet-appointments", petId] query — no extra request.
        const todayStr = (() => {
          const d = new Date();
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
            d.getDate(),
          ).padStart(2, "0")}`;
        })();
        const visitAppointments = (
          upcomingAppointmentsData?.appointments || []
        ).filter(
          (a) =>
            a.status === "completed" ||
            String(a.appointment_date ?? "").slice(0, 10) < todayStr,
        );
        const surgeries = surgeriesData?.surgeries || [];
        // Normalize to one sortable stream (date desc), tagged by kind.
        const items = [
          ...visitAppointments.map((a) => ({
            kind: "appointment",
            id: `appt-${a.id}`,
            date: a.appointment_date,
            data: a,
          })),
          ...surgeries.map((s) => ({
            kind: "surgery",
            id: `surg-${s.id}`,
            date: s.surgery_date,
            data: s,
          })),
        ].sort((a, b) =>
          String(b.date ?? "").localeCompare(String(a.date ?? "")),
        );

        const visitsLoadState = renderTabLoadState(
          [appointmentsQ, surgeriesQ],
          "visits",
        );
        return (
          <View style={{ marginBottom: 16 }}>
            {visitsLoadState ? (
              visitsLoadState
            ) : items.length === 0 ? (
              <EmptyState
                icon={Stethoscope}
                title={t("health.vetRecord.visitsEmptyTitle")}
                description={t("health.vetRecord.visitsEmptyDesc")}
              />
            ) : (
              items.map((item) =>
                item.kind === "surgery" ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    key={item.id}
                    onPress={() => setSelectedSurgery(item.data)}
                    style={{
                      backgroundColor: MATERIALS.surface,
                      borderRadius: 16,
                      padding: 16,
                      paddingRight: actionsWidth(item.data),
                      marginBottom: 12,
                      borderWidth: 1.5,
                      borderColor: MATERIALS.hairline,
                    }}
                  >
                    {renderRecordActions("surgery", item.data, item.data.procedure)}
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: "700",
                        color: COLORS.warmBrown,
                        marginBottom: 6,
                      }}
                    >
                      {item.data.procedure}
                    </Text>
                    <Text
                      style={{
                        fontSize: 12,
                        color: COLORS.mutedBrown,
                        marginBottom: 4,
                      }}
                    >
                      {formatDisplayDate(item.data.surgery_date)}
                    </Text>
                    {item.data.surgeon && item.data.clinic && (
                      <Text
                        style={{
                          fontSize: 12,
                          color: COLORS.mutedBrown,
                        }}
                      >
                        {item.data.surgeon} • {item.data.clinic}
                      </Text>
                    )}
                    {renderAttribution(item.data)}
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    accessibilityRole="button"
                    key={item.id}
                    testID="vet-visit-row"
                    onPress={() => setSelectedAppointment(item.data)}
                    style={{
                      backgroundColor: MATERIALS.surface,
                      borderRadius: 16,
                      padding: 16,
                      marginBottom: 12,
                      borderWidth: 1.5,
                      borderColor: MATERIALS.hairline,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 6,
                      }}
                    >
                      <Stethoscope size={15} color={COLORS.coral} />
                      <Text
                        style={{
                          fontSize: 15,
                          fontWeight: "700",
                          color: COLORS.warmBrown,
                          flex: 1,
                        }}
                      >
                        {item.data.title}
                      </Text>
                    </View>
                    <Text
                      style={{
                        fontSize: 12,
                        color: COLORS.mutedBrown,
                        marginBottom:
                          item.data.clinic ||
                          item.data.veterinarian ||
                          item.data.reason_for_visit
                            ? 4
                            : 0,
                      }}
                    >
                      {item.data.appointment_time
                        ? t("health.vetRecord.apptAt", {
                            date: formatDisplayDate(item.data.appointment_date),
                            // F2: force 24h (hour12=false) — app convention is 24h
                            // under es-AR/en-GB; the helper default follows the
                            // device clock and leaked AM/PM here.
                            time: formatDisplayTime(item.data.appointment_time, false),
                          })
                        : formatDisplayDate(item.data.appointment_date)}
                    </Text>
                    {(item.data.clinic || item.data.veterinarian) && (
                      <Text style={{ fontSize: 12, color: COLORS.mutedBrown }}>
                        {[item.data.veterinarian, item.data.clinic]
                          .filter(Boolean)
                          .join(" • ")}
                      </Text>
                    )}
                    {item.data.reason_for_visit && (
                      <Text
                        style={{
                          fontSize: 12,
                          color: COLORS.mutedBrown,
                          fontStyle: "italic",
                          marginTop: 3,
                        }}
                      >
                        {item.data.reason_for_visit}
                      </Text>
                    )}
                  </TouchableOpacity>
                ),
              )
            )}
          </View>
        );
      }

      case "medications": {
        // The pet's medications (pet_medications: what the owner, family or Quick add recorded), current first. This tab
        // always showed "No current medications", even with medications saved, so they never appeared in the history.
        const medsLoadState = renderTabLoadState([medicationsQ], "medications");
        const meds = medicationsQ.data || [];
        return (
          <View style={{ marginBottom: 16 }}>
            {medsLoadState ? (
              medsLoadState
            ) : meds.length === 0 && (routineMedsQ.data || []).length === 0 ? (
              <EmptyState
                icon={Pill}
                title={t("health.vetRecord.medsEmptyTitle")}
                description={petT(t, currentPet?.species, "health.vetRecord.medsEmptyDesc")}
              />
            ) : (
              meds.map((med) => (
                <View
                  key={med.id}
                  testID={`medication-${med.id}`}
                  style={{
                    backgroundColor: MATERIALS.surface,
                    borderRadius: 16,
                    padding: 16,
                    marginBottom: 12,
                    borderWidth: 1.5,
                    borderColor: MATERIALS.hairline,
                    opacity: med.status === "active" ? 1 : 0.75,
                  }}
                >
                  <Text style={{ fontSize: 15, fontWeight: "700", color: COLORS.warmBrown, marginBottom: 4 }}>
                    {med.name}
                  </Text>
                  {[med.dose, med.frequency].filter(Boolean).length > 0 && (
                    <Text style={{ fontSize: 13, color: COLORS.warmBrown, marginBottom: 4 }}>
                      {[med.dose, med.frequency].filter(Boolean).join(" · ")}
                    </Text>
                  )}
                  <Text style={{ fontSize: 12, color: COLORS.mutedBrown }}>
                    {med.status === "active"
                      ? t("health.vetRecord.medCurrent")
                      : med.end_date
                        ? t("health.vetRecord.medEnded", { date: formatDisplayDate(med.end_date) })
                        : t("health.vetRecord.medCompleted")}
                    {med.prescribed_by ? ` · ${t("health.vetRecord.medPrescribedBy", { name: med.prescribed_by })}` : ""}
                  </Text>
                  {renderAttribution(med)}
                </View>
              ))
            )}
            {!medsLoadState ? (
              <RoutineMedsSection
                petId={historyOpen && activeTab === "medications" ? currentPet?.id : null}
                style={{ marginTop: meds.length ? 4 : 0, marginBottom: 12 }}
              />
            ) : null}
            {/* Prescriptions (ticket 2.53) — owner read-only Rx a vet issued +
                request refill. Lives under Medications now (VR cleanup). */}
            <PrescriptionsSection petId={currentPet?.id} />
          </View>
        );
      }

      case "labs": {
        const labsLoadState = renderTabLoadState([labResultsQ], "labs");
        return (
          <View style={{ marginBottom: 16 }}>
            {labsLoadState ? (
              labsLoadState
            ) : (labResultsData?.labResults || []).length === 0 ? (
              <EmptyState
                icon={FlaskConical}
                title={t("health.vetRecord.labsEmptyTitle")}
                description={t("health.vetRecord.labsEmptyDesc")}
              />
            ) : (
              labResultsData.labResults.map((lab) => (
                <TouchableOpacity
                  accessibilityRole="button"
                  key={lab.id}
                  onPress={() => setSelectedLab(lab)}
                  style={{
                    backgroundColor: MATERIALS.surface,
                    borderRadius: 16,
                    padding: 16,
                    paddingRight: actionsWidth(lab),
                    marginBottom: 12,
                    borderWidth: 1.5,
                    borderColor: MATERIALS.hairline,
                  }}
                >
                  {renderRecordActions("lab", lab, lab.test_name)}
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: "700",
                      color: COLORS.warmBrown,
                      marginBottom: 6,
                    }}
                  >
                    {lab.test_name}
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      color: COLORS.mutedBrown,
                      marginBottom: 4,
                    }}
                  >
                    {formatDisplayDate(lab.test_date)}
                  </Text>
                  {lab.results && (
                    <Text
                      style={{
                        fontSize: 13,
                        color: COLORS.warmBrown,
                        fontWeight: "600",
                        marginTop: 6,
                      }}
                    >
                      {lab.results}
                    </Text>
                  )}
                  {renderAttribution(lab)}
                </TouchableOpacity>
              ))
            )}
          </View>
        );
      }

      case "conditions": {
        const conditionsLoadState = renderTabLoadState(
          [allergiesQ, conditionsQ],
          "conditions",
        );
        if (conditionsLoadState) {
          return <View style={{ marginBottom: 16 }}>{conditionsLoadState}</View>;
        }
        const allergies = allergiesData?.allergies || [];
        const conditions = conditionsData?.conditions || [];
        if (allergies.length === 0 && conditions.length === 0) {
          return (
            <EmptyState
              icon={AlertTriangle}
              title={t("health.vetRecord.conditionsAllergiesEmptyTitle")}
              description={t("health.vetRecord.conditionsAllergiesEmptyDesc")}
            />
          );
        }
        return (
          <View style={{ marginBottom: 16 }}>
            {allergies.length > 0 && (
              <>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "800",
                    color: COLORS.mutedBrown,
                    letterSpacing: 0.5,
                    textTransform: "uppercase",
                    marginBottom: 10,
                  }}
                >
                  {t("health.vetRecord.allergiesHeading")}
                </Text>
                {allergies.map((allergy) => (
                  <View
                    key={allergy.id}
                    style={{
                      backgroundColor: MATERIALS.surface,
                      borderRadius: 16,
                      padding: 16,
                      paddingRight: actionsWidth(allergy),
                      marginBottom: 12,
                      borderWidth: 1.5,
                      borderColor: "#FFE0B2",
                      borderLeftWidth: 4,
                      borderLeftColor: "#FFB74D",
                    }}
                  >
                    {renderRecordActions("allergy", allergy, allergy.allergen)}
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: "700",
                        color: COLORS.warmBrown,
                        marginBottom: 6,
                      }}
                    >
                      {allergy.allergen}
                    </Text>
                    {allergy.severity && (
                      <View
                        style={{
                          backgroundColor: "#FFE0B2",
                          borderRadius: 8,
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                          alignSelf: "flex-start",
                          marginBottom: 8,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: "600",
                            color: "#E65100",
                          }}
                        >
                          {t("health.vetRecord.severity", {
                            level: allergySeverityLabel(t, allergy.severity),
                          })}
                        </Text>
                      </View>
                    )}
                    {allergy.reaction && (
                      <Text
                        style={{
                          fontSize: 12,
                          color: COLORS.mutedBrown,
                          marginBottom: 4,
                        }}
                      >
                        {t("health.vetRecord.reaction", {
                          value: allergy.reaction,
                        })}
                      </Text>
                    )}
                    {allergy.diagnosed_date && (
                      <Text
                        style={{
                          fontSize: 11,
                          color: COLORS.mutedBrown,
                        }}
                      >
                        {t("health.vetRecord.diagnosed", {
                          date: formatDisplayDate(allergy.diagnosed_date),
                        })}
                      </Text>
                    )}
                    {renderAttribution(allergy)}
                  </View>
                ))}
              </>
            )}

            {conditions.length > 0 && (
              <>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "800",
                    color: COLORS.mutedBrown,
                    letterSpacing: 0.5,
                    textTransform: "uppercase",
                    marginBottom: 10,
                    marginTop: allergies.length > 0 ? 8 : 0,
                  }}
                >
                  {t("health.vetRecord.conditionsHeading")}
                </Text>
                {conditions.map((condition) => (
                  <View
                    key={condition.id}
                    style={{
                      backgroundColor: MATERIALS.surface,
                      borderRadius: 16,
                      padding: 16,
                      paddingRight: actionsWidth(condition),
                      marginBottom: 12,
                      borderWidth: 1.5,
                      borderColor: MATERIALS.hairline,
                    }}
                  >
                    {renderRecordActions("condition", condition, condition.condition)}
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: "700",
                        color: COLORS.warmBrown,
                        marginBottom: 6,
                      }}
                    >
                      {condition.condition}
                    </Text>
                    {condition.status && (
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 8,
                          marginBottom: 8,
                        }}
                      >
                        <View
                          style={{
                            backgroundColor:
                              condition.status.toLowerCase() === "active"
                                ? "#FFE0B2"
                                : COLORS.sage + "20",
                            borderRadius: 8,
                            paddingHorizontal: 10,
                            paddingVertical: 4,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 11,
                              fontWeight: "600",
                              color:
                                condition.status.toLowerCase() === "active"
                                  ? "#E65100"
                                  : COLORS.sage,
                            }}
                          >
                            {conditionStatusLabel(t, condition.status)}
                          </Text>
                        </View>
                        {condition.diagnosed_date && (
                          <Text
                            style={{
                              flexShrink: 1,
                              fontSize: 11,
                              color: COLORS.mutedBrown,
                            }}
                          >
                            {t("health.vetRecord.diagnosed", {
                              date: formatDisplayDate(condition.diagnosed_date),
                            })}
                          </Text>
                        )}
                      </View>
                    )}
                    {condition.notes && (
                      <Text
                        style={{
                          fontSize: 12,
                          color: COLORS.mutedBrown,
                          lineHeight: 18,
                        }}
                      >
                        {condition.notes}
                      </Text>
                    )}
                    {renderAttribution(condition)}
                  </View>
                ))}
              </>
            )}
          </View>
        );
      }

      case "notes":
        return (
          <View style={{ marginBottom: 16 }}>
            {/* General summary — a real derived recap, not the AI summary (2.50) */}
            {historyNotes.length > 0 && (
              <View
                style={{
                  backgroundColor: MATERIALS.surfaceSunken,
                  borderRadius: 14,
                  padding: 14,
                  marginBottom: 12,
                  borderWidth: 1,
                  borderColor: MATERIALS.hairline,
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "800",
                    color: COLORS.mutedBrown,
                    letterSpacing: 0.6,
                  }}
                >
                  {t("health.vetRecord.notesGeneralSummary")}
                </Text>
                <Text
                  style={{
                    fontSize: 13,
                    color: COLORS.warmBrown,
                    marginTop: 4,
                    fontWeight: "600",
                  }}
                >
                  {t(
                    historyNotes.length === 1
                      ? "health.vetRecord.notesSummaryLine_one"
                      : "health.vetRecord.notesSummaryLine_other",
                    {
                      count: historyNotes.length,
                      date: formatDisplayDate(historyNotes[0].note_date),
                    },
                  )}
                  {vetNoteSummaryAuthor(t, historyNotes[0])
                    ? t("health.vetRecord.notesSummaryBy", {
                        name: vetNoteSummaryAuthor(t, historyNotes[0]),
                      })
                    : ""}
                </Text>
              </View>
            )}

            {/* Owner add entry */}
            <TouchableOpacity
              accessibilityRole="button"
              testID="add-vet-note"
              onPress={() => setAddNoteVisible(true)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                backgroundColor: COLORS.coral + "15",
                borderRadius: 14,
                paddingVertical: 14,
                marginBottom: 12,
                borderWidth: 1.5,
                borderColor: COLORS.coral,
                borderStyle: "dashed",
              }}
            >
              <Plus size={18} color={COLORS.coral} />
              <Text
                style={{ flexShrink: 1, color: COLORS.coral, fontWeight: "700", fontSize: 14 }}
              >
                {t("health.vetRecord.addToHistory")}
              </Text>
            </TouchableOpacity>

            {renderTabLoadState([vetNotesQ], "notes") ||
              (historyNotes.length === 0 ? (
              <EmptyState
                icon={ClipboardList}
                title={t("health.vetRecord.notesEmptyTitle")}
                description={t("health.vetRecord.notesEmptyDesc")}
              />
            ) : (
              historyNotes.map((note) => (
                <View
                  key={note.id}
                  style={{
                    backgroundColor: MATERIALS.surface,
                    borderRadius: 16,
                    padding: 16,
                    marginBottom: 12,
                    borderWidth: 1.5,
                    borderColor: MATERIALS.hairline,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                      marginBottom: 8,
                    }}
                  >
                    {/* Author label: clinic/vet name, or "You" for owner entries */}
                    <Text
                      testID="vet-note-author"
                      style={{
                        flex: 1,
                        fontSize: 13,
                        fontWeight: "700",
                        color: COLORS.warmBrown,
                      }}
                    >
                      {vetNoteAuthor(t, note) || t("health.vetRecord.you")}
                    </Text>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 11,
                          color: COLORS.mutedBrown,
                        }}
                      >
                        {formatDisplayDate(note.note_date)}
                      </Text>
                      {canEditRecord(note) && !note.vet_name ? (
                        <TouchableOpacity
                          accessibilityLabel={t("health.addNote.editTitle")}
                          accessibilityRole="button"
                          testID="edit-vet-note"
                          onPress={() => setEditingNote(note)}
                          hitSlop={8}
                        >
                          <Pencil size={15} color={COLORS.mutedBrown} />
                        </TouchableOpacity>
                      ) : null}
                      {canDeleteRecords ? (
                        <TouchableOpacity accessibilityLabel={t("common.delete")} accessibilityRole="button"
                          testID="delete-vet-note"
                          onPress={() => deleteVetNote(note)}
                          hitSlop={8}
                        >
                          <Trash2 size={15} color={COLORS.mutedBrown} />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>
                  <Text
                    style={{
                      fontSize: 12,
                      color: COLORS.mutedBrown,
                      lineHeight: 18,
                    }}
                  >
                    {note.note}
                  </Text>
                  {renderAttribution(note)}
                </View>
              ))
            ))}
          </View>
        );

      case "documents":
        return (
          <View style={{ marginBottom: 16 }}>
            {documentsLoading && !documentsData ? (
              <ActivityIndicator
                testID="documents-loading"
                size="small"
                color={COLORS.coral}
                style={{ marginVertical: 24 }}
              />
            ) : documentsError && !documentsData ? (
              // A failed load must not read as "no documents yet".
              <ErrorState
                testID="documents-error"
                message={t("health.vetRecord.documentsLoadError")}
                onRetry={() => refetchDocumentsList?.()}
              />
            ) : (() => {
              const allDocs = documentsData?.documents || [];
              // VR-C: group/filter history by canonical category. Untagged rows fall
              // under "other" so every document is reachable from some chip.
              const catOf = (d) =>
                DOC_CATEGORIES.includes(d.category) ? d.category : "other";
              const docs = docCategoryFilter
                ? allDocs.filter((d) => catOf(d) === docCategoryFilter)
                : allDocs;
              return (
                <>
                  {allDocs.length > 0 && (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
                      style={{ marginBottom: 12 }}
                    >
                      {[null, ...DOC_CATEGORIES].map((cat) => {
                        const active = docCategoryFilter === cat;
                        return (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            key={cat ?? "all"}
                            testID={`doc-filter-${cat ?? "all"}`}
                            onPress={() => setDocCategoryFilter(cat)}
                            style={{
                              paddingHorizontal: 12,
                              paddingVertical: 7,
                              borderRadius: 999,
                              backgroundColor: active
                                ? COLORS.coral
                                : MATERIALS.surface,
                              borderWidth: 1.5,
                              borderColor: active
                                ? COLORS.coral
                                : MATERIALS.hairline,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 12,
                                fontWeight: "700",
                                color: active ? "#FFF" : COLORS.warmBrown,
                              }}
                            >
                              {cat
                                ? t(`health.vetRecord.docCategory.${cat}`)
                                : t("health.vetRecord.docFilterAll")}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  )}

                  {docs.length === 0 ? (
                    <EmptyState
                      icon={FileText}
                      title={t("health.vetRecord.documentsEmptyTitle")}
                      description={t("health.vetRecord.documentsEmptyDesc")}
                    />
                  ) : (
                    docs.map((doc) => (
                <TouchableOpacity
                  accessibilityRole="button"
                  key={doc.id}
                  testID="vet-document-row"
                  onPress={() => openDocument(doc)}
                  activeOpacity={0.85}
                  style={{
                    backgroundColor: MATERIALS.surface,
                    borderRadius: 16,
                    padding: 16,
                    marginBottom: 12,
                    borderWidth: 1.5,
                    borderColor: MATERIALS.hairline,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                  }}
                >
                  <View
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      backgroundColor: COLORS.coral + "20",
                      justifyContent: "center",
                      alignItems: "center",
                    }}
                  >
                    <FileText size={18} color={COLORS.coral} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: "600",
                        color: COLORS.warmBrown,
                        marginBottom: 3,
                      }}
                    >
                      {doc.name}
                    </Text>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      {doc.document_date && (
                        <Text
                          style={{
                            fontSize: 11,
                            color: COLORS.mutedBrown,
                          }}
                        >
                          {formatDisplayDate(doc.document_date)}
                        </Text>
                      )}
                      <View
                        style={{
                          backgroundColor: MATERIALS.surfaceSunken,
                          borderRadius: 6,
                          paddingHorizontal: 8,
                          paddingVertical: 2,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 10,
                            fontWeight: "600",
                            color: COLORS.mutedBrown,
                          }}
                        >
                          {doc.category
                            ? t(`health.vetRecord.docCategory.${doc.category}`, {
                                defaultValue: t("health.vetRecord.docCategory.other"),
                              })
                            : doc.document_type ||
                              t("health.vetRecord.docCategory.other")}
                        </Text>
                      </View>
                    </View>
                    {renderAttribution(doc)}
                  </View>
                  {canDeleteRecords ? (
                    <TouchableOpacity accessibilityLabel={t("common.delete")} accessibilityRole="button"
                      testID="delete-document"
                      onPress={() => deleteDocument(doc)}
                      hitSlop={8}
                    >
                      <Trash2 size={18} color={COLORS.mutedBrown} />
                    </TouchableOpacity>
                  ) : null}
                </TouchableOpacity>
                    ))
                  )}
                </>
              );
            })()}
          </View>
        );

      case "photos":
        return (
          <View
            style={{
              backgroundColor: MATERIALS.surface,
              borderRadius: 16,
              padding: 12,
              marginBottom: 16,
              borderWidth: 1.5,
              borderColor: MATERIALS.hairline,
            }}
          >
            {counts.photos === 0 ? (
              <View style={{ padding: 12, alignItems: "center" }}>
                <Text
                  style={{
                    fontSize: 13,
                    color: COLORS.mutedBrown,
                    textAlign: "center",
                  }}
                >
                  {t("health.vetRecord.photosEmpty")}
                </Text>
              </View>
            ) : (
              <PhotoHistory />
            )}
          </View>
        );

      case "cycles":
        return (
          <CycleHistorySection
            species={currentPet?.species}
            cycles={cycles}
            loading={cyclesLoading}
            canEdit={canEditRecords}
            canDelete={canDeleteRecords}
            onEdit={setEditingCycle}
            onAddNote={setAddingNoteCycle}
            onDelete={confirmDeleteCycle}
          />
        );

      default:
        return null;
    }
  };

  return (
    <RefreshableScrollView
      refetch={refetchVetRecord}
      style={{ flex: 1 }}
      contentContainerStyle={{ paddingBottom: bottomClearance + 20 }}
    >
      <View style={{ padding: 16 }}>
        {/* Header */}
        <View style={{ marginBottom: SPACING.xl }}>
          <Text
            style={[
              TYPE.title,
              { color: COLORS.warmBrown, marginBottom: SPACING.xs + 2 },
            ]}
          >
            {t("health.vetRecord.title")}
          </Text>
          <Text style={[TYPE.callout, { color: COLORS.mutedBrown }]}>
            {t("health.vetRecord.subtitle", { pet: currentPet.name })}
          </Text>
        </View>

        {/* Quick Actions */}
        <View
          style={{
            flexDirection: "row",
            gap: 10,
            marginBottom: 24,
          }}
        >
          <PressableScale
            accessibilityRole="button"
            onPress={handleAddRecord}
            style={{
              flex: 1,
              backgroundColor: COLORS.coral,
              borderRadius: RADIUS.control,
              paddingVertical: 14,
              paddingHorizontal: SPACING.lg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: SPACING.sm,
              shadowColor: COLORS.coral,
              shadowOffset: { width: 0, height: 4 },
              shadowOpacity: 0.25,
              shadowRadius: 8,
              elevation: 4,
            }}
          >
            <Plus size={18} color="#FFF" />
            <Text style={[TYPE.callout, { fontWeight: "800", color: "#FFF" }]}>
              {t("health.vetRecord.addRecord")}
            </Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            onPress={handleShare}
            style={{
              flex: 1,
              backgroundColor: MATERIALS.surface,
              borderRadius: RADIUS.control,
              paddingVertical: 14,
              paddingHorizontal: SPACING.lg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: SPACING.sm,
              borderWidth: 1.5,
              borderColor: MATERIALS.hairline,
            }}
          >
            <Share2 size={18} color={COLORS.terracotta} />
            <Text
              style={[
                TYPE.callout,
                { fontWeight: "700", color: COLORS.warmBrown },
              ]}
            >
              {t("health.vetRecord.share")}
            </Text>
          </PressableScale>
        </View>

        {/* AI-2 (night-run 2026-08-18d) + combined entry point: one button for every document path
            — take a photo, choose photo(s), or choose file(s) (AddDocumentModal's own chooser),
            picking several at once drops into a tag-each-one list there. Opens AddDocumentModal,
            which reads the file(s) and proposes records to review. */}
        <PressableScale
          accessibilityRole="button"
          testID="add-document"
          onPress={() => setAddDocVisible(true)}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: SPACING.sm,
            backgroundColor: COLORS.coral + "15",
            borderRadius: RADIUS.control,
            paddingVertical: 14,
            marginBottom: SPACING.lg,
            borderWidth: 1.5,
            borderColor: COLORS.coral,
            borderStyle: "dashed",
          }}
        >
          <Camera size={18} color={COLORS.coral} />
          <Text style={[TYPE.callout, { flexShrink: 1, fontWeight: "800", color: COLORS.coral }]}>
            {t("health.vetRecord.scanUpload")}
          </Text>
        </PressableScale>

        {/* What PawPi has already read and nobody has checked yet (0220). Renders nothing when the list is empty. */}
        <RecordInboxCard petId={currentPet?.id} onApplied={refetchDocuments} />

        {/* The address this dog's clinic can send paperwork to (0221). Absent while receiving is not set up. */}
        <ForwardingAddressCard petId={currentPet?.id} petName={currentPet?.name} />

        {/* Emergency Card entry (ticket 2.51) */}
        <PressableScale
          accessibilityRole="button"
          testID="open-emergency-card"
          onPress={handleEmergencyCard}
          style={{
            backgroundColor: COLORS.coral,
            borderRadius: RADIUS.control,
            paddingVertical: 14,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: SPACING.sm,
            marginBottom: SPACING.lg,
          }}
        >
          <Heart size={18} color="#FFFFFF" />
          <Text style={[TYPE.callout, { flexShrink: 1, fontWeight: "800", color: "#FFFFFF" }]}>
            {t("health.vetRecord.emergencyCard")}
          </Text>
        </PressableScale>

        {/* Vet Summary — surfaced top-level (above the three groups) so "Create Vet
            Summary" is always reachable, even with no upcoming appointment booked.
            Reuses the dashboard card + its VetSummaryModal (unchanged). */}
        <VetSummaryDashboard />

        {/* "Visit <date> summary": what a vet recorded with Vet Voice and put on this record (hidden when none). */}
        <VisitSummariesSection petId={currentPet?.id} />

        {/* ============ GROUP 1 — Medical profile ============ */}
        <SectionHeader
          title={t("health.vetRecord.groupProfile")}
          icon={User}
          section="profile"
        />
        {expandedSections.profile && (
          <View
            style={{
              backgroundColor: MATERIALS.surface,
              borderRadius: 16,
              padding: 18,
              marginBottom: 16,
              borderWidth: 1.5,
              borderColor: MATERIALS.hairline,
            }}
          >
            {!medicalProfileData?.medicalProfile &&
            !medicalProfileData?.pet?.breed &&
            !medicalProfileData?.currentWeight?.weight ? (
              // Empty state
              <View style={{ alignItems: "center", paddingVertical: 20 }}>
                <View
                  style={{
                    width: 64,
                    height: 64,
                    borderRadius: 32,
                    backgroundColor: MATERIALS.surfaceSunken,
                    justifyContent: "center",
                    alignItems: "center",
                    marginBottom: 16,
                  }}
                >
                  <User size={28} color={COLORS.mutedBrown} />
                </View>
                <Text
                  style={{
                    fontSize: 16,
                    fontWeight: "700",
                    color: COLORS.warmBrown,
                    marginBottom: 8,
                    textAlign: "center",
                  }}
                >
                  {t("health.vetRecord.profileEmptyTitle")}
                </Text>
                <Text
                  style={{
                    fontSize: 13,
                    color: COLORS.mutedBrown,
                    textAlign: "center",
                    lineHeight: 19,
                    marginBottom: 20,
                  }}
                >
                  {petT(t, currentPet?.species, "health.vetRecord.profileEmptyDesc")}
                </Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => setShowEditMedicalProfile(true)}
                  style={{
                    backgroundColor: COLORS.coral,
                    borderRadius: 12,
                    paddingVertical: 14,
                    paddingHorizontal: 24,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Plus size={18} color="#FFF" />
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: "700",
                      color: "#FFF",
                    }}
                  >
                    {t("health.vetRecord.profileComplete")}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                {/* Basic Information */}
                {(medicalProfileData?.pet?.breed ||
                  medicalProfileData?.pet?.age_years ||
                  medicalProfileData?.pet?.gender ||
                  medicalProfileData?.pet?.birthday ||
                  medicalProfileData?.currentWeight?.weight) && (
                  <View style={{ marginBottom: 20 }}>
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: "700",
                        color: COLORS.mutedBrown,
                        marginBottom: 10,
                        textTransform: "uppercase",
                        letterSpacing: 0.5,
                      }}
                    >
                      {t("health.vetRecord.sectionBasic")}
                    </Text>
                    {[
                      {
                        label: t("health.vetRecord.fieldBreed"),
                        value: breedLabel(t, medicalProfileData?.pet?.breed),
                      },
                      {
                        label: t("health.vetRecord.fieldAge"),
                        value: formatPetAge(
                          getDisplayAgeParts(medicalProfileData?.pet),
                          t,
                        ),
                      },
                      {
                        label: t("health.vetRecord.fieldSex"),
                        value: medicalProfileData?.pet?.gender,
                      },
                      {
                        label: t("health.vetRecord.fieldBirthday"),
                        value: medicalProfileData?.pet?.birthday
                          ? formatDisplayDate(medicalProfileData.pet.birthday)
                          : null,
                      },
                      {
                        label: t("health.vetRecord.fieldAdoption"),
                        value: medicalProfileData?.pet?.adoption_date
                          ? formatDisplayDate(
                              medicalProfileData.pet.adoption_date,
                            )
                          : null,
                      },
                      {
                        label: t("health.vetRecord.fieldWeight"),
                        value: medicalProfileData?.currentWeight?.weight
                          ? `${decimalToInput(medicalProfileData.currentWeight.weight)} ${normalizeWeightUnit(medicalProfileData.currentWeight.weight_unit) || "lbs"}`
                          : null,
                      },
                    ]
                      .filter((item) => item.value)
                      .map((item, idx) => (
                        <View
                          key={idx}
                          style={{
                            flexDirection: "row",
                            paddingVertical: 10,
                            borderBottomWidth: 1,
                            borderBottomColor: MATERIALS.surfaceSunken,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 13,
                              color: COLORS.mutedBrown,
                              fontWeight: "600",
                              width: 140,
                            }}
                          >
                            {item.label}
                          </Text>
                          <Text
                            style={{
                              fontSize: 13,
                              color: COLORS.warmBrown,
                              flex: 1,
                              fontWeight: "500",
                            }}
                          >
                            {item.value}
                          </Text>
                        </View>
                      ))}
                  </View>
                )}

                {/* Medical Details */}
                {medicalProfileData?.medicalProfile && (
                  <View style={{ marginBottom: 20 }}>
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: "700",
                        color: COLORS.mutedBrown,
                        marginBottom: 10,
                        textTransform: "uppercase",
                        letterSpacing: 0.5,
                      }}
                    >
                      {t("health.vetRecord.sectionMedical")}
                    </Text>
                    {[
                      {
                        label: t("health.vetRecord.fieldSpayNeuter"),
                        value: medicalProfileData.medicalProfile
                          .spayed_neutered_status
                          ? `${spayNeuterLabel(medicalProfileData.medicalProfile.spayed_neutered_status)}${
                              medicalProfileData.medicalProfile
                                .spayed_neutered_date
                                ? ` (${formatDisplayDate(medicalProfileData.medicalProfile.spayed_neutered_date)})`
                                : ""
                            }`
                          : null,
                      },
                      {
                        label: t("health.vetRecord.fieldMicrochip"),
                        value: medicalProfileData.medicalProfile.microchip_id,
                      },
                      {
                        label: t("health.vetRecord.fieldPrimaryVet"),
                        value:
                          medicalProfileData.medicalProfile.primary_vet_name,
                      },
                      {
                        label: t("health.vetRecord.fieldPrimaryClinic"),
                        value:
                          medicalProfileData.medicalProfile.primary_clinic_name,
                      },
                      {
                        label: t("health.vetRecord.fieldVetPhone"),
                        value: medicalProfileData.medicalProfile.vet_phone,
                      },
                      {
                        label: t("health.vetRecord.fieldVetEmail"),
                        value: medicalProfileData.medicalProfile.vet_email,
                      },
                      {
                        label: t("health.vetRecord.fieldEmergencyContact"),
                        value:
                          medicalProfileData.medicalProfile
                            .emergency_contact_name,
                      },
                      {
                        label: t("health.vetRecord.fieldEmergencyPhone"),
                        value:
                          medicalProfileData.medicalProfile
                            .emergency_contact_phone,
                      },
                      {
                        label: t("health.vetRecord.fieldInsurance"),
                        value:
                          medicalProfileData.medicalProfile.insurance_provider,
                      },
                      {
                        label: t("health.vetRecord.fieldPolicy"),
                        value:
                          medicalProfileData.medicalProfile
                            .insurance_policy_number,
                      },
                    ]
                      .filter((item) => item.value)
                      .map((item, idx, arr) => (
                        <View
                          key={idx}
                          style={{
                            flexDirection: "row",
                            paddingVertical: 10,
                            borderBottomWidth: idx === arr.length - 1 ? 0 : 1,
                            borderBottomColor: MATERIALS.surfaceSunken,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 13,
                              color: COLORS.mutedBrown,
                              fontWeight: "600",
                              width: 140,
                            }}
                          >
                            {item.label}
                          </Text>
                          <Text
                            style={{
                              fontSize: 13,
                              color: COLORS.warmBrown,
                              flex: 1,
                              fontWeight: "500",
                            }}
                          >
                            {item.value}
                          </Text>
                        </View>
                      ))}
                  </View>
                )}

                {/* Medical Notes */}
                {medicalProfileData?.medicalProfile?.medical_notes && (
                  <View style={{ marginBottom: 20 }}>
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: "700",
                        color: COLORS.mutedBrown,
                        marginBottom: 10,
                        textTransform: "uppercase",
                        letterSpacing: 0.5,
                      }}
                    >
                      {t("health.vetRecord.sectionNotes")}
                    </Text>
                    <View
                      style={{
                        backgroundColor: MATERIALS.surfaceSunken,
                        borderRadius: 12,
                        padding: 14,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          color: COLORS.warmBrown,
                          lineHeight: 19,
                        }}
                      >
                        {medicalProfileData.medicalProfile.medical_notes}
                      </Text>
                    </View>
                  </View>
                )}

                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => setShowEditMedicalProfile(true)}
                  style={{
                    backgroundColor: MATERIALS.surfaceSunken,
                    borderRadius: 12,
                    paddingVertical: 12,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                  }}
                >
                  <Edit size={16} color={COLORS.terracotta} />
                  <Text
                    style={{
                      flexShrink: 1,
                      fontSize: 13,
                      fontWeight: "700",
                      color: COLORS.terracotta,
                    }}
                  >
                    {t("health.vetRecord.profileEdit")}
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}

        {/* ============ GROUP 2 — Next visit ============ */}
        <SectionHeader
          title={t("health.vetRecord.groupNextVisit")}
          icon={Calendar}
          section="nextVisit"
        />
        {expandedSections.nextVisit && (
          <View style={{ marginBottom: 16 }}>
            {/* The soonest scheduled appointment (one source of truth), or empty state */}
            {upcomingAppointments.length > 0 ? (
              upcomingAppointments.map((appt) => (
              <TouchableOpacity
                key={appt.id}
                testID={`next-visit-${appt.id}`}
                accessibilityRole={appt.provider_id != null ? "button" : undefined}
                disabled={appt.provider_id == null}
                activeOpacity={0.7}
                onPress={() => openAppointment(appt)}
                style={{
                  backgroundColor: MATERIALS.surface,
                  borderRadius: 16,
                  padding: 16,
                  marginBottom: 12,
                  borderWidth: 1.5,
                  borderColor: COLORS.sage,
                }}
              >
                <Text
                  style={{
                    fontSize: 15,
                    fontWeight: "700",
                    color: COLORS.warmBrown,
                    marginBottom: 4,
                  }}
                >
                  {appt.title}
                </Text>
                <Text
                  style={{
                    fontSize: 12,
                    color: COLORS.mutedBrown,
                    marginBottom: 3,
                  }}
                >
                  {t("health.vetRecord.apptAt", {
                    date: formatDisplayDate(appt.appointment_date),
                    // F2: force 24h — same apptAt template as the visits list above.
                    time: formatDisplayTime(appt.appointment_time, false),
                  })}
                </Text>
                {appt.clinic && (
                  <Text style={{ fontSize: 12, color: COLORS.mutedBrown }}>
                    {appt.clinic}
                  </Text>
                )}
                {appt.reason_for_visit && (
                  <Text
                    style={{
                      fontSize: 12,
                      color: COLORS.mutedBrown,
                      fontStyle: "italic",
                      marginTop: 3,
                    }}
                  >
                    {appt.reason_for_visit}
                  </Text>
                )}
                {appt.provider_id != null ? (
                  <Text style={{ fontSize: 12, fontWeight: "700", color: COLORS.terracotta, marginTop: 6 }}>
                    {t("health.vetRecord.nextVisitOpen")}
                  </Text>
                ) : null}
              </TouchableOpacity>
              ))
            ) : (
              <>
                <EmptyState
                  icon={Calendar}
                  title={t("health.vetRecord.nextVisitEmptyTitle")}
                  description={t("health.vetRecord.nextVisitEmptyDesc")}
                />
                {canEditAppointments && (
                  <TouchableOpacity
                    testID="schedule-vet-visit"
                    accessibilityRole="button"
                    onPress={() => setShowScheduleVisit(true)}
                    style={{
                      backgroundColor: MATERIALS.surfaceSunken,
                      borderRadius: 12,
                      paddingVertical: 12,
                      minHeight: 44,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                    }}
                  >
                    <Calendar size={16} color={COLORS.terracotta} />
                    <Text style={{ flexShrink: 1, fontSize: 13, fontWeight: "700", color: COLORS.terracotta }}>
                      {t("health.vetRecord.nextVisitSchedule")}
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            )}
          </View>
        )}

        {/* ============ GROUP 3 — Medical history ============ */}
        <SectionHeader
          title={t("health.vetRecord.groupHistory")}
          icon={ClipboardList}
          section="history"
          count={totalHistoryCount}
        />
        {expandedSections.history && (
          <View style={{ marginBottom: 16 }}>
            {/* Who added, edited and removed what (0176), one tap from the history. */}
            <TouchableOpacity
              testID="open-record-changes"
              onPress={() => setShowChanges(true)}
              accessibilityRole="button"
              hitSlop={6}
              style={{
                flexDirection: "row",
                alignItems: "center",
                alignSelf: "flex-start",
                gap: 6,
                marginBottom: 12,
                minHeight: 32,
              }}
            >
              <History size={15} color={COLORS.terracotta} />
              <Text style={{ fontSize: 13, fontWeight: "700", color: COLORS.terracotta }}>
                {t("health.vetRecord.changes.open")}
              </Text>
            </TouchableOpacity>
            {/* Compact, scrollable segmented sub-nav (like the Quick Check stepper) */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
              style={{ marginBottom: 14 }}
            >
              {historyTabs.map((tabDef) => {
                const Icon = tabDef.icon;
                const isCurrent = activeTab === tabDef.key;
                const c = counts[tabDef.key];
                return (
                  <Pressable
                    key={tabDef.key}
                    testID={`history-tab-${tabDef.key}`}
                    onPress={() => setHistoryTab(tabDef.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isCurrent }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      borderRadius: 999,
                      backgroundColor: isCurrent
                        ? COLORS.coral
                        : MATERIALS.surface,
                      borderWidth: 1.5,
                      borderColor: isCurrent ? COLORS.coral : MATERIALS.hairline,
                    }}
                  >
                    <Icon
                      size={15}
                      color={isCurrent ? "#FFF" : COLORS.mutedBrown}
                    />
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: "700",
                        color: isCurrent ? "#FFF" : COLORS.warmBrown,
                      }}
                    >
                      {t(`health.vetRecord.${tabDef.labelKey}`)}
                    </Text>
                    {c > 0 && (
                      <View
                        style={{
                          minWidth: 18,
                          paddingHorizontal: 5,
                          height: 18,
                          borderRadius: 9,
                          backgroundColor: isCurrent
                            ? "rgba(255,255,255,0.3)"
                            : COLORS.coral + "20",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: "800",
                            color: isCurrent ? "#FFF" : COLORS.coral,
                          }}
                        >
                          {c}
                        </Text>
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>

            {renderHistoryContent()}
          </View>
        )}
      </View>

      {/* Add Record Picker Modal */}
      <SheetModal
        visible={showAddRecordPicker}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowAddRecordPicker(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "transparent" /* dim drawn by SheetModal */,
            justifyContent: "flex-end",
          }}
        >
          <View
            style={{
              backgroundColor: COLORS.cream,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 24,
              paddingBottom: insets.bottom + 24,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 20,
              }}
            >
              <Text
                style={{
                  fontSize: 20,
                  fontWeight: "800",
                  color: COLORS.warmBrown,
                }}
              >
                {t("health.vetRecord.addRecordTitle")}
              </Text>
              <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                onPress={() => setShowAddRecordPicker(false)}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: MATERIALS.surfaceSunken,
                  justifyContent: "center",
                  alignItems: "center",
                }}
              >
                <X size={20} color={COLORS.warmBrown} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={{ maxHeight: 400 }}
              showsVerticalScrollIndicator={false}
            >
              {[
                { key: "medVaccine", labelKey: "recordMedVaccine", icon: Pill },
                {
                  key: "allergyCondition",
                  labelKey: "recordAllergyCondition",
                  icon: AlertTriangle,
                },
                {
                  key: "vetVisitNote",
                  labelKey: "recordVetVisitNote",
                  icon: Stethoscope,
                },
                { key: "surgery", labelKey: "recordSurgery", icon: Scissors },
                { key: "lab", labelKey: "recordLab", icon: FlaskConical },
                { key: "document", labelKey: "scanUpload", icon: Camera },
              ].map((record, idx) => {
                const Icon = record.icon;
                const label = t(`health.vetRecord.${record.labelKey}`);
                return (
                  <TouchableOpacity
                    accessibilityRole="button"
                    key={idx}
                    testID={`add-record-${record.key}`}
                    onPress={() =>
                      handleRecordTypeSelect({ ...record, label })
                    }
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      padding: 16,
                      backgroundColor: MATERIALS.surface,
                      borderRadius: 12,
                      marginBottom: 10,
                      borderWidth: 1,
                      borderColor: MATERIALS.hairline,
                    }}
                  >
                    <View
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 20,
                        backgroundColor: COLORS.coral + "20",
                        justifyContent: "center",
                        alignItems: "center",
                        marginRight: 12,
                      }}
                    >
                      <Icon size={20} color={COLORS.coral} />
                    </View>
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: "600",
                        color: COLORS.warmBrown,
                        flex: 1,
                      }}
                    >
                      {label}
                    </Text>
                    {record.comingSoon && (
                      <View
                        style={{
                          backgroundColor: MATERIALS.surfaceSunken,
                          borderRadius: 999,
                          paddingHorizontal: 10,
                          paddingVertical: 3,
                          borderWidth: 1,
                          borderColor: MATERIALS.hairline,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: "700",
                            color: COLORS.mutedBrown,
                          }}
                        >
                          {t("health.trackerSoon")}
                        </Text>
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </SheetModal>

      {/* Allergy-or-condition chooser (step 2 of the "Allergy or condition" entry). */}
      <SheetModal
        visible={showAllergyConditionChooser}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowAllergyConditionChooser(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "transparent" /* dim drawn by SheetModal */,
            justifyContent: "flex-end",
          }}
        >
          <View
            style={{
              backgroundColor: COLORS.cream,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 24,
              paddingBottom: insets.bottom + 24,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 20,
              }}
            >
              <Text
                style={{
                  flexShrink: 1,
                  fontSize: 20,
                  fontWeight: "800",
                  color: COLORS.warmBrown,
                }}
              >
                {t("health.vetRecord.chooseAllergyOrConditionTitle")}
              </Text>
              <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                onPress={() => setShowAllergyConditionChooser(false)}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: MATERIALS.surfaceSunken,
                  justifyContent: "center",
                  alignItems: "center",
                }}
              >
                <X size={20} color={COLORS.warmBrown} />
              </TouchableOpacity>
            </View>

            {[
              { type: "allergy", labelKey: "recordAllergy", icon: AlertTriangle },
              { type: "condition", labelKey: "recordCondition", icon: Heart },
            ].map((choice) => {
              const Icon = choice.icon;
              return (
                <TouchableOpacity
                  accessibilityRole="button"
                  key={choice.type}
                  onPress={() => handleAllergyConditionChoice(choice.type)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    padding: 16,
                    backgroundColor: MATERIALS.surface,
                    borderRadius: 12,
                    marginBottom: 10,
                    borderWidth: 1,
                    borderColor: MATERIALS.hairline,
                  }}
                >
                  <View
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      backgroundColor: COLORS.coral + "20",
                      justifyContent: "center",
                      alignItems: "center",
                      marginRight: 12,
                    }}
                  >
                    <Icon size={20} color={COLORS.coral} />
                  </View>
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: "600",
                      color: COLORS.warmBrown,
                      flex: 1,
                    }}
                  >
                    {t(`health.vetRecord.${choice.labelKey}`)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </SheetModal>

      {/* Surgery Detail Modal */}
      <SheetModal
        visible={selectedSurgery !== null}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setSelectedSurgery(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "transparent" /* dim drawn by SheetModal */,
            justifyContent: "flex-end",
          }}
        >
          <View
            style={{
              backgroundColor: COLORS.cream,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 24,
              paddingBottom: insets.bottom + 24,
            }}
          >
            {selectedSurgery && (
              <>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 20,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 20,
                      fontWeight: "800",
                      color: COLORS.warmBrown,
                      flex: 1,
                    }}
                  >
                    {selectedSurgery.procedure}
                  </Text>
                  <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    onPress={() => setSelectedSurgery(null)}
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 18,
                      backgroundColor: MATERIALS.surfaceSunken,
                      justifyContent: "center",
                      alignItems: "center",
                    }}
                  >
                    <X size={20} color={COLORS.warmBrown} />
                  </TouchableOpacity>
                </View>

                {[
                  {
                    label: t("health.vetRecord.detailDate"),
                    value: formatDisplayDate(selectedSurgery.surgery_date),
                  },
                  {
                    label: t("health.vetRecord.detailSurgeon"),
                    value: selectedSurgery.surgeon,
                  },
                  {
                    label: t("health.vetRecord.detailClinic"),
                    value: selectedSurgery.clinic,
                  },
                  {
                    label: t("health.vetRecord.detailComplications"),
                    value: selectedSurgery.complications,
                  },
                  {
                    label: t("health.vetRecord.detailRecovery"),
                    value: selectedSurgery.recovery,
                  },
                  {
                    label: t("health.vetRecord.detailNotes"),
                    value: selectedSurgery.notes,
                  },
                ].map(
                  (item, idx) =>
                    item.value && (
                      <View
                        key={idx}
                        style={{
                          marginBottom: 16,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: "700",
                            color: COLORS.mutedBrown,
                            marginBottom: 6,
                            textTransform: "uppercase",
                            letterSpacing: 0.5,
                          }}
                        >
                          {item.label}
                        </Text>
                        <View
                          style={{
                            backgroundColor: MATERIALS.surface,
                            borderRadius: 12,
                            padding: 14,
                            borderWidth: 1,
                            borderColor: MATERIALS.hairline,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 13,
                              color: COLORS.warmBrown,
                              lineHeight: 19,
                            }}
                          >
                            {item.value}
                          </Text>
                        </View>
                      </View>
                    ),
                )}

                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => setSelectedSurgery(null)}
                  style={{
                    backgroundColor: COLORS.coral,
                    borderRadius: 16,
                    paddingVertical: 16,
                    marginTop: 10,
                    alignItems: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: "800",
                      color: "#FFF",
                    }}
                  >
                    {t("health.vetRecord.close")}
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </SheetModal>

      {/* Lab Result Detail Modal */}
      <SheetModal
        visible={selectedLab !== null}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setSelectedLab(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "transparent" /* dim drawn by SheetModal */,
            justifyContent: "flex-end",
          }}
        >
          <View
            style={{
              backgroundColor: COLORS.cream,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 24,
              paddingBottom: insets.bottom + 24,
            }}
          >
            {selectedLab && (
              <>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 20,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 20,
                      fontWeight: "800",
                      color: COLORS.warmBrown,
                      flex: 1,
                    }}
                  >
                    {selectedLab.test_name}
                  </Text>
                  <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    onPress={() => setSelectedLab(null)}
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 18,
                      backgroundColor: MATERIALS.surfaceSunken,
                      justifyContent: "center",
                      alignItems: "center",
                    }}
                  >
                    <X size={20} color={COLORS.warmBrown} />
                  </TouchableOpacity>
                </View>

                {[
                  {
                    label: t("health.vetRecord.detailDate"),
                    value: formatDisplayDate(selectedLab.test_date),
                  },
                  {
                    label: t("health.vetRecord.detailResults"),
                    value: selectedLab.results,
                  },
                  {
                    label: t("health.vetRecord.detailOrderedBy"),
                    value: selectedLab.ordered_by,
                  },
                  {
                    label: t("health.vetRecord.detailNotes"),
                    value: selectedLab.notes,
                  },
                ].map(
                  (item, idx) =>
                    item.value && (
                      <View
                        key={idx}
                        style={{
                          marginBottom: 16,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: "700",
                            color: COLORS.mutedBrown,
                            marginBottom: 6,
                            textTransform: "uppercase",
                            letterSpacing: 0.5,
                          }}
                        >
                          {item.label}
                        </Text>
                        <View
                          style={{
                            backgroundColor: MATERIALS.surface,
                            borderRadius: 12,
                            padding: 14,
                            borderWidth: 1,
                            borderColor: MATERIALS.hairline,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 13,
                              color: COLORS.warmBrown,
                              lineHeight: 19,
                            }}
                          >
                            {item.value}
                          </Text>
                        </View>
                      </View>
                    ),
                )}

                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => setSelectedLab(null)}
                  style={{
                    backgroundColor: COLORS.coral,
                    borderRadius: 16,
                    paddingVertical: 16,
                    marginTop: 10,
                    alignItems: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: "800",
                      color: "#FFF",
                    }}
                  >
                    {t("health.vetRecord.close")}
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </SheetModal>

      {/* Visit (completed/past appointment) Detail Modal — same modal as Health →
          Today's countdown card. Marking complete / deleting inside it invalidates
          the appointments query; we also refresh the summary so the badge count
          stays in sync with the list. */}
      {/* Saves on its own and refreshes ["vet-appointments"], the query the Next visit card reads. */}
      {showScheduleVisit && (
        <VetAppointmentRoutineModal visible onClose={() => setShowScheduleVisit(false)} onSave={() => {}} />
      )}

      <VetAppointmentDetailModal
        visible={selectedAppointment !== null}
        appointment={selectedAppointment}
        onClose={() => setSelectedAppointment(null)}
        onComplete={() =>
          invalidateRecordKeys(["vet-appointments"])
        }
      />

      {/* Edit Medical Profile Modal */}
      {showEditMedicalProfile && (
        <EditMedicalProfileModal
          visible={showEditMedicalProfile}
          onClose={() => setShowEditMedicalProfile(false)}
          petId={currentPet?.id}
          initialData={medicalProfileData}
          onSave={refetchMedicalProfile}
        />
      )}

      {/* Add Document Modal (ticket 2.41) */}
      <AddDocumentModal
        visible={addDocVisible}
        onClose={() => setAddDocVisible(false)}
        petId={currentPet?.id}
        onSaved={refetchDocuments}
      />

      {/* Mounted only while open, so every opening starts with nothing selected and consent off. */}
      {showShareSheet && currentPet ? (
        <ShareWithVetSheet
          pet={currentPet}
          onClose={() => setShowShareSheet(false)}
          onOpenRequests={() => {
            setShowShareSheet(false);
            router.push("/(tabs)/more/data-access");
          }}
        />
      ) : null}

      {/* Add History Entry Modal (ticket 2.42) */}
      <AddVetNoteModal
        visible={addNoteVisible || editingNote !== null}
        note={editingNote}
        onClose={() => {
          setAddNoteVisible(false);
          setEditingNote(null);
        }}
        petId={currentPet?.id}
        onSaved={refetchVetNotes}
      />

      {/* VR-B: allergy / condition / surgery / lab add form (shared modal); also corrects one in place. */}
      <AddVetRecordModal
        visible={vetRecordModalType !== null || editingRecord !== null}
        recordType={editingRecord?.type ?? vetRecordModalType}
        record={editingRecord?.record ?? null}
        petId={currentPet?.id}
        onClose={() => {
          setVetRecordModalType(null);
          setEditingRecord(null);
        }}
        onSaved={() =>
          invalidateRecordKeys([
            "pet-vaccinations",
            "vet-record-allergies",
            "vet-record-conditions",
            "vet-record-surgeries",
            "vet-record-lab-results",
          ])
        }
      />

      {/* VR-B: vaccination / medication reuse the Medications & Care modal. */}
      {medicationModalTab && (
        <MedicationModal
          visible={medicationModalTab !== null}
          initialTab={medicationModalTab}
          petId={currentPet?.id}
          onClose={() => {
            setMedicationModalTab(null);
            invalidateRecordKeys(["pet-vaccinations", "pet-medications"]);
          }}
        />
      )}
      {showChanges && (
        <RecordChangesModal
          visible={showChanges}
          onClose={() => setShowChanges(false)}
          petId={currentPet?.id}
          petName={currentPet?.name}
          // A reverted edit changes the entry itself: re-read every list it can be on.
          onReverted={() =>
            invalidateRecordKeys([
              "pet-vaccinations",
              "pet-medications",
              "pet-medical-profile",
              "vet-record-notes",
              "vet-record-allergies",
              "vet-record-conditions",
              "vet-record-surgeries",
              "vet-record-lab-results",
            ])
          }
        />
      )}

      <EditCycleSheet
        visible={editingCycle !== null}
        cycle={editingCycle}
        species={currentPet?.species}
        onClose={() => setEditingCycle(null)}
      />
      <AddCycleNoteSheet
        visible={addingNoteCycle !== null}
        cycle={addingNoteCycle}
        onClose={() => setAddingNoteCycle(null)}
      />
    </RefreshableScrollView>
  );
}
