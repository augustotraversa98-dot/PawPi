import React, { useState, useMemo } from "react";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { goBackOr } from "@/utils/navigationBack";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Globe, Lock, Check, X, Search } from "lucide-react-native";
import DateField from "@/components/DateField";
import TimeField from "@/components/TimeField";
import WalkMapPicker from "@/components/SocialWalks/WalkMapPicker";
import { useCreateSocialWalk } from "@/hooks/useSocialWalks";
import { useCurrentPet } from "@/hooks/usePetProfile";
import useSingleFlight from "@/hooks/useSingleFlight";
import { useSearch, useDebouncedValue } from "@/hooks/useSearch";
import { visibilityForToggle, isValidCoord } from "@/utils/walkBuddies";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { combineDateTimeToISO } from "@/utils/canonicalDateTime";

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

function combineDateTime(dateStr, timeStr) {
  // canonical "YYYY-MM-DD" + "HH:MM" → local Date → ISO. Returns null if incomplete.
  return combineDateTimeToISO(dateStr, timeStr);
}

export default function CreateWalkPage() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { data: currentPet } = useCurrentPet();
  const createMutation = useCreateSocialWalk();

  const [walkName, setWalkName] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [coord, setCoord] = useState(null);
  const [locationName, setLocationName] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [notes, setNotes] = useState("");

  // Invitee picker (private only) — reuses owner search (2.25).
  const [inviteQuery, setInviteQuery] = useState("");
  const debouncedQuery = useDebouncedValue(inviteQuery, 300);
  const { data: searchResults, isFetching: searching } = useSearch(debouncedQuery);
  const [invitees, setInvitees] = useState([]); // [{ id, username }]

  const scheduledAt = useMemo(() => combineDateTime(date, time), [date, time]);
  const hasPin = coord && isValidCoord(coord.lat, coord.lng);
  // Today with an earlier hour passed the date picker's minimum and created a walk in the past.
  const isPast = !!scheduledAt && new Date(scheduledAt).getTime() <= Date.now();
  const canSubmit =
    !!currentPet?.id &&
    walkName.trim().length > 0 &&
    !!scheduledAt &&
    !isPast &&
    (isPublic ? hasPin : true) &&
    !createMutation.isPending;

  const toggleInvitee = (owner) => {
    setInvitees((prev) =>
      prev.some((i) => i.id === owner.id)
        ? prev.filter((i) => i.id !== owner.id)
        : [...prev, { id: owner.id, username: owner.username }],
    );
  };

  // One request at a time: `disabled={isPending}` lands a render after the first tap, so a quick double tap created the walk twice.
  // The hook's own onError still shows the alert.
  const singleFlight = useSingleFlight();
  const handleCreate = () => {
    if (!canSubmit) return;
    const visibility = visibilityForToggle(isPublic);
    singleFlight(() => createMutation.mutateAsync(
      {
        petId: currentPet.id,
        walkName: walkName.trim(),
        scheduledAt,
        visibility,
        lat: hasPin ? coord.lat : null,
        lng: hasPin ? coord.lng : null,
        locationName: locationName.trim() || null,
        meetingArea: locationName.trim() || null,
        notesForGuests: notes.trim() || null,
        inviteUserIds: isPublic ? [] : invitees.map((i) => i.id),
      },
      {
        onSuccess: () => goBackOr(router, "/nearby-walks"),
      },
    ).catch(() => {}));
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.cream, paddingTop: insets.top }}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 20,
          paddingVertical: 16,
          borderBottomWidth: 1,
          borderBottomColor: C.peach,
        }}
      >
        <TouchableOpacity accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          testID="create-walk-back"
          onPress={() => goBackOr(router, "/nearby-walks")}
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            backgroundColor: C.sand,
            justifyContent: "center",
            alignItems: "center",
            marginRight: 12,
          }}
        >
          <ArrowLeft size={18} color={C.warmBrown} />
        </TouchableOpacity>
        <Text style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown }}>
          {t("createWalk.title")}
        </Text>
      </View>

      <KeyboardAwareScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40 }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Walk name */}
        <Text style={styles.label}>{t("createWalk.walkNameLabel")}</Text>
        <TextInput
          accessibilityLabel={t("createWalk.walkNameLabel")}
          testID="walk-name-input"
          value={walkName}
          onChangeText={setWalkName}
          maxLength={80}
          returnKeyType="next"
          placeholder={t("createWalk.walkNamePlaceholder")}
          placeholderTextColor={C.mutedBrown + "80"}
          style={styles.input}
        />

        {/* Date + time */}
        <View style={{ flexDirection: "row", gap: 12, marginTop: 16 }}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>{t("createWalk.dateLabel")}</Text>
            <DateField value={date} onChange={setDate} minimumDate={new Date()} testID="walk-date" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>{t("createWalk.timeLabel")}</Text>
            <TimeField value={time} onChange={setTime} testID="walk-time" />
          </View>
        </View>
        {isPast ? (
          <Text testID="walk-time-past" style={{ fontSize: 12, color: C.terracotta, marginTop: 6 }}>
            {t("createWalk.pastTime")}
          </Text>
        ) : null}

        {/* Public / Private toggle */}
        <Text style={[styles.label, { marginTop: 20 }]}>{t("createWalk.whoCanJoinLabel")}</Text>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <TouchableOpacity
            testID="toggle-public"
            accessibilityRole="radio"
            accessibilityState={{ selected: isPublic, checked: isPublic }}
            onPress={() => setIsPublic(true)}
            style={[styles.toggle, isPublic && styles.toggleActive]}
          >
            <Globe size={16} color={isPublic ? "#FFF" : C.warmBrown} />
            <Text style={[styles.toggleText, isPublic && styles.toggleTextActive]}>
              {t("createWalk.publicLabel")}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="toggle-private"
            accessibilityRole="radio"
            accessibilityState={{ selected: !isPublic, checked: !isPublic }}
            onPress={() => setIsPublic(false)}
            style={[styles.toggle, !isPublic && styles.toggleActive]}
          >
            <Lock size={16} color={!isPublic ? "#FFF" : C.warmBrown} />
            <Text style={[styles.toggleText, !isPublic && styles.toggleTextActive]}>
              {t("createWalk.privateLabel")}
            </Text>
          </TouchableOpacity>
        </View>
        <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 6 }}>
          {isPublic
            ? t("createWalk.publicHint")
            : t("createWalk.privateHint")}
        </Text>

        {/* Map picker */}
        <Text style={[styles.label, { marginTop: 20 }]}>{t("createWalk.meetingPointLabel")}</Text>
        <WalkMapPicker coord={coord} onPick={setCoord} />
        <TextInput
          accessibilityLabel={t("createWalk.meetingPointLabel")}
          testID="location-name-input"
          value={locationName}
          onChangeText={setLocationName}
          placeholder={t("createWalk.meetingPointPlaceholder")}
          placeholderTextColor={C.mutedBrown + "80"}
          style={[styles.input, { marginTop: 10 }]}
        />

        {/* Invitees (private only) */}
        {!isPublic && (
          <View style={{ marginTop: 20 }}>
            <Text style={styles.label}>{t("createWalk.invitePeopleLabel")}</Text>
            <View style={styles.searchRow}>
              <Search size={16} color={C.mutedBrown} />
              <TextInput
                accessibilityLabel={t("createWalk.searchPlaceholder")}
                testID="invite-search-input"
                value={inviteQuery}
                onChangeText={setInviteQuery}
                placeholder={t("createWalk.searchPlaceholder")}
                placeholderTextColor={C.mutedBrown + "80"}
                style={{ flex: 1, fontSize: 15, color: C.warmBrown }}
              />
              {searching && <ActivityIndicator size="small" color={C.sage} />}
            </View>

            {invitees.length > 0 && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                {invitees.map((i) => (
                  <TouchableOpacity
                    accessibilityRole="button"
                    key={i.id}
                    testID={`invitee-chip-${i.id}`}
                    onPress={() => toggleInvitee(i)}
                    style={styles.chip}
                  >
                    <Text style={styles.chipText}>@{i.username}</Text>
                    <X size={12} color={C.terracotta} />
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {searchResults?.owners?.map((owner) => {
              const selected = invitees.some((i) => i.id === owner.id);
              return (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  key={owner.id}
                  testID={`invite-result-${owner.id}`}
                  onPress={() => toggleInvitee(owner)}
                  style={styles.resultRow}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14, fontWeight: "700", color: C.warmBrown }}>
                      @{owner.username}
                    </Text>
                    {owner.full_name ? (
                      <Text style={{ fontSize: 12, color: C.mutedBrown }}>
                        {owner.full_name}
                      </Text>
                    ) : null}
                  </View>
                  {selected && <Check size={18} color={C.sage} />}
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Notes */}
        <Text style={[styles.label, { marginTop: 20 }]}>{t("createWalk.notesLabel")}</Text>
        <TextInput
          accessibilityLabel={t("createWalk.notesLabel")}
          testID="walk-notes-input"
          value={notes}
          onChangeText={setNotes}
          placeholder={t("createWalk.notesPlaceholder")}
          placeholderTextColor={C.mutedBrown + "80"}
          multiline
          style={[styles.input, { minHeight: 70, textAlignVertical: "top" }]}
        />

        {/* Submit */}
        <TouchableOpacity
          testID="create-walk-submit"
          accessibilityRole="button"
          accessibilityState={{ disabled: !canSubmit, busy: createMutation.isPending }}
          onPress={handleCreate}
          disabled={!canSubmit}
          style={{
            backgroundColor: canSubmit ? C.coral : C.sand,
            borderRadius: 16,
            paddingVertical: 16,
            alignItems: "center",
            marginTop: 28,
            opacity: canSubmit ? 1 : 0.6,
          }}
        >
          {createMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <Text
              style={{
                fontSize: 16,
                fontWeight: "800",
                color: canSubmit ? "#FFF" : C.mutedBrown,
              }}
            >
              {t("createWalk.createButton")}
            </Text>
          )}
        </TouchableOpacity>
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = {
  label: {
    fontSize: 14,
    fontWeight: "700",
    color: C.warmBrown,
    marginBottom: 8,
  },
  input: {
    backgroundColor: C.card,
    borderRadius: 12,
    padding: 14,
    fontSize: 15,
    color: C.warmBrown,
    borderWidth: 1,
    borderColor: C.peach,
  },
  toggle: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: C.card,
    borderRadius: 14,
    paddingVertical: 14,
    borderWidth: 1.5,
    borderColor: C.peach,
  },
  toggleActive: {
    backgroundColor: C.sage,
    borderColor: C.sage,
  },
  toggleText: { fontSize: 15, fontWeight: "700", color: C.warmBrown },
  toggleTextActive: { color: "#FFF" },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: C.card,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: C.peach,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: C.peach,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipText: { fontSize: 13, fontWeight: "700", color: C.terracotta },
  resultRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: C.card,
    borderRadius: 12,
    padding: 12,
    marginTop: 8,
    borderWidth: 1,
    borderColor: C.peach,
  },
};

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
