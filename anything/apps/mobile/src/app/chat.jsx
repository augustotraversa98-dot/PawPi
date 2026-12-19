import { formatChatStamp } from "@/utils/chatStamp";
import { withFriendlyError } from "@/utils/withFriendlyError";
import React, { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Pressable,
} from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronLeft, Send, ImageIcon, User } from "lucide-react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { goBackOr } from "@/utils/navigationBack";
import { COLORS } from "@/constants/colors";
import { TYPE, RADIUS, SPACING, MATERIALS, BLUR } from "@/constants/theme";
import { PressableScale, GlassSurface, ImageLightbox } from "@/components/ui";
import * as ImagePicker from "expo-image-picker";
import { useDMMessages, useSendDM, useMarkDMRead, useStartDM } from "@/hooks/useDMs";
import { useTranslation } from "react-i18next";
import { ModerationMenu } from "@/components/moderation/ModerationMenu";
import useUpload from "@/utils/useUpload";
import { alertError } from "@/utils/appAlert";
import KeyboardAvoidingAnimatedView from "@/components/KeyboardAvoidingAnimatedView";
import useKeyboardMetrics from "@/hooks/useKeyboardMetrics";
import ChatSafetyHint from "@/components/ChatSafetyHint";
import { asksForSecrets, containsCardNumber } from "@/utils/paymentSafety";

// Owner↔owner conversation on REAL data (ticket 2.27). Messages come from the API
// (newest-first → reversed for display); a message isMine when its sender isn't the
// other participant. Mark-read on open; short-poll while open.
// Older messages carry their day too ("22 ago, 13:51"), not only the time.
const formatTime = (timestamp) => formatChatStamp(timestamp);

export default function ChatScreen() {
  const insets = useSafeAreaInsets();
  // The keyboard covers the nav-bar / home-indicator area: no bottom inset under the box while
  // it is up (F-11, the gap above the keyboard).
  const { keyboardVisible } = useKeyboardMetrics();
  const router = useRouter();
  const params = useLocalSearchParams();
  const { t } = useTranslation();
  const threadParam = Array.isArray(params.threadId)
    ? params.threadId[0]
    : params.threadId;
  const otherUserId = Array.isArray(params.otherUserId)
    ? params.otherUserId[0]
    : params.otherUserId;

  // Perf audit 2026-10-23 (F8.2): the "Message" buttons used to await POST /api/dm-threads (1-2 s) BEFORE pushing this
  // screen, so the tap showed nothing. They now push straight away with only `otherUserId`; this screen gets-or-creates
  // the 1:1 thread itself and shows the spinner meanwhile. A caller that already knows the thread still passes
  // `threadId` and skips the request.
  const startDM = useStartDM();
  const [resolvedThreadId, setResolvedThreadId] = useState(null);
  const [resolveFailed, setResolveFailed] = useState(false);
  // Bumped by Retry after a failed get-or-create: re-runs the effect below (there was no Retry before).
  const [resolveAttempt, setResolveAttempt] = useState(0);
  useEffect(() => {
    if (threadParam || !otherUserId) return undefined;
    let cancelled = false;
    startDM
      .mutateAsync({ otherUserId })
      .then((res) => {
        if (cancelled) return;
        if (res?.thread?.id != null) setResolvedThreadId(String(res.thread.id));
        else setResolveFailed(true);
      })
      .catch(() => {
        if (!cancelled) setResolveFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadParam, otherUserId, resolveAttempt]);
  const threadId = threadParam || resolvedThreadId;
  // A link with neither a thread nor a person has nothing to open: say so instead of spinning forever (R4-2-07).
  const noConversation = !threadParam && !otherUserId;
  const resolvingThread = !threadId && !resolveFailed && !noConversation;
  const otherName = params.otherName || t("common.petParent");
  const otherAvatar = params.otherAvatar;
  const otherPetId = Array.isArray(params.otherPetId) ? params.otherPetId[0] : params.otherPetId;

  const [text, setText] = useState("");
  const [viewerUri, setViewerUri] = useState(null);
  const draftHasCard = containsCardNumber(text);
  const scrollViewRef = useRef(null);

  const { data: rawMessages, isLoading, isError: messagesFailed, refetch } = useDMMessages(threadId);
  // A thread that cannot be read (someone else's, deleted, offline) is an error, not "say hello" (R4-2-07).
  const loadFailed = messagesFailed && !rawMessages;
  const send = useSendDM(threadId);
  const markRead = useMarkDMRead();
  const [upload, { loading: uploading }] = useUpload();

  // API returns newest-first; show oldest→newest.
  const messages = [...(rawMessages || [])].reverse();

  // Mark read on open + whenever new messages arrive.
  useEffect(() => {
    if (threadId) markRead.mutate(threadId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, rawMessages?.length]);

  useEffect(() => {
    setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: true }), 100);
  }, [messages.length]);

  const onSendFailed = (error) => alertError(error, "common.pleaseTryAgain");

  // One tap, one message: isPending only disables Send after a re-render, so a fast double tap on a busy phone
  // (both taps delivered before React commits) sent the same message twice. The ref closes that gap.
  const sendingRef = useRef(false);
  const handleSend = () => {
    const trimmed = text.trim();
    // A card number never leaves the phone (the server refuses it too): the hint above the box says why.
    if (!trimmed || !threadId || sendingRef.current || containsCardNumber(trimmed)) return;
    sendingRef.current = true;
    // A refused/failed message used to do nothing at all; say so (the draft stays in the box).
    send.mutate(
      { body: trimmed },
      {
        onSuccess: () => setText(""),
        onError: onSendFailed,
        onSettled: () => {
          sendingRef.current = false;
        },
      },
    );
  };

  const handleImagePick = withFriendlyError(async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [4, 3],
      quality: 0.8,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    const res = await upload({ reactNativeAsset: asset });
    // A failed upload used to do nothing at all; say so (the wrapper shows the friendly message).
    if (!res?.url) throw new Error("upload failed");
    send.mutate({ image_url: res.url }, { onError: onSendFailed });
  });

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <GlassSurface
        intensity={BLUR.thick}
        style={{ borderBottomWidth: 1, borderColor: MATERIALS.glassBorder }}
        contentStyle={{
          paddingTop: insets.top + 6,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACING.md,
        }}
      >
        <PressableScale
          testID="chat-back"
          onPress={() => goBackOr(router, "/messages")}
          accessibilityRole="button"
          accessibilityLabel={t("common.back")}
        >
          <ChevronLeft size={24} color={COLORS.coral} />
        </PressableScale>
        {otherAvatar ? (
          <PressableScale
            testID="chat-open-avatar"
            onPress={() => setViewerUri(otherAvatar)}
            accessibilityRole="button"
            accessibilityLabel={t("common.viewPhoto")}
          >
            <Image
              source={{ uri: otherAvatar }}
              style={{
                width: 42,
                height: 42,
                borderRadius: 21,
                borderWidth: 2,
                borderColor: COLORS.coral,
              }}
              transition={100}
            />
          </PressableScale>
        ) : (
          <View
            style={{
              width: 42,
              height: 42,
              borderRadius: 21,
              backgroundColor: COLORS.sand,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <User size={20} color={COLORS.coral} />
          </View>
        )}
        {/* Tapping the person opens their profile: their (main) pet's page, a person's public face in PawPi. */}
        {otherPetId ? (
          <PressableScale
            testID="chat-open-profile"
            onPress={() => router.push({ pathname: "/pet-profile", params: { petId: String(otherPetId) } })}
            accessibilityRole="link"
            accessibilityLabel={t("messagesScreen.openProfile", { name: otherName })}
            style={{ flex: 1 }}
          >
            <Text style={[TYPE.headline, { fontWeight: "800", color: COLORS.warmBrown }]} numberOfLines={1}>
              {otherName}
            </Text>
          </PressableScale>
        ) : (
          <Text
            style={[TYPE.headline, { fontWeight: "800", color: COLORS.warmBrown, flex: 1 }]}
            numberOfLines={1}
          >
            {otherName}
          </Text>
        )}
        {/* Block the other participant (T4). Blocking stops messages both ways (T3). */}
        <ModerationMenu
          authorUserId={otherUserId ? Number(otherUserId) : null}
          onBlocked={() => goBackOr(router, "/messages")}
        />
      </GlassSurface>

      {/* The old RN KeyboardAvoidingView had keyboardVerticalOffset={insets.top + 60}, but its frame
          is measured below the header already, so the header was counted twice and the box sat
          ~100pt above the keyboard; on Android edge-to-edge "height" is also unreliable. Same
          device-verified wrapper as the forum reply box and provider chat (#945, #950). */}
      <KeyboardAvoidingAnimatedView testID="chat-keyboard-view" style={{ flex: 1 }} behavior="padding">
        <ScrollView
          ref={scrollViewRef}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingVertical: 16, paddingHorizontal: 16 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          // The list shrinks when the keyboard lifts the composer: keep the newest message in view.
          onLayout={() => scrollViewRef.current?.scrollToEnd({ animated: false })}
        >
          {isLoading || resolvingThread ? (
            <View style={{ alignItems: "center", paddingVertical: 40 }}>
              <ActivityIndicator color={COLORS.coral} />
            </View>
          ) : resolveFailed || noConversation || loadFailed ? (
            <View testID="chat-load-error" style={{ alignItems: "center", paddingVertical: 40 }}>
              <Text style={[TYPE.subhead, { fontWeight: "500", color: COLORS.mutedBrown, textAlign: "center" }]}>
                {t("common.somethingWrong")}
              </Text>
              {loadFailed || resolveFailed ? (
                <PressableScale
                  testID="chat-retry"
                  onPress={() => {
                    if (resolveFailed) {
                      setResolveFailed(false);
                      setResolveAttempt((n) => n + 1);
                    } else {
                      refetch();
                    }
                  }}
                  accessibilityRole="button"
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                  style={{ marginTop: SPACING.md, paddingVertical: SPACING.sm, paddingHorizontal: SPACING.lg }}
                >
                  <Text style={[TYPE.subhead, { fontWeight: "700", color: COLORS.coral }]}>{t("common.retry")}</Text>
                </PressableScale>
              ) : null}
            </View>
          ) : messages.length === 0 ? (
            <View style={{ alignItems: "center", paddingVertical: 40 }}>
              <Text style={[TYPE.subhead, { fontWeight: "500", color: COLORS.mutedBrown }]}>
                {t("screensUi.chat.sayHelloToStartThe")}
              </Text>
            </View>
          ) : (
            messages.map((m, index) => {
              const isMine = String(m.sender_user_id) !== String(otherUserId);
              const prev = messages[index - 1];
              const showTime =
                !prev ||
                new Date(m.created_at) - new Date(prev.created_at) > 5 * 60 * 1000;
              return (
                <View key={m.id} style={{ marginBottom: SPACING.md }}>
                  {showTime && (
                    <Text
                      style={[
                        TYPE.caption,
                        {
                          letterSpacing: 0,
                          fontWeight: "500",
                          textAlign: "center",
                          color: COLORS.mutedBrown,
                          marginBottom: SPACING.md,
                        },
                      ]}
                    >
                      {formatTime(m.created_at)}
                    </Text>
                  )}
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: isMine ? "flex-end" : "flex-start",
                    }}
                  >
                    {m.image_url ? (
                      <Pressable
                        onPress={() => setViewerUri(m.image_url)}
                        accessibilityRole="button"
                        accessibilityLabel={t("common.viewPhoto")}
                        style={{
                          maxWidth: "70%",
                          backgroundColor: isMine ? COLORS.coral : COLORS.card,
                          borderRadius: RADIUS.card,
                          overflow: "hidden",
                          borderWidth: 1,
                          borderColor: isMine ? COLORS.coral : MATERIALS.hairline,
                        }}
                      >
                        <Image
                          source={{ uri: m.image_url }}
                          style={{ width: 200, height: 150 }}
                          contentFit="cover"
                          transition={100}
                        />
                      </Pressable>
                    ) : (
                      <View
                        style={{
                          maxWidth: "70%",
                          backgroundColor: isMine ? COLORS.coral : COLORS.card,
                          borderRadius: RADIUS.card,
                          padding: SPACING.md,
                          borderWidth: 1,
                          borderColor: isMine ? COLORS.coral : MATERIALS.hairline,
                        }}
                      >
                        <Text
                          style={[
                            TYPE.body,
                            { color: isMine ? "#FFF" : COLORS.warmBrown, lineHeight: 21 },
                          ]}
                        >
                          {m.body}
                        </Text>
                      </View>
                    )}
                  </View>
                  {!isMine && asksForSecrets(m.body) ? <ChatSafetyHint variant="received" /> : null}
                </View>
              );
            })
          )}
        </ScrollView>

        {draftHasCard ? <ChatSafetyHint variant="composer" /> : null}
        <GlassSurface
          intensity={BLUR.thick}
          style={{ borderTopWidth: 1, borderColor: MATERIALS.glassBorder }}
          contentStyle={{
            paddingHorizontal: SPACING.lg,
            paddingVertical: SPACING.md,
            paddingBottom: (keyboardVisible ? 0 : insets.bottom) + SPACING.md,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACING.sm,
          }}
        >
          <PressableScale
            onPress={handleImagePick}
            disabled={uploading}
            accessibilityRole="button"
            accessibilityLabel={t("common.attachPhoto")}
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              backgroundColor: MATERIALS.surfaceSunken,
              justifyContent: "center",
              alignItems: "center",
              borderWidth: 1,
              borderColor: MATERIALS.hairline,
            }}
          >
            {uploading ? (
              <ActivityIndicator size="small" color={COLORS.coral} />
            ) : (
              <ImageIcon size={18} color={COLORS.coral} />
            )}
          </PressableScale>

          <TextInput
            accessibilityLabel={t("screensUi.chat.sendAMessage")}
            style={[
              TYPE.body,
              {
                flex: 1,
                backgroundColor: MATERIALS.surfaceSunken,
                borderRadius: RADIUS.chip,
                paddingHorizontal: SPACING.lg,
                paddingVertical: 11,
                color: COLORS.warmBrown,
                borderWidth: 1.5,
                borderColor: MATERIALS.hairline,
                maxHeight: 90,
              },
            ]}
            placeholder={t("screensUi.chat.sendAMessage")}
            placeholderTextColor={COLORS.mutedBrown}
            value={text}
            onChangeText={setText}
            multiline
            returnKeyType="send"
            onSubmitEditing={handleSend}
            blurOnSubmit={false}
          />

          <PressableScale accessibilityLabel={t("common.send")}
            onPress={handleSend}
            // No thread yet (still opening, or it failed): Send would silently do nothing.
            disabled={!text.trim() || send.isPending || !threadId || draftHasCard}
            accessibilityRole="button"
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              backgroundColor: text.trim() && !draftHasCard ? COLORS.coral : COLORS.peach,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <Send size={18} color="#FFF" />
          </PressableScale>
        </GlassSurface>
      </KeyboardAvoidingAnimatedView>
      <ImageLightbox uri={viewerUri} onClose={() => setViewerUri(null)} />
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
