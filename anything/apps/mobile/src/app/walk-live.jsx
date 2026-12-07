import React from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { ArrowLeft, MapPin } from "lucide-react-native";
import { COLORS } from "@/constants/colors";
import { ErrorState } from "@/components/ui";
import MapLocationView from "@/components/Map/MapLocationView";
import { isValidCoord } from "@/utils/walkBuddies";
import { useWalkSessions } from "@/hooks/useProviders";
import { useCurrentPet, usePetProfile } from "@/hooks/usePetProfile";
import { goBackOr } from "@/utils/navigationBack";
import { useTranslation } from "react-i18next";
import { formatKmFromMetres } from "@/utils/distance";

// Owner's LIVE WALK WATCH + REPORT (ticket 2.7). Polls /api/pets/[id]/walk-sessions (the
// shared useWalkSessions hook, live mode = 5s) so the route grows in real time while the
// walk is in_progress; when the walker finishes, the same screen shows the WALK REPORT
// (distance/duration/route/potty/notes). The route is drawn from the REAL {lat,lng,t}
// points the walker posted onto a real Apple map (MapLocationView, PROVIDER_DEFAULT — no
// API key needed): the owner literally sees the streets the dog is walking. As the 5s live
// poll grows the route, the map re-fits to the newest points (no fake routes, no fake path).
export default function WalkLiveScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { sessionId, petId: petIdParam } = useLocalSearchParams();
  const sessionIdStr = Array.isArray(sessionId) ? sessionId[0] : sessionId;
  const petIdStr = Array.isArray(petIdParam) ? petIdParam[0] : petIdParam;

  const { data: currentPet, isLoading: petLoading } = useCurrentPet();
  const { data: pets } = usePetProfile();
  // The walk's own pet when the link names it: a walk of another of the user's pets (not the active one) used to
  // show "Walk not found" because only the active pet's sessions were read.
  const petId = petIdStr || currentPet?.id;
  const watchedPet =
    petIdStr && String(petIdStr) !== String(currentPet?.id)
      ? (pets ?? []).find((p) => String(p.id) === String(petIdStr)) ?? null
      : currentPet;

  // Live-poll the owner's sessions; isolate the one we're watching. We keep polling even
  // when finished (cheap) — the query stops being "live" naturally once the route stops
  // changing, but the simplest correct behaviour is to poll while this screen is open.
  const { data: sessions, isLoading: sessionsLoading, isError, refetch } = useWalkSessions(petId, { live: true });
  // With no petId in the link the query waits for the active pet (disabled → isLoading false), which
  // flashed "Walk not found"; a failed first read also said "not found" instead of offering Retry (R4-4-14).
  const isLoading = sessionsLoading || (petId == null && petLoading);
  // The Services "Live walk" row opens this screen without a sessionId: watch the active pet's
  // in-progress walk then, instead of always showing "Walk not found".
  const session = sessionIdStr
    ? (sessions ?? []).find((s) => String(s.id) === String(sessionIdStr))
    : (sessions ?? []).find((s) => s.status === "in_progress");

  const isLive = session?.status === "in_progress";
  const isFinished = session?.status === "finished";

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <View
        style={{
          paddingTop: insets.top,
          paddingHorizontal: 20,
          paddingBottom: 14,
          backgroundColor: COLORS.card,
          flexDirection: "row",
          alignItems: "center",
          borderBottomWidth: 1,
          borderBottomColor: COLORS.peach,
        }}
      >
        <TouchableOpacity
          accessibilityLabel={t("common.back")} accessibilityRole="button"
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          onPress={() => goBackOr(router, "/(tabs)/services")}
          style={{ marginRight: 14 }}
        >
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text
            style={{ fontSize: 20, fontWeight: "800", color: COLORS.warmBrown }}
          >
            {isLive
              ? t("screensUi.walkLive.walkInProgress")
              : t("screensUi.walkLive.walkReport")}
          </Text>
          <Text style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 1 }}>
            {session?.walker_name || session?.provider_name || t("screensUi.walkLive.yourWalker")}
            {watchedPet?.name ? ` · ${watchedPet.name}` : ""}
          </Text>
        </View>
        {isLive ? <LiveDot /> : null}
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }}>
        {isLoading && !session ? (
          <View style={{ paddingVertical: 60, alignItems: "center" }}>
            <ActivityIndicator color={COLORS.coral} />
          </View>
        ) : isError && !sessions ? (
          <ErrorState testID="walk-live-error" onRetry={() => refetch()} style={{ paddingVertical: 48 }} />
        ) : !session ? (
          <EmptyState
            title={t("screensUi.walkLive.walkNotFound")}
            body={t("leftoverUi.walkLive.noLongerAvailable")}
          />
        ) : (
          <>
            <RoutePreview route={session.route} live={isLive} />
            <StatsRow session={session} />
            {isFinished ? <Report session={session} /> : null}
            {isLive ? (
              <Text
                style={{
                  fontSize: 13,
                  color: COLORS.mutedBrown,
                  textAlign: "center",
                  marginTop: 16,
                }}
              >
                {t("screensUi.walkLive.updatingLive", {
                  name: watchedPet?.name || t("screensUi.walkLive.yourDog"),
                })}
              </Text>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

// Draw the REAL {lat,lng} track on a real Apple map (MapLocationView). Real data only: a
// track with fewer than 2 valid points renders the waiting/no-route empty state, never a
// fake path. The map is keyed on the point count so each 5s poll remounts it and re-fits the
// region to the newest points — the route visibly extends as the dog walks.
function RoutePreview({ route, live }) {
  const { t } = useTranslation();
  const points = (Array.isArray(route) ? route : []).filter((p) =>
    p && isValidCoord(p.lat, p.lng),
  );

  if (points.length < 2) {
    return (
      <View
        style={{
          height: 220,
          borderRadius: 18,
          backgroundColor: COLORS.sand,
          borderWidth: 1,
          borderColor: COLORS.peach,
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 16,
        }}
      >
        <MapPin size={28} color={COLORS.mutedBrown} />
        <Text
          style={{
            fontSize: 13,
            color: COLORS.mutedBrown,
            marginTop: 8,
            textAlign: "center",
            paddingHorizontal: 24,
          }}
        >
          {live
            ? t("screensUi.walkLive.waitingForGps")
            : t("screensUi.walkLive.noRoute")}
        </Text>
      </View>
    );
  }

  const start = points[0];
  const latest = points[points.length - 1];

  return (
    <View style={{ marginBottom: 16 }}>
      <MapLocationView
        key={`walk-route-${points.length}`}
        polyline={points}
        points={[
          { ...start, title: t("screensUi.walkLive.markerStart") },
          { ...latest, title: live ? t("screensUi.walkLive.markerNow") : t("screensUi.walkLive.markerEnd") },
        ]}
        height={220}
        interactive={false}
      />
    </View>
  );
}

function StatsRow({ session }) {
  const { t } = useTranslation();
  const distance = formatKmFromMetres(session.distance_m);
  const mins =
    session.duration_s != null
      ? Math.round(session.duration_s / 60)
      : session.started_at && session.status === "in_progress"
        ? Math.max(
            0,
            Math.round(
              (Date.now() - new Date(session.started_at).getTime()) / 60000,
            ),
          )
        : null;
  const pts = Array.isArray(session.route) ? session.route.length : 0;

  return (
    <View style={{ flexDirection: "row", gap: 10, marginBottom: 16 }}>
      <Stat label={t("screensUi.walkLive.distance")} value={distance ?? "—"} />
      <Stat label={t("screensUi.walkLive.time")} value={mins != null ? `${mins} min` : "—"} />
      <Stat label={t("screensUi.walkLive.gpsPoints")} value={String(pts)} />
    </View>
  );
}

function Stat({ label, value }) {
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: COLORS.card,
        borderRadius: 14,
        padding: 14,
        alignItems: "center",
        borderWidth: 1,
        borderColor: COLORS.peach,
      }}
    >
      <Text style={{ fontSize: 18, fontWeight: "800", color: COLORS.warmBrown }}>
        {value}
      </Text>
      <Text style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 2 }}>
        {label}
      </Text>
    </View>
  );
}

function Report({ session }) {
  const { t } = useTranslation();
  return (
    <View
      style={{
        backgroundColor: COLORS.card,
        borderRadius: 18,
        padding: 16,
        borderWidth: 1,
        borderColor: COLORS.peach,
      }}
    >
      <Text
        style={{
          fontSize: 14,
          fontWeight: "800",
          color: COLORS.warmBrown,
          marginBottom: 10,
        }}
      >
        {t("screensUi.walkLive.summary")}
      </Text>
      <Row label={t("screensUi.walkLive.potty")}>
        <Text style={{ fontSize: 14, color: COLORS.warmBrown }}>
          {session.potty_pee ? t("screensUi.walkLive.pee") : ""}
          {session.potty_pee && session.potty_poo ? "  " : ""}
          {session.potty_poo ? t("screensUi.walkLive.poo") : ""}
          {!session.potty_pee && !session.potty_poo ? t("screensUi.walkLive.noneRecorded") : ""}
        </Text>
      </Row>
      {session.notes ? (
        <Row label={t("screensUi.walkLive.notes")}>
          <Text style={{ fontSize: 14, color: COLORS.warmBrown }}>
            {session.notes}
          </Text>
        </Row>
      ) : null}
      <Text
        style={{
          fontSize: 12,
          color: COLORS.mutedBrown,
          marginTop: 12,
          fontStyle: "italic",
        }}
      >
        {t("screensUi.walkLive.thisWalkWasAddedTo")}
      </Text>
    </View>
  );
}

function Row({ label, children }) {
  return (
    <View style={{ marginBottom: 10 }}>
      <Text
        style={{
          fontSize: 12,
          color: COLORS.mutedBrown,
          marginBottom: 4,
          fontWeight: "700",
        }}
      >
        {label}
      </Text>
      {children}
    </View>
  );
}

function LiveDot() {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        backgroundColor: COLORS.coral + "20",
        borderRadius: 999,
        paddingHorizontal: 10,
        paddingVertical: 4,
      }}
    >
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: COLORS.coral,
        }}
      />
      <Text style={{ fontSize: 11, fontWeight: "800", color: COLORS.coral }}>
        LIVE
      </Text>
    </View>
  );
}

function EmptyState({ title, body }) {
  return (
    <View
      style={{
        backgroundColor: COLORS.card,
        borderRadius: 22,
        padding: 28,
        alignItems: "center",
        borderWidth: 1,
        borderColor: COLORS.peach,
      }}
    >
      <MapPin size={32} color={COLORS.mutedBrown} />
      <Text
        style={{
          fontSize: 16,
          fontWeight: "800",
          color: COLORS.warmBrown,
          marginTop: 12,
        }}
      >
        {title}
      </Text>
      <Text
        style={{
          fontSize: 13,
          color: COLORS.mutedBrown,
          marginTop: 6,
          textAlign: "center",
        }}
      >
        {body}
      </Text>
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
