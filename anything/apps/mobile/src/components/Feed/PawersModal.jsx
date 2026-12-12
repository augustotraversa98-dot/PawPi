import React, { memo, useCallback } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/colors";
import { PawMark } from "@/components/ui";
import { PetAvatar } from "@/components/Pets/PetAvatar";
import { usePostPawers } from "@/hooks/useFeedPosts";
import { ownerDisplayName } from "@/utils/ownerDisplayName";
import { SheetModal } from "@/components/SheetModal";

// Who pawed a post: opened by a long press on the "patitas" count (feed card and post detail, Tats 2026-12-12).
// Each row is the pawer's pet (the same identity a bark shows) and opens that pet's profile; someone with no pet
// shows as their own name and isn't tappable.
export const PawersModal = memo(function PawersModal({ visible, postId, onClose, onBeforeNavigate }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const router = useRouter();
  const { data: pawers = [], isLoading, isError, refetch } = usePostPawers(postId, {
    enabled: !!visible,
  });

  const openPet = useCallback(
    (petId) => {
      onClose?.();
      // Opened from a sheet (post detail): close that too, or the profile would open hidden under it.
      onBeforeNavigate?.();
      router.push({ pathname: "/pet-profile", params: { petId: String(petId) } });
    },
    [onClose, onBeforeNavigate, router],
  );

  if (!postId) return null;

  return (
    <SheetModal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        <TouchableOpacity
          testID="pawers-backdrop"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "transparent" /* dim drawn by SheetModal */,
          }}
          activeOpacity={1}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t("common.close")}
        />
        <View
          testID="pawers-sheet"
          style={{
            backgroundColor: COLORS.cream,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            maxHeight: "70%",
            paddingBottom: insets.bottom + 8,
          }}
        >
          <View style={{ alignItems: "center", paddingTop: 12, paddingBottom: 2 }}>
            <View style={{ width: 38, height: 4, borderRadius: 2, backgroundColor: COLORS.peach }} />
          </View>
          <Text
            accessibilityRole="header"
            style={{
              fontSize: 17,
              fontWeight: "800",
              color: COLORS.warmBrown,
              textAlign: "center",
              paddingVertical: 12,
              borderBottomWidth: 1,
              borderBottomColor: COLORS.peach,
            }}
          >
            {t("feed.pawersModal.title")}
          </Text>

          <ScrollView
            contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 8 }}
            showsVerticalScrollIndicator={false}
          >
            {isLoading ? (
              <View style={{ alignItems: "center", paddingVertical: 30 }}>
                <ActivityIndicator size="small" color={COLORS.coral} />
              </View>
            ) : isError ? (
              <View style={{ alignItems: "center", paddingVertical: 30, gap: 12 }}>
                <Text style={{ color: COLORS.mutedBrown, fontSize: 14, fontWeight: "600" }}>
                  {t("feed.pawersModal.loadFailed")}
                </Text>
                <TouchableOpacity
                  onPress={() => refetch()}
                  accessibilityRole="button"
                  style={{ paddingHorizontal: 16, paddingVertical: 10 }}
                >
                  <Text style={{ color: COLORS.coral, fontWeight: "800" }}>
                    {t("feed.pawersModal.retry")}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : pawers.length === 0 ? (
              <View style={{ alignItems: "center", paddingVertical: 30 }}>
                <PawMark size={32} color={COLORS.coral} />
                <Text style={{ color: COLORS.mutedBrown, fontSize: 14, marginTop: 10, fontWeight: "600" }}>
                  {t("feed.pawersModal.empty")}
                </Text>
              </View>
            ) : (
              pawers.map((p) => {
                const hasPet = p.pet_id != null;
                const primary = hasPet ? p.pet_name : ownerDisplayName(p.username, t);
                const secondary = hasPet && p.pet_handle ? `@${p.pet_handle}` : null;
                return (
                  <TouchableOpacity
                    key={p.user_id}
                    testID={`pawer-row-${p.user_id}`}
                    disabled={!hasPet}
                    onPress={hasPet ? () => openPet(p.pet_id) : undefined}
                    accessibilityRole={hasPet ? "button" : undefined}
                    accessibilityLabel={secondary ? `${primary}, ${secondary}` : primary}
                    style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 6 }}
                  >
                    <PetAvatar
                      uri={(hasPet ? p.pet_avatar_url : p.avatar_url) || undefined}
                      name={primary}
                      size={40}
                    />
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: "800", color: COLORS.warmBrown }}>
                        {primary}
                      </Text>
                      {secondary ? (
                        <Text numberOfLines={1} style={{ fontSize: 13, color: COLORS.mutedBrown, marginTop: 1 }}>
                          {secondary}
                        </Text>
                      ) : null}
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
    </SheetModal>
  );
});

export default PawersModal;
