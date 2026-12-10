import React, { useState, useEffect } from "react";
import { COLORS } from "@/constants/theme";
import { ErrorState } from "@/components/ui";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Modal,
  ActivityIndicator,
} from "react-native";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePageSheetTopInset } from "@/hooks/useSheetInsets";
import { useRouter } from "expo-router";
import * as Location from "expo-location";
import { requestLocationWithRationale } from "@/utils/permissionAlert";
import {
  ArrowLeft,
  MapPin,
  Clock,
  Users,
  Calendar,
  Send,
  X,
  Plus,
  Globe,
  Lock,
} from "lucide-react-native";
import { useTranslation } from "react-i18next";
import useSingleFlight from "@/hooks/useSingleFlight";
import { useSocialWalks, useJoinSocialWalk } from "@/hooks/useSocialWalks";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { ModerationMenu } from "@/components/moderation/ModerationMenu";
import { RefreshableScrollView } from "@/components/RefreshableScrollView";
import { isValidCoord } from "@/utils/walkBuddies";
import { formatLocalDate, formatLocalTime } from "@/utils/localeDateTime";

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

export default function NearbyWalksPage() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  // iOS pageSheets already start below the status bar; only Android (full-screen, edge-to-edge) needs it.
  const sheetTop = usePageSheetTopInset();
  const router = useRouter();
  const { data: currentPet } = useCurrentPet();
  const [tab, setTab] = useState("nearby"); // 'nearby' (public) | 'invited' (private)
  const [location, setLocation] = useState(null);

  // Best-effort device location → bounding-box discovery. Falls back to all public walks.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await requestLocationWithRationale(Location, t);
        if (status !== "granted") return;
        const pos = await Location.getCurrentPositionAsync({});
        const lat = pos?.coords?.latitude;
        const lng = pos?.coords?.longitude;
        if (active && isValidCoord(lat, lng)) setLocation({ lat, lng });
      } catch {
        // no location — discovery still returns all public walks
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const {
    data: nearbyWalks,
    isLoading: nearbyLoading,
    isError: nearbyError,
    refetch: refetchNearbyWalks,
  } = useSocialWalks("nearby_pets", false, { location });
  const {
    data: invitedWalks,
    isLoading: invitedLoading,
    isError: invitedError,
    refetch: refetchInvited,
  } = useSocialWalks(null, false, { invited: true });

  const isInvited = tab === "invited";
  const walks = isInvited ? invitedWalks : nearbyWalks;
  const isLoading = isInvited ? invitedLoading : nearbyLoading;
  // A failed read showed nothing at all under the tabs (R4-4-10): show an error with Retry.
  const loadFailed = (isInvited ? invitedError : nearbyError) && !walks;
  const refetchWalks = isInvited ? refetchInvited : refetchNearbyWalks;

  const [selectedWalk, setSelectedWalk] = useState(null);
  const [joinMessage, setJoinMessage] = useState("");
  const joinMutation = useJoinSocialWalk();

  // One request at a time: `disabled={isPending}` lands a render after the first tap, so a quick double tap sent the join request twice.
  // The hook's own onError still shows the alert.
  const singleFlight = useSingleFlight();
  const handleJoinRequest = () => {
    if (!currentPet?.id || !selectedWalk) return;

    singleFlight(() => joinMutation.mutateAsync(
      {
        socialWalkId: selectedWalk.id,
        petId: currentPet.id,
        message: joinMessage.trim() || null,
      },
      {
        onSuccess: () => {
          setSelectedWalk(null);
          setJoinMessage("");
        },
      },
    ).catch(() => {}));
  };

  // The message typed for one walk must not ride along with the next walk's request.
  const closeJoinSheet = () => {
    setSelectedWalk(null);
    setJoinMessage("");
  };

  const formatWalkDate = (isoString) => {
    const date = new Date(isoString);
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    if (date.toDateString() === today.toDateString()) {
      return t("nearbyWalks.today", "Today");
    } else if (date.toDateString() === tomorrow.toDateString()) {
      return t("nearbyWalks.tomorrow", "Tomorrow");
    } else {
      return formatLocalDate(date, {
        weekday: "short",
        month: "short",
        day: "numeric",
      });
    }
  };

  const formatWalkTime = (isoString) => formatLocalTime(isoString);

  const getSpotsAvailable = (walk) => {
    const taken = parseInt(walk.approved_participants_count || 0) + 1; // +1 for host
    const max = walk.max_pets || 4;
    return max - taken;
  };

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: C.cream,
        paddingTop: insets.top,
      }}
    >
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
          onPress={() => router.back()}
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
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown }}>
            {t("nearbyWalks.title", "Buddy Walks")}
          </Text>
          <Text style={{ fontSize: 13, color: C.mutedBrown }}>
            {t("nearbyWalks.subtitle", "Find walks near you or create your own")}
          </Text>
        </View>
        <TouchableOpacity
          accessibilityRole="button"
          testID="create-walk-button"
          onPress={() => router.push("/create-walk")}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            backgroundColor: C.coral,
            borderRadius: 14,
            paddingHorizontal: 14,
            paddingVertical: 9,
          }}
        >
          <Plus size={16} color="#FFF" />
          <Text style={{ fontSize: 13, fontWeight: "800", color: "#FFF" }}>
            {t("nearbyWalks.create", "Create")}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Tabs: Nearby (public) / Invited (private) */}
      <View
        style={{
          flexDirection: "row",
          gap: 10,
          paddingHorizontal: 20,
          paddingTop: 14,
        }}
      >
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ selected: !isInvited }}
          testID="tab-nearby"
          onPress={() => setTab("nearby")}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingVertical: 9,
            paddingHorizontal: 16,
            borderRadius: 20,
            backgroundColor: !isInvited ? C.sage : C.sand,
          }}
        >
          <Globe size={14} color={!isInvited ? "#FFF" : C.warmBrown} />
          <Text
            style={{
              fontSize: 13,
              fontWeight: "700",
              color: !isInvited ? "#FFF" : C.warmBrown,
            }}
          >
            {t("nearbyWalks.tabNearby", "Nearby")}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ selected: isInvited }}
          testID="tab-invited"
          onPress={() => setTab("invited")}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingVertical: 9,
            paddingHorizontal: 16,
            borderRadius: 20,
            backgroundColor: isInvited ? C.sage : C.sand,
          }}
        >
          <Lock size={14} color={isInvited ? "#FFF" : C.warmBrown} />
          <Text
            style={{
              fontSize: 13,
              fontWeight: "700",
              color: isInvited ? "#FFF" : C.warmBrown,
            }}
          >
            {t("nearbyWalks.tabInvited", "Invited")}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Content */}
      <RefreshableScrollView
        refetch={refetchWalks}
        style={{ flex: 1 }}
        contentContainerStyle={{
          padding: 20,
          paddingBottom: insets.bottom + 20,
        }}
      >
        {isLoading && (
          <View style={{ alignItems: "center", paddingVertical: 40 }}>
            <ActivityIndicator size="large" color={C.sage} />
          </View>
        )}

        {!isLoading && loadFailed && (
          <ErrorState testID="nearby-walks-error" onRetry={() => refetchWalks()} />
        )}

        {!isLoading && walks && walks.length === 0 && (
          <View
            style={{
              backgroundColor: C.sand,
              borderRadius: 16,
              padding: 24,
              alignItems: "center",
            }}
          >
            <Text style={{ fontSize: 32, marginBottom: 12 }}>🐕</Text>
            <Text
              style={{
                fontSize: 16,
                fontWeight: "700",
                color: C.warmBrown,
                marginBottom: 6,
              }}
            >
              {isInvited
                ? t("nearbyWalks.emptyInvitedTitle", "No invites yet")
                : t("nearbyWalks.emptyNearbyTitle", "No walks nearby")}
            </Text>
            <Text
              style={{
                fontSize: 13,
                color: C.mutedBrown,
                textAlign: "center",
              }}
            >
              {isInvited
                ? t(
                    "nearbyWalks.emptyInvitedBody",
                    "Private walks you're invited to will show up here",
                  )
                : t(
                    "nearbyWalks.emptyNearbyBody",
                    "Check back later or create your own social walk",
                  )}
            </Text>
          </View>
        )}

        {!isLoading &&
          walks &&
          walks.map((walk) => {
            const spotsAvailable = getSpotsAvailable(walk);
            const isFull = spotsAvailable <= 0;

            return (
              <View
                key={walk.id}
                style={{
                  backgroundColor: C.card,
                  borderRadius: 18,
                  padding: 16,
                  borderWidth: 1.5,
                  borderColor: C.peach,
                  marginBottom: 16,
                  shadowColor: C.terracotta,
                  shadowOffset: { width: 0, height: 2 },
                  shadowOpacity: 0.05,
                  shadowRadius: 8,
                  elevation: 2,
                }}
              >
                {/* Walk Header */}
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    marginBottom: 14,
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
                      marginRight: 12,
                    }}
                  >
                    <Text style={{ fontSize: 24 }}>🚶</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 16,
                        fontWeight: "800",
                        color: C.warmBrown,
                        marginBottom: 2,
                      }}
                    >
                      {walk.walk_name}
                    </Text>
                    <Text
                      style={{
                        fontSize: 12,
                        color: C.mutedBrown,
                        fontWeight: "600",
                      }}
                    >
                      {t("nearbyWalks.hostedBy", {
                        name:
                          walk.owner_username ||
                          t("nearbyWalks.unknownHost", "Unknown"),
                      })}
                    </Text>
                  </View>
                  {/* Report this walk (T4) — discovery never lists your own walks. */}
                  <ModerationMenu targetType="social_walk" targetId={walk.id} iconSize={18} />
                  {isFull && (
                    <View
                      style={{
                        backgroundColor: C.mutedBrown + "20",
                        borderRadius: 12,
                        paddingHorizontal: 10,
                        paddingVertical: 4,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: "700",
                          color: C.mutedBrown,
                        }}
                      >
                        {t("nearbyWalks.full", "FULL")}
                      </Text>
                    </View>
                  )}
                </View>

                {/* Walk Details */}
                <View style={{ gap: 8, marginBottom: 14 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Calendar size={14} color={C.coral} />
                    <Text
                      style={{
                        fontSize: 13,
                        color: C.warmBrown,
                        fontWeight: "600",
                      }}
                    >
                      {t("nearbyWalks.dateAtTime", {
                        date: formatWalkDate(walk.scheduled_at),
                        time: formatWalkTime(walk.scheduled_at),
                      })}
                    </Text>
                  </View>

                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Clock size={14} color={C.coral} />
                    <Text style={{ fontSize: 13, color: C.warmBrown }}>
                      {t("nearbyWalks.durationPace", {
                        mins: walk.duration_minutes || 30,
                        pace: walk.pace
                          ? t(`walkFeedback.paceOpt.${walk.pace}`, { defaultValue: walk.pace })
                          : t("nearbyWalks.paceNormal", "Normal"),
                      })}
                    </Text>
                  </View>

                  {walk.meeting_area && (
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <MapPin size={14} color={C.coral} />
                      <Text style={{ fontSize: 13, color: C.warmBrown }}>
                        {walk.meeting_area}
                      </Text>
                    </View>
                  )}

                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Users size={14} color={C.coral} />
                    <Text style={{ fontSize: 13, color: C.warmBrown }}>
                      {t("nearbyWalks.spotsAvailable", {
                        count: spotsAvailable,
                      })}
                    </Text>
                  </View>
                </View>

                {/* Notes for guests */}
                {walk.notes_for_guests && (
                  <View
                    style={{
                      backgroundColor: C.sand,
                      borderRadius: 12,
                      padding: 12,
                      marginBottom: 14,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        color: C.mutedBrown,
                        lineHeight: 17,
                      }}
                    >
                      "{walk.notes_for_guests}"
                    </Text>
                  </View>
                )}

                {/* Join Button */}
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => setSelectedWalk(walk)}
                  disabled={isFull}
                  style={{
                    backgroundColor: isFull ? C.sand : C.sage,
                    borderRadius: 14,
                    paddingVertical: 12,
                    alignItems: "center",
                    opacity: isFull ? 0.5 : 1,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: "700",
                      color: isFull ? C.mutedBrown : "#FFF",
                    }}
                  >
                    {isFull
                      ? t("nearbyWalks.walkFull", "Walk is full")
                      : walk.approval_required
                        ? t("nearbyWalks.requestToJoin", "Request to join")
                        : t("nearbyWalks.joinWalk", "Join walk")}
                  </Text>
                </TouchableOpacity>
              </View>
            );
          })}
      </RefreshableScrollView>

      {/* Join Request Modal */}
      <Modal
        visible={!!selectedWalk}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeJoinSheet}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: C.cream,
            paddingTop: sheetTop,
          }}
        >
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
            <Text
              style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown }}
            >
              {t("nearbyWalks.requestToJoin", "Request to join")}
            </Text>
            <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              onPress={closeJoinSheet}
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
            {selectedWalk && (
              <>
                <View
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 16,
                    padding: 16,
                    borderWidth: 1,
                    borderColor: C.peach,
                    marginBottom: 20,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 16,
                      fontWeight: "700",
                      color: C.warmBrown,
                      marginBottom: 12,
                    }}
                  >
                    {selectedWalk.walk_name}
                  </Text>
                  <Text
                    style={{
                      fontSize: 13,
                      color: C.mutedBrown,
                      lineHeight: 19,
                    }}
                  >
                    {t("nearbyWalks.dateAtTime", {
                      date: formatWalkDate(selectedWalk.scheduled_at),
                      time: formatWalkTime(selectedWalk.scheduled_at),
                    })}
                    {"\n"}
                    {t("nearbyWalks.durationPace", {
                      mins: selectedWalk.duration_minutes || 30,
                      pace: selectedWalk.pace
                        ? t(`walkFeedback.paceOpt.${selectedWalk.pace}`, { defaultValue: selectedWalk.pace })
                        : t("nearbyWalks.paceNormal", "Normal"),
                    })}
                    {"\n"}
                    {selectedWalk.meeting_area ||
                      t("nearbyWalks.locationTbd", "Location TBD")}
                  </Text>
                </View>

                <View style={{ marginBottom: 20 }}>
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: "600",
                      color: C.warmBrown,
                      marginBottom: 8,
                    }}
                  >
                    {t("nearbyWalks.messageOptional", "Message (optional)")}
                  </Text>
                  <TextInput
                    accessibilityLabel={t("nearbyWalks.messageOptional", "Message (optional)")}
                    value={joinMessage}
                    onChangeText={setJoinMessage}
                    placeholder={t("nearbyWalks.sayHello", "Say hello...")}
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
                      textAlignVertical: "top",
                      minHeight: 80,
                    }}
                  />
                </View>

                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={handleJoinRequest}
                  disabled={joinMutation.isPending}
                  style={{
                    backgroundColor: joinMutation.isPending
                      ? C.mutedBrown
                      : C.coral,
                    borderRadius: 16,
                    paddingVertical: 16,
                    alignItems: "center",
                    flexDirection: "row",
                    justifyContent: "center",
                    gap: 8,
                    shadowColor: C.coral,
                    shadowOffset: { width: 0, height: 4 },
                    shadowOpacity: 0.25,
                    shadowRadius: 8,
                    elevation: 4,
                    opacity: joinMutation.isPending ? 0.6 : 1,
                  }}
                >
                  {joinMutation.isPending ? (
                    <ActivityIndicator size="small" color="#FFF" />
                  ) : (
                    <>
                      <Send size={18} color="#FFF" />
                      <Text
                        style={{
                          fontSize: 16,
                          fontWeight: "800",
                          color: "#FFF",
                        }}
                      >
                        {t("nearbyWalks.sendRequest", "Send Request")}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>

                <View
                  style={{
                    backgroundColor: C.sand,
                    borderRadius: 12,
                    padding: 14,
                    marginTop: 20,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      color: C.mutedBrown,
                      lineHeight: 17,
                      textAlign: "center",
                    }}
                  >
                    {t(
                      "nearbyWalks.reviewNotice",
                      "The walk owner will review your request. You'll receive a notification with the exact meeting location if approved.",
                    )}
                  </Text>
                </View>
              </>
            )}
          </KeyboardAwareScrollView>
        </View>
      </Modal>
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
