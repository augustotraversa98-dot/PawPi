import React, { useState, useEffect, useRef, useCallback, memo } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Platform,
  KeyboardAvoidingView,
  Alert,
  ActivityIndicator,
} from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Megaphone, Send, Trash2 } from "lucide-react-native";
import { COLORS } from "@/constants/colors";
import { PawMark } from "@/components/ui";
import {
  usePostBarks,
  useCreateBark,
  useDeleteBark,
} from "@/hooks/useFeedPosts";
import { useMyProfileId } from "@/hooks/useUserProfile";
import { PetAvatar } from "@/components/Pets/PetAvatar";
import { ModerationMenu } from "@/components/moderation/ModerationMenu";
import { useTranslation } from "react-i18next";
import { speciesT } from "@/utils/speciesCopy";
import { ownerDisplayName } from "@/utils/ownerDisplayName";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { formatRelativeTime } from "@/utils/relativeTime";
import { SheetModal } from "@/components/SheetModal";
import useDiscardGuard from "@/hooks/useDiscardGuard";

// A comment is a short reply; the API has no limit of its own, so the field keeps one.
const MAX_BARK_LENGTH = 1000;

// Long enough for the sheet's slide-in to finish.
export const FOCUS_AFTER_OPEN_MS = 350;

export const BarkModal = memo(function BarkModal({
  visible,
  post,
  onClose,
  onBarkAdded,
  // The user tapped "Add a bark": open with the keyboard up, ready to type (QA 2026-12-12 R2-03).
  // Otherwise (the count, the feed icon) it opens to read, without the keyboard (ticket 2.63).
  focusInput = false,
}) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const inputRef = useRef(null);

  // Fetch barks from database
  const { data: barks = [], isLoading, refetch } = usePostBarks(post?.id);

  // Create + delete bark mutations
  const createBarkMutation = useCreateBark(post?.id);
  const deleteBarkMutation = useDeleteBark(post?.id);

  // My own profile id — so a comment I authored shows Delete (and never a Block-me).
  const { data: myProfileId } = useMyProfileId({ enabled: !!visible });

  // Confirm + delete one of MY OWN comments (A3 — Apple-1.2 delete-your-own-content).
  const handleDeleteBark = useCallback(
    (barkId) => {
      Alert.alert(
        t("moderation.deleteCommentTitle"),
        t("moderation.deleteCommentBody"),
        [
          { text: t("common.cancel"), style: "cancel" },
          {
            text: t("common.delete"),
            style: "destructive",
            // A failed delete used to do nothing at all (the comment just stayed); say so.
            onPress: () =>
              deleteBarkMutation.mutate(barkId, {
                onError: (error) =>
                  Alert.alert(t("common.error"), friendlyErrorMessage(error, "feed.deleteBarkFailed")),
              }),
          },
        ],
      );
    },
    [deleteBarkMutation, t],
  );

  // Keyed on the post ID, not the post object: a caller that passes a fresh copy of the same post (a feed refetch)
  // used to wipe the comment being typed and refetch again.
  const postId = post?.id;
  useEffect(() => {
    if (visible && postId != null) {
      setText("");
      refetch();
      // Ticket 2.63: do NOT auto-focus when opened to read. The field renders ready; tapping it
      // raises the keyboard as a deliberate second step (no jank on open).
    }
  }, [visible, postId, refetch]);

  // Opened to write: focus once the sheet has slid in (focusing mid-animation drops the keyboard).
  useEffect(() => {
    if (!visible || !focusInput) return undefined;
    const timer = setTimeout(() => inputRef.current?.focus?.(), FOCUS_AFTER_OPEN_MS);
    return () => clearTimeout(timer);
  }, [visible, focusInput]);

  // A double tap on Send (or Send + the keyboard's send key) before isPending re-renders posted the comment twice.
  const sendingRef = useRef(false);
  const handleSend = useCallback(async () => {
    const trimmed = text.trim();
    if (!trimmed || !post || sendingRef.current) return;

    sendingRef.current = true;
    try {
      await createBarkMutation.mutateAsync(trimmed);
      setText("");
      // Success - bark saved, UI will update automatically
      if (onBarkAdded) onBarkAdded(post.id, barks.length + 1);
    } catch (error) {
      console.error("Error creating bark:", error);
      Alert.alert(t("feed.errorSaveTitle"), friendlyErrorMessage(error, "feed.errorSaveBody"));
    } finally {
      sendingRef.current = false;
    }
  }, [text, post, createBarkMutation, barks.length, onBarkAdded, t]);

  // A half-typed comment is never dropped silently: Back (after hiding the keyboard) or a tap outside asks first
  // (Android QA 2026-12-12, R2-01).
  const requestClose = useDiscardGuard({ isDirty: () => text.trim().length > 0, onClose });

  if (!post) return null;

  return (
    <SheetModal visible={visible} animationType="slide" transparent onRequestClose={requestClose}>
      <KeyboardAvoidingView
        style={{ flex: 1, justifyContent: "flex-end" }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {/* Dim backdrop */}
        <TouchableOpacity
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "transparent" /* dim drawn by SheetModal */,
          }}
          activeOpacity={1}
          onPress={requestClose}
          accessibilityRole="button"
          accessibilityLabel={t("common.close")}
        />

        <View
          style={{
            backgroundColor: COLORS.cream,
            borderTopLeftRadius: 30,
            borderTopRightRadius: 30,
            maxHeight: "80%",
            paddingBottom: insets.bottom + 8,
          }}
        >
          {/* Handle */}
          <View
            style={{ alignItems: "center", paddingTop: 12, paddingBottom: 2 }}
          >
            <View
              style={{
                width: 38,
                height: 4,
                borderRadius: 2,
                backgroundColor: COLORS.peach,
              }}
            />
          </View>

          {/* Compact post header */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              padding: 16,
              borderBottomWidth: 1,
              borderBottomColor: COLORS.peach,
              gap: 12,
            }}
          >
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                borderWidth: 2,
                borderColor: COLORS.coral,
                overflow: "hidden",
              }}
            >
              <PetAvatar
                uri={post.pet_avatar || post.avatar || undefined}
                name={post.pet_name || post.dogName}
                size={36}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontWeight: "800",
                  fontSize: 15,
                  color: COLORS.warmBrown,
                }}
              >
                {post.pet_name || post.dogName}
              </Text>
              <Text
                style={{ fontSize: 12, color: COLORS.mutedBrown, marginTop: 1 }}
                numberOfLines={1}
              >
                {post.caption}
              </Text>
            </View>
            <View
              style={{
                backgroundColor: COLORS.sand,
                borderRadius: 10,
                paddingHorizontal: 10,
                paddingVertical: 5,
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
              }}
            >
              <Megaphone size={13} color={COLORS.terracotta} />
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "700",
                  color: COLORS.terracotta,
                }}
              >
                {speciesT(t, post.pet_species, "feed.barkModal.barksCount", { count: barks.length })}
              </Text>
            </View>
          </View>

          {/* Comments list */}
          <ScrollView
            style={{ flexGrow: 0, maxHeight: 280 }}
            contentContainerStyle={{ padding: 16 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {isLoading ? (
              <View style={{ alignItems: "center", paddingVertical: 30 }}>
                <ActivityIndicator size="small" color={COLORS.coral} />
              </View>
            ) : barks.length === 0 ? (
              <View style={{ alignItems: "center", paddingVertical: 30 }}>
                <PawMark size={32} color={COLORS.coral} />
                <Text
                  style={{
                    color: COLORS.mutedBrown,
                    fontSize: 14,
                    marginTop: 10,
                    fontWeight: "600",
                  }}
                >
                  {speciesT(t, post.pet_species, "feed.barkModal.beFirst")}
                </Text>
              </View>
            ) : (
              barks.map((bark) => (
                <View
                  key={bark.id}
                  style={{
                    flexDirection: "row",
                    marginBottom: 16,
                    alignItems: "flex-start",
                    gap: 10,
                  }}
                >
                  <PetAvatar uri={bark.pet_avatar_url} size={34} />
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: COLORS.card,
                      borderRadius: 14,
                      padding: 12,
                      borderWidth: 1,
                      borderColor: COLORS.peach,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        marginBottom: 4,
                      }}
                    >
                      <Text
                        style={{
                          flexShrink: 1,
                          fontSize: 12,
                          fontWeight: "800",
                          color: COLORS.coral,
                        }}
                      >
                        {bark.pet_handle ? `@${bark.pet_handle}` : ownerDisplayName(bark.username, t)}
                      </Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={{ fontSize: 11, color: COLORS.mutedBrown }}>
                          {/* "just now", "5m", "yesterday", then a date: like posts (a comment from seconds ago showed a date, R2-15). */}
                          {formatRelativeTime(bark.created_at, { t })}
                        </Text>
                        {myProfileId != null && bark.user_id === myProfileId ? (
                          // My own comment: Delete-your-own-content (A3).
                          <TouchableOpacity
                            onPress={() => handleDeleteBark(bark.id)}
                            accessibilityRole="button"
                            accessibilityLabel={t("moderation.deleteCommentA11y")}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          >
                            <Trash2 size={15} color={COLORS.mutedBrown} />
                          </TouchableOpacity>
                        ) : (
                          // Someone else's comment: Report + Block the commenter (Apple 1.2).
                          <ModerationMenu
                            targetType="bark"
                            targetId={bark.id}
                            authorUserId={bark.user_id}
                            iconSize={15}
                          />
                        )}
                      </View>
                    </View>
                    <Text
                      style={{
                        fontSize: 14,
                        color: COLORS.warmBrown,
                        lineHeight: 20,
                      }}
                    >
                      {bark.text}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </ScrollView>

          {/* Text input row */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 16,
              paddingVertical: 12,
              borderTopWidth: 1,
              borderTopColor: COLORS.peach,
              gap: 10,
              backgroundColor: COLORS.card,
            }}
          >
            <TextInput
              accessibilityLabel={speciesT(t, post.pet_species, "feed.barkModal.placeholder", { name: post.pet_name || post.dogName })}
              ref={inputRef}
              testID="bark-input"
              style={{
                flex: 1,
                backgroundColor: COLORS.sand,
                borderRadius: 22,
                paddingHorizontal: 16,
                paddingVertical: 11,
                fontSize: 14,
                color: COLORS.warmBrown,
                borderWidth: 1.5,
                borderColor: COLORS.peach,
                maxHeight: 90,
              }}
              placeholder={speciesT(t, post.pet_species, "feed.barkModal.placeholder", { name: post.pet_name || post.dogName })}
              placeholderTextColor={COLORS.mutedBrown}
              value={text}
              onChangeText={setText}
              multiline
              maxLength={MAX_BARK_LENGTH}
              returnKeyType="send"
              onSubmitEditing={handleSend}
              blurOnSubmit={false}
              editable={!createBarkMutation.isPending}
            />
            <TouchableOpacity
              onPress={handleSend}
              disabled={!text.trim() || createBarkMutation.isPending}
              testID="bark-send"
              accessibilityRole="button"
              accessibilityLabel={speciesT(t, post.pet_species, "feed.barkModal.sendA11y")}
              accessibilityState={{ disabled: !text.trim() || createBarkMutation.isPending }}
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor:
                  text.trim() && !createBarkMutation.isPending
                    ? COLORS.coral
                    : COLORS.peach,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              {createBarkMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFF" />
              ) : (
                <Send size={18} color="#FFF" />
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SheetModal>
  );
});
