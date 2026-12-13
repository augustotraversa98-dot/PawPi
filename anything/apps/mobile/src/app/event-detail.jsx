import React from "react";
import { View, Text, ActivityIndicator } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  CalendarDays,
  MapPin,
  Navigation,
  Pencil,
  Send,
  Users,
} from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS, BLUR } from "@/constants/theme";
import { Card, ErrorState, GlassSurface, PressableScale } from "@/components/ui";
import RemoteImage from "@/components/ui/RemoteImage";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import MapLocationView from "@/components/Map/MapLocationView";
import { ModerationMenu } from "@/components/moderation/ModerationMenu";
import ScreenErrorBoundary from "@/components/ScreenErrorBoundary";
import { useEvent } from "@/hooks/useEvents";
import useEventActions from "@/hooks/useEventActions";
import { eventPlaceLabel } from "@/utils/calendarFormat";
import { eventDirectionsUrl } from "@/utils/eventLinks";
import { formatLocalDateTime } from "@/utils/localeDateTime";
import { isValidCoord } from "@/utils/walkBuddies";
import { goBackOr } from "@/utils/navigationBack";

// One juntada (iOS build 50: the cards could not be opened). What, when, where with a map and
// "Cómo llegar", who organizes it (person + pet), who's going, RSVP + add to calendar for everyone,
// and for the organizer: edit, invite (share sheet) and cancel. Real data only.
export default function EventDetailScreen() {
  return (
    <ScreenErrorBoundary testID="event-detail-screen-error">
      <EventDetailContent />
    </ScreenErrorBoundary>
  );
}

function Avatar({ uri, size = 36 }) {
  const style = { width: size, height: size, borderRadius: size / 2, backgroundColor: COLORS.sand };
  return uri ? <RemoteImage source={{ uri }} style={style} /> : <View style={style} />;
}

function personLabel(name, username, t) {
  return name || (username ? `@${username}` : t("events.member"));
}

function EventDetailContent() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const { id } = useLocalSearchParams();
  const eventId = Array.isArray(id) ? id[0] : id;
  const { data, isLoading, isError, refetch } = useEvent(eventId);
  const { rsvp, toggleRsvp, addToCalendar, openDirections, invite, confirmCancel } = useEventActions();

  const e = data?.event ?? null;
  const attendees = data?.attendees ?? [];
  const back = () => goBackOr(router, "/events");

  const when = (() => {
    if (!e?.starts_at) return "";
    const d = new Date(e.starts_at);
    return Number.isNaN(d.getTime()) ? "" : formatLocalDateTime(d);
  })();
  const place = e ? eventPlaceLabel(e) : "";
  const pinned = e ? isValidCoord(e.lat, e.lng) : false;
  const going = e?.my_rsvp === "going";

  const sectionLabel = (text) => (
    <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, fontWeight: "800", letterSpacing: 0.6, marginBottom: SPACING.xs }]}>
      {text.toUpperCase()}
    </Text>
  );
  const linkButton = ({ testID, Icon, label, onPress }) => (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}
    >
      <Icon size={16} color={COLORS.sageDark} />
      <Text style={[TYPE.callout, { color: COLORS.sageDark, fontWeight: "700" }]}>{label}</Text>
    </PressableScale>
  );

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <GlassSurface
        intensity={BLUR.thick}
        style={{ borderBottomWidth: 1, borderColor: MATERIALS.glassBorder }}
        contentStyle={{
          paddingTop: insets.top + SPACING.sm,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md,
          flexDirection: "row",
          alignItems: "center",
        }}
      >
        <PressableScale
          testID="event-detail-back"
          accessibilityLabel={t("common.back")}
          accessibilityRole="button"
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          onPress={back}
          style={{ marginRight: SPACING.md }}
        >
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </PressableScale>
        <Text numberOfLines={1} style={[TYPE.title2, { flex: 1, color: COLORS.warmBrown }]}>
          {e?.title || t("events.title")}
        </Text>
        {e?.is_host ? (
          <PressableScale
            testID="event-edit"
            accessibilityRole="button"
            accessibilityLabel={t("events.edit")}
            onPress={() => router.push({ pathname: "/event-create", params: { id: String(e.id) } })}
            style={{ width: 40, height: 40, borderRadius: RADIUS.chip, justifyContent: "center", alignItems: "center", backgroundColor: MATERIALS.glassTintLight, borderWidth: 1, borderColor: MATERIALS.hairline }}
          >
            <Pencil size={18} color={COLORS.coral} />
          </PressableScale>
        ) : e ? (
          <ModerationMenu targetType="event" targetId={e.id} authorUserId={e.host_user_id} isOwn={false} iconSize={20} />
        ) : null}
      </GlassSurface>

      {isLoading ? (
        <ActivityIndicator color={COLORS.coral} style={{ marginTop: SPACING.xxl }} />
      ) : isError && !data ? (
        <ErrorState testID="event-detail-error" onRetry={() => refetch()} />
      ) : !e ? (
        <View testID="event-detail-gone" style={{ alignItems: "center", padding: 40 }}>
          <CalendarDays size={28} color={COLORS.mutedBrown} />
          <Text style={[TYPE.callout, { color: COLORS.mutedBrown, marginTop: SPACING.sm, textAlign: "center", fontWeight: "600" }]}>
            {t("events.notAvailable")}
          </Text>
        </View>
      ) : (
        <RefreshableScrollView refetch={refetch} contentContainerStyle={{ padding: SPACING.lg, paddingBottom: 80 }}>
          <Card radius={RADIUS.card} style={{ padding: SPACING.lg, marginBottom: SPACING.md }}>
            <Text style={[TYPE.title2, { color: COLORS.warmBrown }]}>{e.title}</Text>
            {when ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: SPACING.sm }}>
                <CalendarDays size={15} color={COLORS.mutedBrown} />
                <Text testID="event-detail-when" style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "600" }]}>{when}</Text>
              </View>
            ) : null}
            {e.description ? (
              <Text style={[TYPE.callout, { color: COLORS.warmBrown, marginTop: SPACING.md }]}>{e.description}</Text>
            ) : null}

            <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: SPACING.md, marginTop: SPACING.md, alignItems: "center" }}>
              <PressableScale
                testID="event-detail-rsvp"
                accessibilityRole="button"
                accessibilityState={{ selected: going, busy: rsvp.isPending }}
                disabled={rsvp.isPending}
                onPress={() => toggleRsvp(e)}
                style={{
                  minHeight: 44,
                  justifyContent: "center",
                  backgroundColor: going ? COLORS.sageDark : COLORS.coral,
                  borderRadius: RADIUS.control,
                  paddingHorizontal: SPACING.lg,
                  paddingVertical: SPACING.sm,
                }}
              >
                <Text style={[TYPE.callout, { color: "#fff", fontWeight: "800" }]}>
                  {going ? t("events.goingYes") : t("events.rsvp")}
                </Text>
              </PressableScale>
              {linkButton({
                testID: "event-detail-calendar",
                Icon: CalendarDays,
                label: e.my_calendar_event_id ? t("calendar.added") : t("calendar.addToCalendar"),
                onPress: () => addToCalendar(e),
              })}
              {linkButton({
                testID: "event-detail-invite",
                Icon: Send,
                label: t("events.invite"),
                onPress: () => invite(e),
              })}
            </View>
          </Card>

          {place || pinned ? (
            <Card radius={RADIUS.card} style={{ padding: SPACING.lg, marginBottom: SPACING.md }}>
              {sectionLabel(t("events.where"))}
              {place ? (
                <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
                  <MapPin size={15} color={COLORS.mutedBrown} style={{ marginTop: 2 }} />
                  <Text testID="event-detail-place" style={[TYPE.callout, { flex: 1, color: COLORS.warmBrown }]}>{place}</Text>
                </View>
              ) : null}
              {pinned ? (
                <View style={{ marginTop: SPACING.sm, borderRadius: RADIUS.control, overflow: "hidden" }}>
                  <MapLocationView points={[{ lat: Number(e.lat), lng: Number(e.lng), title: e.title }]} height={160} />
                </View>
              ) : null}
              {eventDirectionsUrl(e)
                ? linkButton({
                    testID: "event-detail-directions",
                    Icon: Navigation,
                    label: t("events.directions"),
                    onPress: () => openDirections(e),
                  })
                : null}
            </Card>
          ) : null}

          <Card radius={RADIUS.card} style={{ padding: SPACING.lg, marginBottom: SPACING.md }}>
            {sectionLabel(t("events.organizer"))}
            <View testID="event-detail-host" style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
              <Avatar uri={e.host_pet_avatar || e.host_avatar} size={44} />
              <Text style={[TYPE.callout, { flex: 1, color: COLORS.warmBrown, fontWeight: "700" }]}>
                {e.host_pet_name
                  ? t("events.hostWithPet", { name: personLabel(e.host_name, e.host_username, t), pet: e.host_pet_name })
                  : personLabel(e.host_name, e.host_username, t)}
              </Text>
            </View>
          </Card>

          <Card radius={RADIUS.card} style={{ padding: SPACING.lg, marginBottom: SPACING.md }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: SPACING.xs }}>
              <Users size={14} color={COLORS.mutedBrown} />
              <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, fontWeight: "800", letterSpacing: 0.6 }]}>
                {`${t("events.attendees").toUpperCase()} · ${t("events.goingCount", { count: Number(e.attendee_count) || 0 })}`}
              </Text>
            </View>
            {attendees.length === 0 ? (
              <Text testID="event-detail-no-attendees" style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>
                {t("events.noAttendees")}
              </Text>
            ) : (
              attendees.map((a) => (
                <View
                  key={a.user_id}
                  testID={`event-attendee-${a.user_id}`}
                  style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm, paddingVertical: 6 }}
                >
                  <Avatar uri={a.pet_avatar || a.avatar} />
                  <Text style={[TYPE.callout, { flex: 1, color: COLORS.warmBrown }]} numberOfLines={1}>
                    {a.pet_name
                      ? t("events.hostWithPet", { name: personLabel(a.name, a.username, t), pet: a.pet_name })
                      : personLabel(a.name, a.username, t)}
                  </Text>
                </View>
              ))
            )}
          </Card>

          {e.is_host ? (
            <PressableScale
              testID="event-detail-cancel"
              accessibilityRole="button"
              onPress={() => confirmCancel(e, { onCancelled: back })}
              style={{ minHeight: 44, justifyContent: "center", alignItems: "center", marginTop: SPACING.sm }}
            >
              <Text style={[TYPE.callout, { color: "#C2410C", fontWeight: "700" }]}>{t("events.cancelEvent")}</Text>
            </PressableScale>
          ) : null}
        </RefreshableScrollView>
      )}
    </View>
  );
}

export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
