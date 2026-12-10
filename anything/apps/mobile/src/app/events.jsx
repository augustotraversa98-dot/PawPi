import { formatLocalDateTime } from "@/utils/localeDateTime";
import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  Linking,
  Platform,
  ActivityIndicator,
  Alert,
  AppState,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft, Plus, Users, Navigation, CalendarDays, MapPin } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  BLUR,
} from "@/constants/theme";
import { Card, GlassSurface, PressableScale } from "@/components/ui";
import MapLocationView from "@/components/Map/MapLocationView";
import { useEvents, useRsvpEvent, useCancelEvent } from "@/hooks/useEvents";
import { ModerationMenu } from "@/components/moderation/ModerationMenu";
import { isValidCoord } from "@/utils/walkBuddies";
import { resolveLocation } from "@/utils/resolveLocation";
import {
  addEventToCalendar,
  alertCalendarPermissionNeeded,
  removeSurfaceEventFromCalendar,
} from "@/utils/calendarIntegration";
import { friendlyErrorMessage } from "@/utils/appAlert";
import ScreenErrorBoundary from "@/components/ScreenErrorBoundary";
import { openUrlOrAlert } from "@/utils/openExternalUrl";

// Community Events / meetups (ticket 2.74). Upcoming published events on a 2.68 Apple map + a list;
// RSVP toggle (going/not_going) with a live attendee count; "Directions" to Apple Maps; hosts can
// cancel their own event; a "+" opens the create form (2.68 map picker). Empty states; real data only.

function fmtWhen(startsAt) {
  if (!startsAt) return "";
  const d = new Date(startsAt);
  if (Number.isNaN(d.getTime())) return String(startsAt);
  return formatLocalDateTime(d, { year: undefined });
}

function openDirections(e) {
  if (!isValidCoord(e.lat, e.lng)) return;
  const q = `${e.lat},${e.lng}`;
  const url =
    Platform.OS === "ios"
      ? `http://maps.apple.com/?daddr=${q}`
      : `https://www.google.com/maps/dir/?api=1&destination=${q}`;
  openUrlOrAlert(url);
}

// A render error on this screen shows a friendly "Something went wrong" with Try again / Back
// instead of taking the app down (night run 2026-12-02, PR 1).
export default function EventsScreen() {
  return (
    <ScreenErrorBoundary testID="events-screen-error">
      <EventsContent />
    </ScreenErrorBoundary>
  );
}

function EventsContent() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  // { status: "checking" | "ready" | "off" | "denied" | "unavailable", coord }
  const [loc, setLoc] = useState({ status: "checking", coord: null });
  const coord = loc.coord;

  useEffect(() => {
    let active = true;
    const check = (prompt) =>
      resolveLocation({ prompt, t }).then((next) => {
        if (active) setLoc((prev) => (prev.status === "ready" && next.status !== "ready" ? prev : next));
      });
    check(true);
    // Coming back from Settings with location turned on picks it up without leaving the screen.
    // Re-checks never prompt (no permission dialog every time the app comes to the front).
    const sub = AppState.addEventListener?.("change", (state) => {
      if (state === "active") check(false);
    });
    return () => {
      active = false;
      sub?.remove?.();
    };
  }, []);

  const noLocation = loc.status === "off" || loc.status === "denied" || loc.status === "unavailable";

  const { data, isLoading, isError, refetch } = useEvents(coord || {});
  // Only a real array is a list; anything else (null, an object from an odd response) is "no events".
  const events = Array.isArray(data) ? data.filter((e) => e && e.id != null) : [];
  const rsvp = useRsvpEvent();
  const cancel = useCancelEvent();

  const markers = events
    .filter((e) => isValidCoord(e.lat, e.lng))
    .map((e) => ({ lat: Number(e.lat), lng: Number(e.lng), title: e.title }));

  const toggleRsvp = async (e) => {
    const next = e.my_rsvp === "going" ? "not_going" : "going";
    // Un-RSVP: remove any device calendar event and clear the stored id (2.80).
    if (next === "not_going" && e.my_calendar_event_id) {
      try {
        await removeSurfaceEventFromCalendar(e.my_calendar_event_id);
      } catch {
        /* calendar removal is best-effort — never block the RSVP change */
      }
      rsvp.mutate(
        { eventId: e.id, status: next, calendar_event_id: null },
        { onError: (err) => Alert.alert(t("events.couldNotRsvp"), friendlyErrorMessage(err)) },
      );
      return;
    }
    rsvp.mutate(
      { eventId: e.id, status: next },
      { onError: (err) => Alert.alert(t("events.couldNotRsvp"), friendlyErrorMessage(err)) },
    );
  };

  // Add (or update) the event in the device calendar — only meaningful once "going" (2.80).
  // Calendar is optional: a denied permission shows a clean message and never blocks.
  const addToCalendar = async (e) => {
    if (e.my_rsvp !== "going") {
      Alert.alert(t("calendar.permissionTitle"), t("calendar.rsvpFirst"));
      return;
    }
    let result;
    try {
      result = await addEventToCalendar(e, e.my_calendar_event_id);
    } catch {
      result = { success: false };
    }
    if (result?.success) {
      // If PawPi cannot remember the calendar entry, a later tap would add a second copy: say so (R2-G-20).
      rsvp.mutate(
        { eventId: e.id, status: "going", calendar_event_id: result.eventId },
        { onError: () => Alert.alert(t("calendar.permissionTitle"), t("calendar.linkNotSaved")) },
      );
      Alert.alert(
        e.my_calendar_event_id ? t("calendar.updated") : t("calendar.added"),
        e.title,
      );
    } else if (result?.declined) {
      // "Not now" on the calendar prompt: nothing more to say (QA night N-12).
    } else if (result?.error === "permission_denied") {
      // Refused for good → offer the phone's settings (R2-F-14). Event copy speaks of the RSVP, not a booking (R2-G-21).
      if (result.blocked) alertCalendarPermissionNeeded("blocked");
      else Alert.alert(t("calendar.permissionTitle"), t("calendar.permissionBodyEvent"));
    } else {
      Alert.alert(t("calendar.permissionTitle"), t("calendar.couldNotAddEvent"));
    }
  };

  const confirmCancel = (e) => {
    Alert.alert(t("events.cancelTitle"), e.title, [
      { text: t("events.keep"), style: "cancel" },
      {
        text: t("events.cancelEvent"),
        style: "destructive",
        onPress: () =>
          cancel.mutate(e.id, {
            // The host's own phone-calendar entry for a cancelled event must not stay behind.
            onSuccess: () => {
              if (e.my_calendar_event_id) {
                Promise.resolve()
                  .then(() => removeSurfaceEventFromCalendar(e.my_calendar_event_id))
                  .catch(() => {});
              }
            },
            // useCancelEvent has no error handler: a failed cancel used to do nothing at all.
            onError: (err) => Alert.alert(t("events.couldNotCancel"), friendlyErrorMessage(err)),
          }),
      },
    ]);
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
        <Text style={[TYPE.title2, { flex: 1, color: COLORS.warmBrown }]}>
          {t("events.title")}
        </Text>
        <PressableScale
          testID="event-create-button"
          accessibilityRole="button"
          accessibilityLabel={t("events.createTitle")}
          onPress={() => router.push("/event-create")}
          style={{ backgroundColor: COLORS.coral, width: 40, height: 40, borderRadius: RADIUS.chip, justifyContent: "center", alignItems: "center" }}
        >
          <Plus size={22} color="#fff" />
        </PressableScale>
      </GlassSurface>

      <ScrollView contentContainerStyle={{ padding: SPACING.lg, paddingBottom: 60 }}>
        {noLocation && (
          <Card
            testID="events-location-off"
            radius={RADIUS.card}
            style={{ padding: SPACING.lg, alignItems: "center", marginBottom: SPACING.md }}
          >
            <MapPin size={24} color={COLORS.mutedBrown} />
            <Text style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800", marginTop: SPACING.sm, textAlign: "center" }]}>
              {t("events.locationOffTitle")}
            </Text>
            <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500", marginTop: SPACING.xs, marginBottom: SPACING.md, textAlign: "center" }]}>
              {t("events.locationOffBody")}
            </Text>
            <PressableScale
              testID="events-open-settings"
              accessibilityRole="button"
              onPress={() => Promise.resolve(Linking.openSettings?.()).catch(() => {})}
              style={{ backgroundColor: COLORS.coral, paddingHorizontal: 20, paddingVertical: 10, borderRadius: RADIUS.chip }}
            >
              <Text style={{ color: COLORS.cream, fontWeight: "700" }}>{t("events.openSettings")}</Text>
            </PressableScale>
          </Card>
        )}
        {isLoading ? (
          <ActivityIndicator color={COLORS.coral} style={{ marginTop: SPACING.xxl }} />
        ) : isError && data === undefined ? (
          // Only with nothing cached: a failed refresh (pull-down, RSVP refetch, reconnect) keeps the events on screen.
          <Card
            testID="events-error"
            radius={RADIUS.card}
            style={{ padding: 28, alignItems: "center", marginTop: SPACING.sm }}
          >
            <CalendarDays size={28} color={COLORS.mutedBrown} />
            <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500", marginTop: SPACING.sm, marginBottom: SPACING.md, textAlign: "center" }]}>
              {t("common.somethingWrong")}
            </Text>
            <PressableScale
              onPress={() => refetch()}
              accessibilityRole="button"
              style={{ backgroundColor: COLORS.coral, paddingHorizontal: 20, paddingVertical: 10, borderRadius: RADIUS.chip }}
            >
              <Text style={{ color: COLORS.cream, fontWeight: "700" }}>{t("common.retry")}</Text>
            </PressableScale>
          </Card>
        ) : events.length === 0 ? (
          <Card
            testID="events-empty"
            radius={RADIUS.card}
            style={{ padding: 28, alignItems: "center", marginTop: SPACING.sm }}
          >
            <CalendarDays size={28} color={COLORS.mutedBrown} />
            <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500", marginTop: SPACING.sm, textAlign: "center" }]}>
              {t("events.empty")}
            </Text>
          </Card>
        ) : (
          <>
            {/* The map only appears with a REAL position (it fits the nearby events, as before). */}
            {loc.status === "ready" && markers.length > 0 && (
              <View style={{ marginBottom: SPACING.lg }}>
                <MapLocationView points={markers} height={200} />
              </View>
            )}
            {events.map((e) => (
              <Card
                key={e.id}
                testID={`event-${e.id}`}
                radius={RADIUS.control}
                style={{ padding: SPACING.md, marginBottom: SPACING.sm }}
              >
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <Text style={[TYPE.headline, { flex: 1, color: COLORS.warmBrown, fontWeight: "800" }]}>
                    {e.title}
                  </Text>
                  {/* Report this event / block the host (T4) — hidden on your own event. */}
                  <ModerationMenu
                    targetType="event"
                    targetId={e.id}
                    authorUserId={e.host_user_id}
                    isOwn={!!e.is_host}
                    iconSize={18}
                  />
                </View>
                <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500", marginTop: 2 }]}>
                  {fmtWhen(e.starts_at)}
                  {e.location_name ? ` · ${e.location_name}` : ""}
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: SPACING.xs }}>
                  <Users size={13} color={COLORS.mutedBrown} />
                  <Text style={[TYPE.footnote, { flexShrink: 1, color: COLORS.mutedBrown }]}>
                    {t("events.goingCount", { count: Number(e.attendee_count) || 0 })}
                    {e.host_username ? ` · ${t("events.by")} @${e.host_username}` : ""}
                  </Text>
                </View>

                {/* Wraps: RSVP + "Added to your calendar" + Directions + Cancel did not fit one row on a
                    360dp phone (worse in Spanish / large text) and the last ones were cut off. */}
                <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: SPACING.md, marginTop: SPACING.sm, alignItems: "center" }}>
                  <PressableScale
                    testID={`event-rsvp-${e.id}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: e.my_rsvp === "going", busy: rsvp.isPending }}
                    disabled={rsvp.isPending}
                    onPress={() => toggleRsvp(e)}
                    style={{
                      minHeight: 44,
                      justifyContent: "center",
                      backgroundColor: e.my_rsvp === "going" ? COLORS.sageDark : COLORS.coral,
                      borderRadius: RADIUS.control,
                      paddingHorizontal: SPACING.lg,
                      paddingVertical: SPACING.sm,
                    }}
                  >
                    <Text style={[TYPE.callout, { color: "#fff", fontWeight: "800" }]}>
                      {e.my_rsvp === "going" ? t("events.goingYes") : t("events.rsvp")}
                    </Text>
                  </PressableScale>
                  {e.my_rsvp === "going" && (
                    <PressableScale
                      testID={`event-add-calendar-${e.id}`}
                      accessibilityRole="button"
                      onPress={() => addToCalendar(e)}
                      style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}
                    >
                      <CalendarDays size={15} color={COLORS.sageDark} />
                      <Text style={[TYPE.subhead, { flexShrink: 1, color: COLORS.sageDark, fontWeight: "700" }]}>
                        {e.my_calendar_event_id ? t("calendar.added") : t("calendar.addToCalendar")}
                      </Text>
                    </PressableScale>
                  )}
                  {isValidCoord(e.lat, e.lng) && (
                    <PressableScale
                      testID={`event-directions-${e.id}`}
                      accessibilityRole="button"
                      onPress={() => openDirections(e)}
                      style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}
                    >
                      <Navigation size={15} color={COLORS.sageDark} />
                      <Text style={[TYPE.callout, { color: COLORS.sageDark, fontWeight: "700" }]}>{t("events.directions")}</Text>
                    </PressableScale>
                  )}
                  {e.is_host && (
                    <PressableScale
                      testID={`event-cancel-${e.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={t("events.cancelEvent")}
                      onPress={() => confirmCancel(e)}
                      style={{ minHeight: 44, justifyContent: "center" }}
                    >
                      <Text style={[TYPE.callout, { color: "#C2410C", fontWeight: "700" }]}>{t("events.cancel")}</Text>
                    </PressableScale>
                  )}
                </View>
              </Card>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
