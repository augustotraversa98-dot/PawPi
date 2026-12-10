import React, { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { goBackOr } from "@/utils/navigationBack";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { ChevronLeft, PawPrint, Search } from "lucide-react-native";
import { PetAvatar } from "@/components/Pets/PetAvatar";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { useFollowList } from "@/hooks/usePetSocialProfile";
import { useTranslation } from "react-i18next";
import { alertFollowFailure, followFailure } from "@/utils/followError";

const C = {
  coral: COLORS.coral,
  peach: COLORS.peach,
  cream: COLORS.cream,
  sand: COLORS.sand,
  card: COLORS.card,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
};

// Stable "no rows" value. A `= []` default in the destructuring below is a NEW array on every render;
// the follow-state effect depends on it and sets state, so while the list was loading, failed, or had
// no pet the screen re-rendered forever (frozen UI, 100% CPU; found by the smoke-render harness,
// night run 2026-12-02).
const NO_PETS = [];

// Followers / Following list (ticket 2.61): a searchable list of pets with a paw
// follow/unfollow toggle; each row opens that pet's social profile. Real data +
// empty states; the toggle is optimistic and reverts on error. Reached from the
// tappable counts on the pet social profile (pet-profile.jsx) via the root stack
// so the 2.19 nav isn't corrupted.
export default function FollowsScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams();
  const { data: currentPet } = useCurrentPet();
  const viewerPetId = currentPet?.id ?? null;

  const rel = params.rel === "following" ? "following" : "followers";
  const title = rel === "following" ? t("follows.titleFollowing") : t("follows.titleFollowers");
  // petId from the route param; if absent (a paramless open), fall back to the
  // viewer's active pet so the list still shows the current pet's lists (2.67).
  const petId = params.petId || (viewerPetId ? String(viewerPetId) : "");

  const { data, isLoading, isError, refetch } = useFollowList(petId, rel, viewerPetId);
  const pets = Array.isArray(data) ? data : NO_PETS;

  const [query, setQuery] = useState("");
  // Local follow-state map seeded from the server flag; lets the toggle update
  // optimistically (and revert on error) without refetching the whole list.
  const [followState, setFollowState] = useState({});
  useEffect(() => {
    const seed = {};
    for (const p of pets) seed[p.id] = !!p.is_following;
    setFollowState(seed);
  }, [pets]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return pets;
    return pets.filter(
      (p) =>
        (p.name || "").toLowerCase().includes(q) ||
        (p.handle || "").toLowerCase().includes(q),
    );
  }, [pets, query]);

  const queryClient = useQueryClient();
  // Rows with a follow request in flight: a second tap used to send the opposite request in parallel, and whichever
  // answered last won.
  const pendingRef = useRef(new Set());
  const toggleFollow = async (row) => {
    if (!viewerPetId || row.id === viewerPetId) return; // can't follow yourself
    if (pendingRef.current.has(row.id)) return;
    pendingRef.current.add(row.id);
    const wasFollowing = !!followState[row.id];
    setFollowState((s) => ({ ...s, [row.id]: !wasFollowing }));
    try {
      const res = await fetch(`/api/pets/${row.id}/follow`, {
        method: wasFollowing ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ followerPetId: viewerPetId }),
      });
      if (!res.ok) throw await followFailure(res);
      // The dog profiles (Follow button + follower counts), the following-first feed and friend streaks all read
      // who follows whom: refresh them so going back does not show the old state.
      queryClient.invalidateQueries({ queryKey: ["petProfile"] });
      queryClient.invalidateQueries({ queryKey: ["posts", "feed"] });
      queryClient.invalidateQueries({ queryKey: ["friend-streaks"] });
    } catch (e) {
      // Revert the optimistic flip on failure, and say why.
      setFollowState((s) => ({ ...s, [row.id]: wasFollowing }));
      alertFollowFailure(t, e, currentPet?.name);
    } finally {
      pendingRef.current.delete(row.id);
    }
  };

  const openProfile = (row) => {
    router.push({
      pathname: "/pet-profile",
      params: {
        petId: String(row.id),
        dogName: row.name || "",
        petHandle: row.handle || "",
        avatar: row.avatar_url || "",
        ownerName: row.owner_name || "",
      },
    });
  };

  const renderRow = ({ item }) => {
    const isSelf = item.id === viewerPetId;
    const following = !!followState[item.id];
    return (
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingVertical: 10,
          paddingHorizontal: 16,
          gap: 12,
        }}
      >
        <TouchableOpacity
          testID={`follow-row-${item.id}`}
          onPress={() => openProfile(item)}
          accessibilityRole="button"
          activeOpacity={0.85}
          style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: 1 }}
        >
          <PetAvatar uri={item.avatar_url || undefined} name={item.name} size={46} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: "800", color: C.warmBrown }}>
              {item.name || t("follows.petFallback")}
            </Text>
            {!!item.handle && (
              <Text style={{ fontSize: 13, color: C.mutedBrown }}>
                @{item.handle}
              </Text>
            )}
          </View>
        </TouchableOpacity>

        {!isSelf && !!viewerPetId && (
          <TouchableOpacity
            testID={`follow-toggle-${item.id}`}
            onPress={() => toggleFollow(item)}
            accessibilityRole="button"
            accessibilityState={{ selected: following }}
            activeOpacity={0.85}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 14,
              paddingVertical: 8,
              minHeight: 44,
              borderRadius: 14,
              backgroundColor: following ? C.sand : C.coral,
              borderWidth: following ? 1.5 : 0,
              borderColor: C.peach,
            }}
          >
            <PawPrint size={15} color={following ? C.mutedBrown : "#FFF"} />
            <Text
              style={{
                fontSize: 13,
                fontWeight: "800",
                color: following ? C.mutedBrown : "#FFF",
              }}
            >
              {following ? t("storefront.follow.following") : t("storefront.follow.follow")}
            </Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const emptyText =
    query.trim().length > 0
      ? t("follows.noMatches")
      : rel === "following"
        ? t("follows.notFollowing")
        : t("follows.noFollowers");

  return (
    <View style={{ flex: 1, backgroundColor: C.cream }}>
      {/* Header */}
      <View
        style={{
          paddingTop: insets.top,
          paddingHorizontal: 16,
          paddingBottom: 12,
          backgroundColor: C.card,
          flexDirection: "row",
          alignItems: "center",
          borderBottomWidth: 1,
          borderBottomColor: C.peach,
        }}
      >
        <TouchableOpacity
          onPress={() => goBackOr(router, "/(tabs)")}
          accessibilityRole="button"
          style={{ flexDirection: "row", alignItems: "center", gap: 4, padding: 6, minHeight: 44 }}
        >
          <ChevronLeft size={22} color={C.coral} />
          <Text style={{ flexShrink: 1, color: C.coral, fontWeight: "700", fontSize: 15 }}>
            {t("common.back")}
          </Text>
        </TouchableOpacity>
        <Text
          style={{
            flex: 1,
            textAlign: "center",
            fontSize: 17,
            fontWeight: "800",
            color: C.warmBrown,
            marginRight: 70,
          }}
        >
          {title}
        </Text>
      </View>

      {/* Search */}
      <View style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            backgroundColor: C.sand,
            borderRadius: 14,
            paddingHorizontal: 12,
            paddingVertical: 10,
          }}
        >
          <Search size={18} color={C.mutedBrown} />
          <TextInput
            accessibilityLabel={t("follows.searchPlaceholder")}
            testID="follows-search"
            value={query}
            onChangeText={setQuery}
            placeholder={t("follows.searchPlaceholder")}
            placeholderTextColor={C.mutedBrown}
            style={{ flex: 1, fontSize: 15, color: C.warmBrown }}
          />
        </View>
      </View>

      <FlatList
        data={filtered}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        keyExtractor={(item) => String(item.id)}
        renderItem={renderRow}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        ListEmptyComponent={
          isLoading ? (
            <ActivityIndicator testID="follows-loading" color={C.coral} style={{ marginTop: 40 }} />
          ) : isError && data === undefined ? (
            // Only with nothing cached: after a failed refresh, a search with no match reads "no results", not an error.
            // (AUDIT A-33) A failed load used to read as "no follows"; show a
            // retryable error instead.
            <View testID="follows-error" style={{ alignItems: "center", marginTop: 40 }}>
              <Text style={{ textAlign: "center", color: C.mutedBrown, fontSize: 14, marginBottom: 12 }}>
                {t("common.somethingWrong")}
              </Text>
              <TouchableOpacity
                onPress={() => refetch()}
                accessibilityRole="button"
                style={{ backgroundColor: C.coral, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 20, minHeight: 44, justifyContent: "center" }}
              >
                <Text style={{ color: COLORS.cream, fontWeight: "700" }}>{t("common.retry")}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <Text
              testID="follows-empty"
              style={{
                textAlign: "center",
                color: C.mutedBrown,
                marginTop: 40,
                fontSize: 14,
              }}
            >
              {emptyText}
            </Text>
          )
        }
      />
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
