import { COLORS } from "@/constants/theme";
import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
} from "react-native";
import { Switch } from "@/components/ui/Switch";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import useFormBaseline from "@/hooks/useFormBaseline";
import useDiscardGuard from "@/hooks/useDiscardGuard";
import { useSafeInsetsOrZero } from "@/hooks/useSheetInsets";
import { X, Plus, Edit3, Trash2, ChevronRight } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { medicalCareTypesFor } from "@/constants/species";
import {
  ROUTINE_TYPES,
  ROUTINE_FREQUENCY,
  MEDICAL_CARE_SUBTYPES,
} from "@/data/routinesData";
import DateField from "@/components/DateField";
import TimeField from "@/components/TimeField";
import { canonicalizeDateValue, formatDisplayDate } from "@/utils/canonicalDateTime";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { CADENCE_OPTIONS_FULL } from "./CadenceFrequencySelector";
import ScheduleBlock, { scheduleFromItem } from "./ScheduleBlock";
import { SheetModal } from "@/components/SheetModal";
import { keyboardFirstBack } from "@/utils/keyboardFirstBack";

// Dose-course (medication / supplement) cadence list = the full ScheduleBlock set, Once included ("just today's
// dose", TestFlight 1.0.7): the dose-course generator fires a Once item's dose times on its Date only.
export const MED_CADENCE_OPTIONS = CADENCE_OPTIONS_FULL;

// A one-time dose has no course to end: picking Once clears "End date" and the field is disabled.
export const applyDoseSchedule = (schedule) =>
  schedule.frequency === ROUTINE_FREQUENCY.ONCE ? { ...schedule, endDate: "" } : schedule;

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

const MEDICAL_CARE_OPTIONS = [
  {
    value: MEDICAL_CARE_SUBTYPES.MEDICATION,
    labelKey: "routinesUi.medicalCare.type.medication",
    icon: "💊",
  },
  { value: MEDICAL_CARE_SUBTYPES.VACCINE, labelKey: "routinesUi.medicalCare.type.vaccine", icon: "💉" },
  {
    value: MEDICAL_CARE_SUBTYPES.FLEA_TICK,
    labelKey: "routinesUi.medicalCare.type.fleaTick",
    icon: "🛡️",
  },
  {
    value: MEDICAL_CARE_SUBTYPES.DEWORMING,
    labelKey: "routinesUi.medicalCare.type.deworming",
    icon: "🪱",
  },
  {
    value: MEDICAL_CARE_SUBTYPES.HEARTWORM,
    labelKey: "routinesUi.medicalCare.type.heartworm",
    icon: "🫀",
  },
  {
    value: MEDICAL_CARE_SUBTYPES.SUPPLEMENT,
    labelKey: "routinesUi.medicalCare.type.supplement",
    icon: "🧪",
  },
  { value: MEDICAL_CARE_SUBTYPES.OTHER, labelKey: "routinesUi.medicalCare.type.other", icon: "📋" },
];

const getSubtypeLabel = (type, t) => {
  const key = MEDICAL_CARE_OPTIONS.find((o) => o.value === type)?.labelKey;
  return key ? t(key) : t("routinesUi.medicalCare.fallbackLabel");
};

const getSubtypeIcon = (type) =>
  MEDICAL_CARE_OPTIONS.find((o) => o.value === type)?.icon || "📋";

// Every repeat an "Other" item can hold. A `datedOnly` one is created by Quick add alone (its items carry a due date),
// so the form offers it only on those items.
const OTHER_REPEATS = [
  { value: ROUTINE_FREQUENCY.DAILY, labelId: "routinesUi.medicalCare.daily" },
  { value: ROUTINE_FREQUENCY.WEEKLY, labelId: "routinesUi.medicalCare.weekly" },
  { value: ROUTINE_FREQUENCY.BIWEEKLY, labelId: "cadenceSelector.labels.biweekly", datedOnly: true },
  { value: ROUTINE_FREQUENCY.MONTHLY, labelId: "routinesUi.medicalCare.monthly" },
  { value: ROUTINE_FREQUENCY.EVERY_3_MONTHS, labelId: "routinesUi.medicalCare.every3Months", datedOnly: true },
  { value: ROUTINE_FREQUENCY.EVERY_6_MONTHS, labelId: "routinesUi.medicalCare.every6Months", datedOnly: true },
  { value: ROUTINE_FREQUENCY.YEARLY, labelId: "routinesUi.medicalCare.yearly", datedOnly: true },
  { value: "one_time", labelId: "routinesUi.medicalCare.oneTime" },
  { value: ROUTINE_FREQUENCY.CUSTOM, labelId: "routinesUi.medicalCare.custom" },
];

const makeItemId = () =>
  `mc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const isDoseCourse = (subtype) =>
  subtype === MEDICAL_CARE_SUBTYPES.MEDICATION ||
  subtype === MEDICAL_CARE_SUBTYPES.SUPPLEMENT;

export const defaultItemFor = (subtype) => {
  const base = {
    id: makeItemId(),
    type: subtype,
    name: "",
    dose: "",
    frequency: ROUTINE_FREQUENCY.DAILY,
    times: ["09:00"],
    startDate: getLocalPostDateString(),
    endDate: "",
    instructions: "",
    reminderEnabled: true,
    timeSensitive: true,
    notes: "",
    lastGiven: "",
    nextDue: "",
    vetClinic: "",
    productName: "",
    repeatInterval: "monthly",
    // Vaccine reminder lead time: "on_due" | "1w" | "2w" | "1m"
    reminderTiming: "1w",
    // Supplement timing mode: "time" | "linked"
    timingMode: "time",
    // Supplement linked meal: "breakfast" | "dinner" | "meal" | "custom"
    linkedMeal: "breakfast",
    // Other: free description
    description: "",
  };

  // Medication / supplement drive the shared ScheduleBlock, so they seed the
  // canonical schedule fields (mirrors defaultSchedule): daily today, empty day
  // chips, 4h interval, on-time lead. Dose times stay in times[]. Other subtypes
  // keep their due-date UIs and the legacy "1w" vaccine lead unchanged.
  if (isDoseCourse(subtype)) {
    return {
      ...base,
      frequency: ROUTINE_FREQUENCY.DAILY,
      startDate: canonicalizeDateValue(new Date()),
      days: [],
      intervalHours: 4,
      reminderTiming: "on_time",
    };
  }
  return base;
};

// "Other" and vaccine items record when their schedule was last saved here (see reminderGenerator):
//   • "Other": missed reminders count from then, and a daily one saved before these could ring stays silent until it
//     has this stamp, so any save of an unstamped one adds it.
//   • vaccine: a "remind me before" moment already over at that save rings on the due day instead. Saving other
//     details must not move a reminder, so only a new or changed schedule is stamped.
//   • medication / supplement: missed doses are listed only from the day the schedule was saved. Past doses are
//     re-derived from the CURRENT schedule, so adding a 20:00 dose to a daily med listed a missed 20:00 dose on every
//     day of the last month. A changed name, dose or note keeps the stamp it has.
const sameList = (a, b) => JSON.stringify(Array.isArray(a) ? a : []) === JSON.stringify(Array.isArray(b) ? b : []);
export const stampSchedule = (item, previous) => {
  const unchanged = (...fields) => !!previous && fields.every((field) => item[field] === previous[field]);
  let keep = true;
  if (isDoseCourse(item.type)) {
    keep =
      unchanged("frequency", "startDate", "endDate", "intervalHours", "preferredTime", "reminderEnabled") &&
      sameList(item.times, previous.times) &&
      sameList(item.days, previous.days);
  } else if (item.type === MEDICAL_CARE_SUBTYPES.OTHER) {
    keep =
      !!item.scheduleSavedAt &&
      unchanged("frequency", "startDate", "reminderEnabled") &&
      item.times?.[0] === previous.times?.[0];
  } else if (item.type === MEDICAL_CARE_SUBTYPES.VACCINE) {
    keep = unchanged("nextDue", "reminderTiming", "reminderEnabled");
  }
  return keep ? item : { ...item, scheduleSavedAt: new Date().toISOString() };
};

// Migrate legacy single-item medical care routine into items array
const itemsFromRoutine = (routine) => {
  if (!routine) return [];
  if (Array.isArray(routine.medicalCareItems)) return routine.medicalCareItems;
  if (routine.medicalCareSubtype) {
    return [
      {
        id: makeItemId(),
        type: routine.medicalCareSubtype,
        name: routine.name || routine.medicationName || "",
        dose: routine.dose || "",
        frequency: routine.frequency || ROUTINE_FREQUENCY.DAILY,
        times: routine.times || ["09:00"],
        startDate: routine.startDate || getLocalPostDateString(),
        endDate: routine.endDate || "",
        instructions: routine.instructions || "",
        reminderEnabled: routine.notificationEnabled ?? true,
        timeSensitive: routine.timeSensitive ?? true,
        notes: routine.notes || "",
        lastGiven: routine.lastGiven || "",
        nextDue: routine.nextDue || "",
        vetClinic: routine.vetClinic || "",
        productName: routine.productName || "",
        repeatInterval: routine.repeatInterval || "monthly",
      },
    ];
  }
  return [];
};

export default function MedicalCareRoutineModal({
  visible,
  onClose,
  onSave,
  editingRoutine,
  // Persists removing one care item of a SAVED routine right away (RoutinesTab.handleDeleteItem).
  onDeleteItem,
  // The active pet's species (0178): care types that don't fit it are not offered (no heartworm for a cat).
  species,
}) {
  const { t } = useTranslation();
  const careTypes = medicalCareTypesFor(species);
  const { bottom: bottomInset } = useSafeInsetsOrZero();
  // step: "list" | "pickType" | "itemForm"
  const [step, setStep] = useState("list");
  const [items, setItems] = useState([]);
  const [editingItem, setEditingItem] = useState(null);

  useEffect(() => {
    if (visible) {
      const initial = itemsFromRoutine(editingRoutine);
      setItems(initial);
      // A brand-new Medical Care routine opens straight on "What type of care?": the empty list with its lone
      // "Add care" button was an extra tap (TestFlight 1.0.7). An existing routine still opens on its list.
      setStep(initial.length === 0 && !editingRoutine ? "pickType" : "list");
      setEditingItem(null);
    }
  }, [visible, editingRoutine]);
  // Android Back / X on an edited care list asks before throwing it away (R2-F-11).
  const isDirty = useFormBaseline(items, { visible, resetKeys: [editingRoutine] });
  const requestClose = useDiscardGuard({ isDirty, onClose });

  const handleAddItem = () => {
    setEditingItem(null);
    setStep("pickType");
  };

  // Closing "What type of care?" goes back to the list, or, when there is nothing on it yet (the new-routine
  // shortcut above), closes the whole flow instead of showing an empty list.
  const leavePickType = () => {
    if (items.length === 0 && !editingRoutine) onClose();
    else setStep("list");
  };
  // Cancelling a care item's form returns to where it came from: the type picker when the list is still empty.
  const leaveItemForm = () => {
    setEditingItem(null);
    setStep(items.length === 0 && !editingRoutine ? "pickType" : "list");
  };

  const handlePickType = (subtype) => {
    setEditingItem(defaultItemFor(subtype));
    setStep("itemForm");
  };

  const handleEditItem = (item) => {
    setEditingItem({ ...item });
    setStep("itemForm");
  };

  const handleDeleteItem = (itemId) => {
    Alert.alert(
      t("medicalCare.deleteItemTitle"),
      t("medicalCare.deleteItemBody"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.delete"),
          style: "destructive",
          // Saved routine → persisted immediately (not on the final Save); the row only leaves once
          // the server agreed, so a failure keeps it visible (the parent shows "Could not save").
          // A new, never-saved routine just drops it locally.
          onPress: async () => {
            if (editingRoutine?.id && onDeleteItem) {
              const result = await onDeleteItem({
                routineId: editingRoutine.id,
                type: ROUTINE_TYPES.MEDICAL_CARE,
                itemId,
              });
              if (!result?.ok || result.status === "deletedRoutine") return;
            }
            setItems((prev) => prev.filter((i) => i.id !== itemId));
          },
        },
      ],
    );
  };

  const handleSaveItem = (item) => {
    const previous = items.find((i) => i.id === item.id);
    const saved = stampSchedule(item, previous);
    if (previous) {
      setItems(items.map((i) => (i.id === item.id ? saved : i)));
    } else {
      setItems([...items, saved]);
    }
    setEditingItem(null);
    setStep("list");
  };

  const handleSaveRoutine = () => {
    if (items.length === 0) {
      Alert.alert(t("medicalCare.noItemsTitle"), t("medicalCare.noItemsBody"));
      return;
    }
    const routine = {
      type: ROUTINE_TYPES.MEDICAL_CARE,
      petId: editingRoutine?.petId ?? null,
      isActive: editingRoutine?.isActive ?? true,
      medicalCareItems: items,
      title: "Medical Care",
      description: `${items.length} care item${items.length > 1 ? "s" : ""}`,
      notificationEnabled: items.some((i) => i.reminderEnabled),
    };
    if (editingRoutine?.id) routine.id = editingRoutine.id;
    // The routines screen closes this sheet once the routine is stored. A failed save leaves it open with
    // everything as typed (closing first threw the person's input away behind the error message).
    onSave(routine);
  };

  // ---------- LIST STEP ----------
  if (step === "list") {
    return (
      <SheetModal visible={visible} animationType="slide" transparent={true} onRequestClose={keyboardFirstBack(requestClose)}>
        <View style={{ flex: 1, backgroundColor: C.cream }}>
          <Header
            title={t("routinesUi.medicalCare.medicalCare")}
            subtitle={t("routinesUi.medicalCare.medicationsVaccinesPreventivesSupplements")}
            onClose={requestClose}
          />

          <ScrollView
            contentContainerStyle={{ padding: 20, paddingBottom: 140 }}
            showsVerticalScrollIndicator={false}
          >
            <View
              style={{
                backgroundColor: "#FEF3C7",
                borderRadius: 12,
                padding: 14,
                marginBottom: 20,
                borderWidth: 1,
                borderColor: "#FDE68A",
              }}
            >
              <Text style={{ fontSize: 13, color: "#92400E", lineHeight: 19 }}>
                {t("routinesUi.medicalCare.followYourVeterinarianSInstructions")}
              </Text>
            </View>

            {items.length === 0 ? (
              <View
                style={{
                  backgroundColor: C.card,
                  borderRadius: 16,
                  padding: 24,
                  borderWidth: 1.5,
                  borderColor: C.peach,
                  alignItems: "center",
                  marginBottom: 20,
                }}
              >
                <Text style={{ fontSize: 32, marginBottom: 8 }}>💊</Text>
                <Text
                  style={{
                    fontSize: 16,
                    fontWeight: "700",
                    color: C.warmBrown,
                    marginBottom: 6,
                    textAlign: "center",
                  }}
                >
                  {t("routinesUi.medicalCare.noMedicalCareItemsYet")}
                </Text>
                <Text
                  style={{
                    fontSize: 14,
                    color: C.mutedBrown,
                    textAlign: "center",
                    lineHeight: 20,
                  }}
                >
                  {t("routinesUi.medicalCare.addMedicationsVaccinesPreventivesOr")}
                </Text>
              </View>
            ) : (
              <View style={{ gap: 12, marginBottom: 20 }}>
                {items.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    onEdit={() => handleEditItem(item)}
                    onDelete={() => handleDeleteItem(item.id)}
                  />
                ))}
              </View>
            )}

            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleAddItem}
              style={{
                backgroundColor: C.card,
                borderRadius: 14,
                paddingVertical: 14,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                borderWidth: 1.5,
                borderColor: C.terracotta,
                borderStyle: "dashed",
              }}
            >
              <Plus size={18} color={C.terracotta} />
              <Text
                style={{
                  fontSize: 15,
                  fontWeight: "700",
                  color: C.terracotta,
                }}
              >
                {t("routinesUi.medicalCare.addCareItem")}
              </Text>
            </TouchableOpacity>
          </ScrollView>

          <View
            style={{
              padding: 20,
              paddingBottom: Math.max(30, bottomInset + 12),
              borderTopWidth: 1,
              borderTopColor: C.peach,
              backgroundColor: C.cream,
            }}
          >
            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleSaveRoutine}
              disabled={items.length === 0}
              style={{
                backgroundColor: items.length === 0 ? C.sand : C.terracotta,
                borderRadius: 14,
                paddingVertical: 16,
                alignItems: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 16,
                  fontWeight: "700",
                  color: items.length === 0 ? C.mutedBrown : "#FFF",
                }}
              >
                {editingRoutine
                ? t("routinesUi.shared.saveChanges")
                : t("routinesUi.shared.createRoutine")}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </SheetModal>
    );
  }

  // ---------- PICK TYPE STEP ----------
  if (step === "pickType") {
    return (
      <SheetModal visible={visible} animationType="slide" transparent={true} onRequestClose={leavePickType}>
        <View
          style={{
            flex: 1,
            backgroundColor: "transparent" /* dim drawn by SheetModal */,
            justifyContent: "flex-end",
          }}
        >
          <View
            style={{
              backgroundColor: C.cream,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              maxHeight: "80%",
            }}
          >
            <Header
              title={t("routinesUi.medicalCare.addCareItem")}
              subtitle={t("routinesUi.medicalCare.whatTypeOfCareDo")}
              onClose={leavePickType}
              compact
            />
            <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 16 + bottomInset }}>
              <View style={{ gap: 12 }}>
                {MEDICAL_CARE_OPTIONS.filter((option) => careTypes.includes(option.value)).map((option) => (
                  <TouchableOpacity
                    accessibilityRole="button"
                    key={option.value}
                    onPress={() => handlePickType(option.value)}
                    style={{
                      backgroundColor: C.card,
                      borderRadius: 16,
                      padding: 16,
                      borderWidth: 1.5,
                      borderColor: C.peach,
                      flexDirection: "row",
                      alignItems: "center",
                    }}
                  >
                    <View
                      style={{
                        width: 48,
                        height: 48,
                        borderRadius: 24,
                        backgroundColor: C.terracotta + "20",
                        justifyContent: "center",
                        alignItems: "center",
                        marginRight: 14,
                      }}
                    >
                      <Text style={{ fontSize: 24 }}>{option.icon}</Text>
                    </View>
                    <Text
                      style={{
                        fontSize: 16,
                        fontWeight: "700",
                        color: C.warmBrown,
                        flex: 1,
                      }}
                    >
                      {t(option.labelKey)}
                    </Text>
                    <ChevronRight size={18} color={C.mutedBrown} />
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </View>
        </View>
      </SheetModal>
    );
  }

  // ---------- ITEM FORM STEP ----------
  return (
    <ItemFormModal
      visible={visible}
      item={editingItem}
      onCancel={leaveItemForm}
      onSave={handleSaveItem}
    />
  );
}

// =========================================================================
// Header
// =========================================================================
function Header({ title, subtitle, onClose, compact }) {
  const { t } = useTranslation();
  const { top: topInset } = useSafeInsetsOrZero();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        padding: 20,
        // The full-window list is edge-to-edge (Android SDK 54 / iOS): clear the status bar.
        paddingTop: compact ? 20 : Math.max(60, topInset + 16),
        borderBottomWidth: 1,
        borderBottomColor: C.peach,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontSize: 20,
            fontWeight: "800",
            color: C.warmBrown,
            marginBottom: 4,
          }}
        >
          {title}
        </Text>
        {!!subtitle && (
          <Text style={{ fontSize: 14, color: C.mutedBrown }}>{subtitle}</Text>
        )}
      </View>
      <TouchableOpacity
        accessibilityLabel={t("common.close")}
        accessibilityRole="button"
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        onPress={onClose}
        style={{
          width: 36,
          height: 36,
          borderRadius: 18,
          backgroundColor: C.sand,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <X size={20} color={C.warmBrown} />
      </TouchableOpacity>
    </View>
  );
}

// =========================================================================
// ItemRow - summary card for one item in the list
// =========================================================================
function ItemRow({ item, onEdit, onDelete }) {
  const { t } = useTranslation();
  const subtitle = buildItemSubtitle(item, t);
  return (
    <View
      style={{
        backgroundColor: C.card,
        borderRadius: 16,
        padding: 14,
        borderWidth: 1.5,
        borderColor: C.peach,
        flexDirection: "row",
        alignItems: "center",
      }}
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          backgroundColor: C.terracotta + "20",
          justifyContent: "center",
          alignItems: "center",
          marginRight: 12,
        }}
      >
        <Text style={{ fontSize: 22 }}>{getSubtypeIcon(item.type)}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text
          style={{ fontSize: 15, fontWeight: "700", color: C.warmBrown }}
          numberOfLines={1}
        >
          {item.name || getSubtypeLabel(item.type, t)}
        </Text>
        <Text
          style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }}
          numberOfLines={2}
        >
          {getSubtypeLabel(item.type, t)}
          {subtitle ? ` · ${subtitle}` : ""}
        </Text>
      </View>
      <TouchableOpacity
        accessibilityLabel={t("common.edit")} accessibilityRole="button"
        onPress={onEdit}
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: C.sand,
          justifyContent: "center",
          alignItems: "center",
          // 40pt + 2pt slop = 44pt targets, 8pt apart (were 34pt, 6pt apart: edit/delete mis-taps).
          marginLeft: 8,
        }}
        hitSlop={2}
      >
        <Edit3 size={16} color={C.mutedBrown} />
      </TouchableOpacity>
      <TouchableOpacity
        accessibilityLabel={t("common.delete")} accessibilityRole="button"
        onPress={onDelete}
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: C.sand,
          justifyContent: "center",
          alignItems: "center",
          // 40pt + 2pt slop = 44pt targets, 8pt apart (were 34pt, 6pt apart: edit/delete mis-taps).
          marginLeft: 8,
        }}
        hitSlop={2}
      >
        <Trash2 size={16} color={C.coral} />
      </TouchableOpacity>
    </View>
  );
}

function buildItemSubtitle(item, t) {
  if (
    item.type === MEDICAL_CARE_SUBTYPES.MEDICATION ||
    item.type === MEDICAL_CARE_SUBTYPES.SUPPLEMENT
  ) {
    const parts = [];
    if (item.dose) parts.push(item.dose);
    if (item.times && item.times.length > 0) parts.push(item.times.join(" · "));
    return parts.join(" · ");
  }
  if (item.type === MEDICAL_CARE_SUBTYPES.VACCINE) {
    if (item.nextDue)
      return t("healthDataUi.ui.nextDue", {
        date: formatDisplayDate(item.nextDue) || item.nextDue,
      });
    if (item.lastGiven)
      return t("healthDataUi.ui.lastGiven", {
        date: formatDisplayDate(item.lastGiven) || item.lastGiven,
      });
    return "";
  }
  // "Other" repeats by `frequency`; its `repeatInterval` is an unused default.
  if (item.type === MEDICAL_CARE_SUBTYPES.OTHER) {
    const repeat = OTHER_REPEATS.find((o) => o.value === item.frequency);
    return repeat ? t(repeat.labelId) : "";
  }
  // preventives
  if (item.repeatInterval) {
    const map = {
      monthly: t("cadenceSelector.labels.monthly"),
      every_3_months: t("cadenceSelector.labels.every3Months"),
      every_6_months: t("cadenceSelector.labels.every6Months"),
      yearly: t("cadenceSelector.labels.yearly"),
    };
    return map[item.repeatInterval] || item.repeatInterval;
  }
  return "";
}

// =========================================================================
// ItemFormModal - form to create/edit one item
// =========================================================================
function ItemFormModal({ visible, item, onCancel, onSave }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(item);

  useEffect(() => {
    setDraft(item);
  }, [item]);
  // Back / X on an edited item asks first (the Cancel button stays an explicit discard).
  const isDirty = useFormBaseline(draft, { visible, resetKeys: [item] });

  if (!draft) return null;
  const set = (patch) => setDraft({ ...draft, ...patch });
  const subtype = draft.type;
  // An "Other" item made by Quick add rings from its due date; one made here has none and rings from its start date.
  const hasDueDate = !!item?.nextDue;
  const otherDateKey = hasDueDate ? "nextDue" : "startDate";

  const handleSubmit = () => {
    if (!draft.name || draft.name.trim() === "") {
      Alert.alert(t("medicalCare.nameRequiredTitle"), t("medicalCare.nameRequiredBody"));
      return;
    }
    // Saved without the surrounding spaces typed around the name (R5-1-12).
    onSave({ ...draft, name: draft.name.trim() });
  };

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onCancel}
      isDirty={isDirty}
      variant="screen"
      backgroundColor={C.cream}
      contentContainerStyle={{ padding: 20, paddingBottom: 24 }}
      header={({ requestClose }) => (
        <>
          <Header
            title={`${getSubtypeIcon(subtype)} ${getSubtypeLabel(subtype, t)}`}
            subtitle={t("routinesUi.medicalCare.careItemDetails")}
            onClose={requestClose}
          />
        </>
      )}
      footer={(
        <>
          <View
            style={{
              padding: 20,
              paddingBottom: 0,
              borderTopWidth: 1,
              borderTopColor: C.peach,
              backgroundColor: C.cream,
              flexDirection: "row",
              gap: 10,
            }}
          >
            <TouchableOpacity
              accessibilityRole="button"
              onPress={onCancel}
              style={{
                flex: 1,
                backgroundColor: C.sand,
                borderRadius: 14,
                paddingVertical: 16,
                alignItems: "center",
              }}
            >
              <Text
                style={{ fontSize: 16, fontWeight: "700", color: C.warmBrown }}
              >
                {t("routinesUi.medicalCare.cancel")}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleSubmit}
              style={{
                flex: 1,
                backgroundColor: C.terracotta,
                borderRadius: 14,
                paddingVertical: 16,
                alignItems: "center",
              }}
            >
              <Text style={{ fontSize: 16, fontWeight: "700", color: "#FFF" }}>
                {t("routinesUi.medicalCare.saveItem")}
              </Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    >
      {/* Safety copy per type */}
      {subtype === MEDICAL_CARE_SUBTYPES.MEDICATION && (
        <SafetyNote>
          {t("routinesUi.medicalCare.followYourVeterinarianSInstructions2")}
        </SafetyNote>
      )}
      {subtype === MEDICAL_CARE_SUBTYPES.VACCINE && (
        <SafetyNote>
          {t("routinesUi.medicalCare.followYourVeterinarianSVaccination")}
        </SafetyNote>
      )}
      {(subtype === MEDICAL_CARE_SUBTYPES.FLEA_TICK ||
        subtype === MEDICAL_CARE_SUBTYPES.DEWORMING ||
        subtype === MEDICAL_CARE_SUBTYPES.HEARTWORM) && (
        <SafetyNote>
          {t("routinesUi.medicalCare.followYourVeterinarianSInstructions3")}
        </SafetyNote>
      )}

      {/* Name field (label varies per type) */}
      <Label>
        {subtype === MEDICAL_CARE_SUBTYPES.MEDICATION
          ? t("routinesUi.medicalCare.nameMedication")
          : subtype === MEDICAL_CARE_SUBTYPES.VACCINE
            ? t("routinesUi.medicalCare.nameVaccine")
            : subtype === MEDICAL_CARE_SUBTYPES.SUPPLEMENT
              ? t("routinesUi.medicalCare.nameSupplement")
              : subtype === MEDICAL_CARE_SUBTYPES.OTHER
                ? t("routinesUi.medicalCare.nameOther")
                : t("routinesUi.medicalCare.nameProduct")}
      </Label>
      <Input
        value={draft.name}
        onChangeText={(v) => set({ name: v })}
        placeholder={
          subtype === MEDICAL_CARE_SUBTYPES.MEDICATION
            ? t("routinesUi.medicalCare.exampleApoquel")
            : subtype === MEDICAL_CARE_SUBTYPES.VACCINE
              ? t("routinesUi.medicalCare.exampleRabies")
              : subtype === MEDICAL_CARE_SUBTYPES.SUPPLEMENT
                ? t("routinesUi.medicalCare.exampleOmega")
                : subtype === MEDICAL_CARE_SUBTYPES.OTHER
                  ? t("routinesUi.medicalCare.exampleEarCleaning")
                  : t("routinesUi.medicalCare.exampleBravecto")
        }
      />

      {/* =========================== MEDICATION =========================== */}
      {subtype === MEDICAL_CARE_SUBTYPES.MEDICATION && (
        <>
          <Label>{t("routinesUi.medicalCare.dose")}</Label>
          <Input
            value={draft.dose}
            onChangeText={(v) => set({ dose: v })}
            placeholder={t("routinesUi.medicalCare.example1Tablet")}
          />

          {/* Schedule — shared ScheduleBlock owns Date / Frequency / day
              chips / interval / Early reminder. hideTime: dose times stay
              in the multi-add Time(s) field below (DoseTimes). */}
          <ScheduleBlock
            value={scheduleFromItem(draft)}
            onChange={(schedule) => set(applyDoseSchedule(schedule))}
            hideTime
            cadenceOptions={MED_CADENCE_OPTIONS}
            color={C.terracotta}
            style={{ marginBottom: 16 }}
          />

          <DoseTimes draft={draft} set={set} />

          {/* Stacked (not Row/Half) so the inline calendar has full width.
              Dose-course honors item.endDate to bound the course. */}
          <Label small>{t("routinesUi.medicalCare.endDateOptional")}</Label>
          <View style={{ marginBottom: 10 }}>
            <DateField
              value={draft.frequency === ROUTINE_FREQUENCY.ONCE ? "" : draft.endDate}
              onChange={(v) => set({ endDate: v })}
              disabled={draft.frequency === ROUTINE_FREQUENCY.ONCE}
              testID="medication-end-date"
            />
          </View>

          <Label>{t("routinesUi.medicalCare.instructionsOptional")}</Label>
          <Input
            value={draft.instructions}
            onChangeText={(v) => set({ instructions: v })}
            placeholder={t("routinesUi.medicalCare.exampleGiveWithFood")}
            multiline
          />
        </>
      )}

      {/* =========================== VACCINE =========================== */}
      {subtype === MEDICAL_CARE_SUBTYPES.VACCINE && (
        <>
          <Label>{t("routinesUi.medicalCare.lastGivenDateOptional")}</Label>
          <View style={{ marginBottom: 10 }}>
            <DateField
              value={draft.lastGiven}
              onChange={(v) => set({ lastGiven: v })}
              maximumDate={new Date()}
            />
          </View>

          <Label>{t("routinesUi.medicalCare.nextDueDate")}</Label>
          <View style={{ marginBottom: 10 }}>
            <DateField
              value={draft.nextDue}
              onChange={(v) => set({ nextDue: v })}
            />
          </View>

          <Label>{t("routinesUi.medicalCare.vetClinicOptional")}</Label>
          <Input
            value={draft.vetClinic}
            onChangeText={(v) => set({ vetClinic: v })}
            placeholder={t("routinesUi.medicalCare.veterinarianOrClinicName")}
          />

          <Label>{t("routinesUi.medicalCare.reminderTiming")}</Label>
          <View style={{ gap: 8, marginBottom: 20 }}>
            {[
              { value: "on_due", label: t("routinesUi.medicalCare.onDueDate") },
              { value: "1w", label: t("routinesUi.medicalCare.1WeekBefore") },
              { value: "2w", label: t("routinesUi.medicalCare.2WeeksBefore") },
              { value: "1m", label: t("routinesUi.medicalCare.1MonthBefore") },
            ].map((option) => (
              <ChoiceRow
                key={option.value}
                selected={draft.reminderTiming === option.value}
                label={option.label}
                onPress={() => set({ reminderTiming: option.value })}
              />
            ))}
          </View>
        </>
      )}

      {/* =========================== PREVENTIVES =========================== */}
      {(subtype === MEDICAL_CARE_SUBTYPES.FLEA_TICK ||
        subtype === MEDICAL_CARE_SUBTYPES.DEWORMING ||
        subtype === MEDICAL_CARE_SUBTYPES.HEARTWORM) && (
        <>
          <Label>{t("routinesUi.medicalCare.lastGivenDate")}</Label>
          <View style={{ marginBottom: 10 }}>
            <DateField
              value={draft.lastGiven}
              onChange={(v) => set({ lastGiven: v })}
              maximumDate={new Date()}
            />
          </View>

          <Label>{t("routinesUi.medicalCare.repeatInterval")}</Label>
          <View style={{ gap: 8, marginBottom: 20 }}>
            {[
              { value: "monthly", label: t("routinesUi.medicalCare.monthly") },
              { value: "every_3_months", label: t("routinesUi.medicalCare.every3Months") },
              { value: "every_6_months", label: t("routinesUi.medicalCare.every6Months") },
              { value: "yearly", label: t("routinesUi.medicalCare.yearly") },
              { value: "custom", label: t("routinesUi.medicalCare.custom") },
            ].map((option) => (
              <ChoiceRow
                key={option.value}
                selected={draft.repeatInterval === option.value}
                label={option.label}
                onPress={() => set({ repeatInterval: option.value })}
              />
            ))}
          </View>

          <Label>{t("routinesUi.medicalCare.nextDueDate")}</Label>
          <View style={{ marginBottom: 10 }}>
            <DateField
              value={draft.nextDue}
              onChange={(v) => set({ nextDue: v })}
            />
          </View>
        </>
      )}

      {/* =========================== SUPPLEMENT =========================== */}
      {subtype === MEDICAL_CARE_SUBTYPES.SUPPLEMENT && (
        <>
          <Label>{t("routinesUi.medicalCare.amountDose")}</Label>
          <Input
            value={draft.dose}
            onChangeText={(v) => set({ dose: v })}
            placeholder={t("routinesUi.medicalCare.example1Chew")}
          />

          {/* Schedule — shared ScheduleBlock (hideTime); dose times stay in
              the When-to-give controls below. */}
          <ScheduleBlock
            value={scheduleFromItem(draft)}
            onChange={(schedule) => set(schedule)}
            hideTime
            cadenceOptions={MED_CADENCE_OPTIONS}
            color={C.terracotta}
            style={{ marginBottom: 16 }}
          />

          <Label>{t("routinesUi.medicalCare.whenToGive")}</Label>
          <View
            style={{ flexDirection: "row", gap: 8, marginBottom: 12 }}
          >
            <SegmentBtn
              selected={draft.timingMode === "linked"}
              label={t("routinesUi.medicalCare.linkedToMeal")}
              onPress={() => set({ timingMode: "linked" })}
            />
            <SegmentBtn
              selected={draft.timingMode === "time"}
              label={t("routinesUi.medicalCare.customTime")}
              onPress={() => set({ timingMode: "time" })}
            />
          </View>

          {draft.timingMode === "linked" ? (
            <View style={{ gap: 8, marginBottom: 20 }}>
              {[
                { value: "breakfast", label: t("routinesUi.medicalCare.withBreakfast") },
                { value: "dinner", label: t("routinesUi.medicalCare.withDinner") },
                { value: "meal", label: t("routinesUi.medicalCare.withMeal") },
                { value: "custom", label: t("routinesUi.medicalCare.customTime") },
              ].map((option) => (
                <ChoiceRow
                  key={option.value}
                  selected={draft.linkedMeal === option.value}
                  label={option.label}
                  onPress={() => {
                    if (option.value === "custom") {
                      set({
                        linkedMeal: option.value,
                        timingMode: "time",
                      });
                    } else {
                      set({ linkedMeal: option.value });
                    }
                  }}
                />
              ))}
            </View>
          ) : (
            <DoseTimes draft={draft} set={set} />
          )}

          <Label>{t("routinesUi.medicalCare.instructionsOptional")}</Label>
          <Input
            value={draft.instructions}
            onChangeText={(v) => set({ instructions: v })}
            placeholder={t("routinesUi.medicalCare.exampleGiveWithFood")}
            multiline
          />
        </>
      )}

      {/* =========================== OTHER =========================== */}
      {subtype === MEDICAL_CARE_SUBTYPES.OTHER && (
        <>
          <Label>{t("routinesUi.medicalCare.description")}</Label>
          <Input
            value={draft.description}
            onChangeText={(v) => set({ description: v })}
            placeholder={t("routinesUi.medicalCare.whatKindOfCareIs")}
            multiline
          />

          <Label>{t("routinesUi.medicalCare.frequency")}</Label>
          <View style={{ gap: 8, marginBottom: 20 }}>
            {OTHER_REPEATS.filter((o) => hasDueDate || !o.datedOnly).map((option) => (
              <ChoiceRow
                key={option.value}
                selected={draft.frequency === option.value}
                label={t(option.labelId)}
                onPress={() => set({ frequency: option.value })}
              />
            ))}
          </View>

          {/* Stacked (not Row/Half) so the inline pickers have full width */}
          <Label small>{t("routinesUi.medicalCare.date")}</Label>
          <View style={{ marginBottom: 10 }}>
            <DateField
              value={draft[otherDateKey]}
              onChange={(v) => set({ [otherDateKey]: v })}
            />
          </View>
          <Label small>{t("routinesUi.medicalCare.time")}</Label>
          <View style={{ marginBottom: 10 }}>
            <TimeField
              value={draft.times?.[0] || ""}
              onChange={(v) => set({ times: [v] })}
            />
          </View>
        </>
      )}

      {/* Reminder + time-sensitive toggles (all types) */}
      <View
        style={{
          backgroundColor: C.card,
          borderRadius: 16,
          padding: 16,
          borderWidth: 1,
          borderColor: C.peach,
          marginBottom: 16,
        }}
      >
        <ToggleRow
          label={t("routinesUi.medicalCare.reminderEnabled")}
          value={draft.reminderEnabled}
          onValueChange={(v) => set({ reminderEnabled: v })}
          color={C.sage}
        />
        <View style={{ height: 14 }} />
        <ToggleRow
          label={t("routinesUi.medicalCare.timeSensitive")}
          value={draft.timeSensitive}
          onValueChange={(v) => set({ timeSensitive: v })}
          color={C.coral}
        />
      </View>

      <Label>{t("routinesUi.medicalCare.notesOptional")}</Label>
      <Input
        value={draft.notes}
        onChangeText={(v) => set({ notes: v })}
        placeholder={t("routinesUi.medicalCare.additionalNotes")}
        multiline
      />
    </KeyboardSafeSheet>
  );
}

// =========================================================================
// Small shared form pieces
// =========================================================================
function Label({ children, small }) {
  return (
    <Text
      style={{
        fontSize: small ? 13 : 15,
        fontWeight: small ? "600" : "700",
        color: small ? C.mutedBrown : C.warmBrown,
        marginBottom: small ? 8 : 12,
      }}
    >
      {children}
    </Text>
  );
}

function Input(props) {
  return (
    <TextInput
      placeholderTextColor={C.mutedBrown}
      {...props}
      style={{
        backgroundColor: C.card,
        borderRadius: 12,
        padding: 12,
        fontSize: 15,
        color: C.warmBrown,
        borderWidth: 1,
        borderColor: C.peach,
        marginBottom: props.multiline ? 20 : 10,
        textAlignVertical: props.multiline ? "top" : "auto",
        minHeight: props.multiline ? 70 : 44,
      }}
    />
  );
}

function ChoiceRow({ selected, label, onPress }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={{
        backgroundColor: selected ? C.terracotta + "20" : C.card,
        borderRadius: 12,
        padding: 14,
        borderWidth: 1.5,
        borderColor: selected ? C.terracotta : C.peach,
      }}
    >
      <Text
        style={{
          fontSize: 15,
          fontWeight: selected ? "700" : "600",
          color: selected ? C.terracotta : C.warmBrown,
        }}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function SafetyNote({ children }) {
  return (
    <View
      style={{
        backgroundColor: "#FEF3C7",
        borderRadius: 12,
        padding: 14,
        marginBottom: 20,
        borderWidth: 1,
        borderColor: "#FDE68A",
      }}
    >
      <Text style={{ fontSize: 13, color: "#92400E", lineHeight: 19 }}>
        ⚠️ {children}
      </Text>
    </View>
  );
}

function SegmentBtn({ selected, label, onPress }) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={{
        flex: 1,
        backgroundColor: selected ? C.terracotta : C.card,
        borderRadius: 12,
        paddingVertical: 12,
        alignItems: "center",
        borderWidth: 1.5,
        borderColor: selected ? C.terracotta : C.peach,
      }}
    >
      <Text
        style={{
          fontSize: 14,
          fontWeight: "700",
          color: selected ? "#FFF" : C.warmBrown,
        }}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

// Dose-time editor for medication / supplement. The generator's emitDoseDay
// iterates times[] per cadence day, so each entry is a separate daily dose.
// HOURLY collapses to a SINGLE start-time anchor (multi-dose is meaningless when
// firing every N hours) — its value feeds medicalCareHourlyAnchorTime via
// preferredTime; every other cadence offers an add/remove list.
function DoseTimes({ draft, set }) {
  const { t } = useTranslation();
  if (draft.frequency === ROUTINE_FREQUENCY.HOURLY) {
    const anchor = draft.preferredTime || draft.times?.[0] || "09:00";
    return (
      <>
        <Label>{t("routinesUi.medicalCare.startTime")}</Label>
        <View style={{ marginBottom: 16 }}>
          <TimeField
            value={anchor}
            onChange={(v) => set({ preferredTime: v, times: [v] })}
          />
        </View>
      </>
    );
  }

  const times = Array.isArray(draft.times) ? draft.times : [];
  return (
    <>
      <Label>{t("routinesUi.medicalCare.timeS")}</Label>
      {times.map((time, index) => (
        <View
          key={index}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            marginBottom: 10,
          }}
        >
          <View style={{ flex: 1 }}>
            <TimeField
              value={time}
              onChange={(next) => {
                const updated = [...times];
                updated[index] = next;
                set({ times: updated });
              }}
            />
          </View>
          {times.length > 1 && (
            <TouchableOpacity
              accessibilityLabel={t("common.delete")} accessibilityRole="button"
              onPress={() => set({ times: times.filter((_, i) => i !== index) })}
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                backgroundColor: C.sand,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <Trash2 size={16} color={C.coral} />
            </TouchableOpacity>
          )}
        </View>
      ))}
      <TouchableOpacity
        accessibilityRole="button"
        onPress={() => set({ times: [...times, "12:00"] })}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          paddingVertical: 12,
          marginBottom: 10,
          borderRadius: 12,
          borderWidth: 1.5,
          borderColor: C.terracotta,
          borderStyle: "dashed",
        }}
      >
        <Plus size={16} color={C.terracotta} />
        <Text style={{ flexShrink: 1, fontSize: 14, fontWeight: "700", color: C.terracotta }}>
          {t("routinesUi.medicalCare.addAnotherTime")}
        </Text>
      </TouchableOpacity>
    </>
  );
}

function ToggleRow({ label, value, onValueChange, color }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      <Text style={{ flexShrink: 1, fontSize: 15, fontWeight: "600", color: C.warmBrown }}>
        {label}
      </Text>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: C.sand, true: color + "60" }}
        thumbColor={value ? color : C.peach}
      />
    </View>
  );
}
