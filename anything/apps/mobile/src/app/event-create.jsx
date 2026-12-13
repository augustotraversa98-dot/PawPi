import React, { useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Alert,
  ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  BLUR,
} from "@/constants/theme";
import { GlassSurface, PressableScale } from "@/components/ui";
import DateField from "@/components/DateField";
import TimeField from "@/components/TimeField";
import LocationField from "@/components/Map/LocationField";
import { useCreateEvent, useEvent, useUpdateEvent } from "@/hooks/useEvents";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { combineDateTimeToISO, toCanonicalDate, toCanonicalTime } from "@/utils/canonicalDateTime";
import { parseWholeNumber } from "@/utils/decimal";
import ScreenErrorBoundary from "@/components/ScreenErrorBoundary";
import useRouteDiscardGuard from "@/hooks/useRouteDiscardGuard";

// Create (or, with ?id=, edit) an event / meetup (ticket 2.74). Title + description + date/time (canonical DateField/
// TimeField) + location via the 2.68 LocationField (Apple map) + optional capacity. The host is the
// caller (server-side). Real data only.
// A render error here shows a friendly "Something went wrong" (Try again / Back), never a crash
// (night run 2026-12-02, PR 1).
export default function EventCreateScreen() {
  return (
    <ScreenErrorBoundary testID="event-create-screen-error">
      <EventCreateContent />
    </ScreenErrorBoundary>
  );
}

// With ?id= this is the organizer's "Edit event" (iOS build 50: a juntada could not be edited): the
// same form, filled with the event, saved with PATCH. The form mounts once the event is loaded so the
// date, time and map pin start from it.
function EventCreateContent() {
  const { id } = useLocalSearchParams();
  const eventId = (Array.isArray(id) ? id[0] : id) || null;
  const { data, isLoading } = useEvent(eventId);
  if (eventId && (isLoading || !data)) {
    return (
      <View style={{ flex: 1, backgroundColor: COLORS.cream, justifyContent: "center" }}>
        <ActivityIndicator testID="event-edit-loading" color={COLORS.coral} />
      </View>
    );
  }
  return <EventForm eventId={eventId} initial={eventId ? data?.event ?? null : null} />;
}

function initialValues(e) {
  if (!e) return { title: "", description: "", date: "", time: "", location: null, capacity: "" };
  const start = e.starts_at ? new Date(e.starts_at) : null;
  const hasPlace = (e.lat != null && e.lng != null) || e.address || e.location_name;
  return {
    title: e.title || "",
    description: e.description || "",
    date: start ? toCanonicalDate(start) : "",
    time: start ? toCanonicalTime(start) : "",
    location: hasPlace ? { lat: e.lat ?? null, lng: e.lng ?? null, address: e.address || e.location_name || "" } : null,
    capacity: e.capacity != null ? String(e.capacity) : "",
  };
}

function EventForm({ eventId, initial }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const create = useCreateEvent();
  const update = useUpdateEvent();
  const editing = Boolean(eventId);
  const saving = editing ? update : create;
  const [start] = useState(() => initialValues(initial));

  const [title, setTitle] = useState(start.title);
  const [description, setDescription] = useState(start.description);
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(start.time);
  const [location, setLocation] = useState(start.location); // { lat, lng, address }
  const [capacity, setCapacity] = useState(start.capacity);

  // Only a complete, valid date + time can be published (combineDateTimeToISO never throws).
  const startsAt = combineDateTimeToISO(date, time);
  const canSubmit = Boolean(title.trim() && startsAt);

  // Android Back / swipe / back arrow on a filled form asks before throwing it away.
  const dirty = editing
    ? title !== start.title || description !== start.description || date !== start.date ||
      time !== start.time || location !== start.location || capacity !== start.capacity
    : Boolean(title.trim() || description.trim() || date || time || location || capacity.trim());
  // Back mid-create is ignored (busy): leaving then let the save's router.back() pop the screen underneath too.
  const { allowLeave } = useRouteDiscardGuard(dirty, t, { busy: saving.isPending });
  // isPending only flips on the next render: two quick taps could both pass the check above.
  const submittingRef = useRef(false);

  const submit = async () => {
    if (!canSubmit || saving.isPending || submittingRef.current) return;
    // An event with 0 spots could be published (the field took "0").
    const seats = parseWholeNumber(capacity, { min: 1 });
    if (seats.invalid) {
      Alert.alert(t("common.error"), t("common.wholeNumberPositive"));
      return;
    }
    // The date picker stops at today, but today's date with an earlier hour was accepted and the
    // event dropped off the upcoming list straight away.
    if (new Date(startsAt).getTime() <= Date.now()) {
      Alert.alert(editing ? t("events.couldNotSave") : t("events.couldNotCreate"), t("events.pastTime"));
      return;
    }
    submittingRef.current = true;
    try {
      const body = {
        title: title.trim(),
        // An edit sends "" to clear the description (null would keep the old one).
        description: description.trim() || (editing ? "" : null),
        starts_at: startsAt,
        lat: location?.lat ?? null,
        lng: location?.lng ?? null,
        location_name: location?.address ?? null,
        address: location?.address ?? null,
        capacity: seats.value ?? null,
      };
      if (editing) await update.mutateAsync({ eventId, ...body });
      else await create.mutateAsync(body);
      allowLeave();
      router.back();
    } catch (e) {
      Alert.alert(editing ? t("events.couldNotSave") : t("events.couldNotCreate"), friendlyErrorMessage(e));
    } finally {
      submittingRef.current = false;
    }
  };

  const inputStyle = {
    backgroundColor: MATERIALS.surfaceSunken,
    borderWidth: 1,
    borderColor: MATERIALS.hairline,
    borderRadius: RADIUS.control,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    ...TYPE.callout,
    color: COLORS.warmBrown,
    marginBottom: SPACING.md,
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <GlassSurface
        intensity={BLUR.thick}
        style={{
          borderBottomWidth: 1,
          borderColor: MATERIALS.glassBorder,
        }}
        contentStyle={{
          paddingTop: insets.top + SPACING.sm,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md,
          flexDirection: "row",
          alignItems: "center",
        }}
      >
        <PressableScale accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => router.back()} style={{ marginRight: SPACING.md }}>
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </PressableScale>
        <Text style={[TYPE.title2, { color: COLORS.warmBrown }]}>
          {editing ? t("events.editTitle") : t("events.createTitle")}
        </Text>
      </GlassSurface>

      <KeyboardAwareScrollView contentContainerStyle={{ padding: SPACING.lg, paddingBottom: 60 }}>
        <TextInput
          accessibilityLabel={t("events.titlePlaceholder")}
          testID="event-title"
          value={title}
          onChangeText={setTitle}
          placeholder={t("events.titlePlaceholder")}
          placeholderTextColor={COLORS.mutedBrown}
          style={inputStyle}
        />
        <TextInput
          accessibilityLabel={t("events.descPlaceholder")}
          testID="event-description"
          value={description}
          onChangeText={setDescription}
          placeholder={t("events.descPlaceholder")}
          placeholderTextColor={COLORS.mutedBrown}
          multiline
          style={[inputStyle, { minHeight: 80, textAlignVertical: "top" }]}
        />

        {/* Full width, stacked (DateField/TimeField convention: never half-width). In a half-width
            column the iOS inline calendar and the time wheels were squeezed below their native
            minimum width and drawn outside the field. */}
        <DateField testID="event-date" value={date} onChange={setDate} minimumDate={new Date()} />
        <View style={{ height: SPACING.sm }} />
        <TimeField testID="event-time" value={time} onChange={setTime} />

        <View style={{ marginTop: SPACING.md, marginBottom: SPACING.md }}>
          <LocationField
            testID="event-location"
            label={t("events.location")}
            value={location}
            onChange={setLocation}
          />
        </View>

        <TextInput
          accessibilityLabel={t("events.capacity")}
          testID="event-capacity"
          value={capacity}
          onChangeText={setCapacity}
          placeholder={t("events.capacity")}
          placeholderTextColor={COLORS.mutedBrown}
          keyboardType="number-pad"
          style={inputStyle}
        />

        <PressableScale
          testID="event-submit"
          accessibilityRole="button"
          accessibilityState={{ disabled: !canSubmit || saving.isPending, busy: saving.isPending }}
          onPress={submit}
          disabled={!canSubmit || saving.isPending}
          style={{
            backgroundColor: canSubmit ? COLORS.coral : COLORS.peach,
            borderRadius: RADIUS.control,
            paddingVertical: SPACING.md,
            alignItems: "center",
            opacity: saving.isPending ? 0.6 : 1,
            marginTop: SPACING.xs,
          }}
        >
          <Text style={[TYPE.headline, { color: "#fff", fontWeight: "800" }]}>
            {editing ? t("events.saveChanges") : t("events.publish")}
          </Text>
        </PressableScale>
      </KeyboardAwareScrollView>
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
