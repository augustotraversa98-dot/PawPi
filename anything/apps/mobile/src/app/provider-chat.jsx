import { formatChatStamp } from "@/utils/chatStamp";
import { withFriendlyError } from "@/utils/withFriendlyError";
import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Pressable,
} from "react-native";
import KeyboardAvoidingAnimatedView from "@/components/KeyboardAvoidingAnimatedView";
import useKeyboardMetrics from "@/hooks/useKeyboardMetrics";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft, Send, ImageIcon } from "lucide-react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { goBackOr } from "@/utils/navigationBack";
import * as ImagePicker from "expo-image-picker";
import { COLORS } from "@/constants/colors";
import { TYPE, RADIUS, SPACING, MATERIALS, BLUR } from "@/constants/theme";
import { PressableScale, GlassSurface, ImageLightbox } from "@/components/ui";
import {
  useThreadMessages,
  useSendMessage,
  useMarkThreadRead,
} from "@/hooks/useProviders";
import useUpload from "@/utils/useUpload";
import { useTranslation } from "react-i18next";
import { alertError } from "@/utils/appAlert";
import { useMyProfileId } from "@/hooks/useUserProfile";
import ChatSafetyHint from "@/components/ChatSafetyHint";
import { asksForSecrets, containsCardNumber } from "@/utils/paymentSafety";

// Shared owner↔provider conversation view (Phase 2 ticket 2.5; generalized for business mode
// v2). Reads one thread's messages (polled), sends text, and attaches an image via the SHARED
// Supabase Storage upload path (useUpload). The message read/send/mark-read layer is side-
// agnostic, so BOTH perspectives use this one screen — only "who is me" differs:
//   • OWNER side (provider-messages) passes `ownerUserId` — the owner IS the current user, so
//     their messages are "mine" (right-aligned) and the header shows the provider's name.
//   • PROVIDER/staff side (business → messages) passes `meUserId` (the staff member's own
//     user_profiles id) + `title` (the customer's name) — their messages are "mine"; the
//     owner's are the other party.
// `mineId` prefers meUserId; falls back to ownerUserId so the owner surface is unchanged.
const one = (v) => (Array.isArray(v) ? v[0] : v);

function formatTime(ts) {
  if (!ts) return "";
  return formatChatStamp(ts); // older messages carry their day too
}

export default function ProviderChatScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  // No nav-bar inset under the composer while the keyboard covers that area (F-11).
  const { keyboardVisible } = useKeyboardMetrics();
  const router = useRouter();
  const params = useLocalSearchParams();
  const threadId = Array.isArray(params.threadId) ? params.threadId[0] : params.threadId;
  const providerName = Array.isArray(params.providerName)
    ? params.providerName[0]
    : params.providerName;
  const ownerUserId = Array.isArray(params.ownerUserId)
    ? params.ownerUserId[0]
    : params.ownerUserId;
  // Business-mode extras (optional; absent on the owner surface): the current staff member's
  // own profile id, and the counterparty (customer) name for the header.
  const meUserId = Array.isArray(params.meUserId) ? params.meUserId[0] : params.meUserId;
  const title = Array.isArray(params.title) ? params.title[0] : params.title;
  // Who the header name opens: the business's public page (owner side) or the customer's pet (business side).
  const providerSlug = one(params.providerSlug);
  const ownerPetId = one(params.ownerPetId);
  // Business side = the link carries a meUserId param at all (even an empty one, when the staff
  // member's profile id had not loaded yet at tap time). Then "me" is the staff member: use the
  // passed id, else look it up here, so their replies are never drawn as the customer's.
  // Owner side (no meUserId param): "me" is the owner.
  const isBusinessSide = meUserId !== undefined;
  const { data: myProfileId } = useMyProfileId({ enabled: isBusinessSide && !meUserId });
  const mineId = isBusinessSide
    ? meUserId || (myProfileId != null ? String(myProfileId) : undefined)
    : ownerUserId;

  const { data: messages, isLoading, isError, refetch } = useThreadMessages(threadId);
  // No thread in the link, or one that cannot be read (someone else's, deleted, offline): an error with a way out,
  // never "No messages yet, say hello" over a box whose every send fails (R4-2-07).
  const loadFailed = !threadId || (isError && !messages);
  const { mutate: send, isPending } = useSendMessage(threadId);
  const { mutate: markRead } = useMarkThreadRead();
  const [upload, { loading: uploading }] = useUpload();
  // A screen can open the chat with a first line already written (a vet's treatment: "Hi! I have a question about…").
  const [draft, setDraft] = useState(() => one(params.draft) || "");
  const [viewerUri, setViewerUri] = useState(null);
  const scrollRef = useRef(null);

  // Mark read on open and whenever new messages arrive while open.
  useEffect(() => {
    if (threadId) markRead(threadId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, messages?.length]);

  // Messages come newest-first; render oldest-first and pin to the bottom.
  const ordered = (messages ?? []).slice().reverse();
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollToEnd({ animated: true });
    }
  }, [messages]);

  // A refused message says why; the draft stays in the box.
  const onSendFailed = (error) => alertError(error, "common.pleaseTryAgain");

  // One tap, one message: isPending only disables Send after a re-render, so a fast double tap on a busy phone
  // (both taps delivered before React commits) sent the same message to the business twice.
  const sendingRef = useRef(false);
  const onSendText = () => {
    const text = draft.trim();
    if (!text || sendingRef.current || containsCardNumber(text)) return;
    sendingRef.current = true;
    send(
      { body: text },
      {
        onSuccess: () => setDraft(""),
        onError: onSendFailed,
        onSettled: () => {
          sendingRef.current = false;
        },
      },
    );
  };

  const onAttachImage = withFriendlyError(async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.8,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    const uploaded = await upload({
      reactNativeAsset: {
        uri: asset.uri,
        name: asset.fileName ?? "photo.jpg",
        mimeType: asset.mimeType ?? "image/jpeg",
      },
    });
    // A failed upload used to do nothing at all; say so (the wrapper shows the friendly message).
    if (uploaded?.error || !uploaded?.url) throw new Error("upload failed");
    send({ attachment_url: uploaded.url }, { onError: onSendFailed });
  });

  return (
    // No `behavior` on Android left the composer under the soft keyboard (edge-to-edge: the
    // window is not resized for it). Same keyboard-aware wrapper as the forum reply box (#945).
    <KeyboardAvoidingAnimatedView
      testID="provider-chat-root"
      style={{ flex: 1, backgroundColor: COLORS.cream }}
      behavior="padding"
    >
      <GlassSurface
        intensity={BLUR.thick}
        style={{ borderBottomWidth: 1, borderColor: MATERIALS.glassBorder }}
        contentStyle={{
          paddingTop: insets.top,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md,
          flexDirection: "row",
          alignItems: "center",
        }}
      >
        <PressableScale
          testID="provider-chat-back"
          // Opened from a link or a notification with nothing behind it: the inbox it belongs to.
          onPress={() => goBackOr(router, isBusinessSide ? "/business/messages" : "/messages")}
          accessibilityLabel={t("common.back")}
          accessibilityRole="button"
          style={{ marginRight: SPACING.md }}
        >
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </PressableScale>
        {(() => {
          const name = title || providerName || t("servicesUi.shared.provider");
          const target = isBusinessSide
            ? ownerPetId
              ? { pathname: "/pet-profile", params: { petId: String(ownerPetId) } }
              : null
            : providerSlug
              ? { pathname: "/service/provider", params: { slug: String(providerSlug) } }
              : null;
          const label = <Text style={[TYPE.headline, { flexShrink: 1, color: COLORS.warmBrown }]}>{name}</Text>;
          // Tapping who you are talking to opens their profile (nothing to open: plain text, never a dead tap).
          return target ? (
            <PressableScale
              testID="provider-chat-open-profile"
              onPress={() => router.push(target)}
              accessibilityRole="link"
              accessibilityLabel={t("messagesScreen.openProfile", { name })}
              style={{ flexShrink: 1 }}
            >
              {label}
            </PressableScale>
          ) : (
            label
          );
        })()}
      </GlassSurface>

      {isLoading ? (
        <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
          <ActivityIndicator color={COLORS.coral} />
        </View>
      ) : loadFailed ? (
        <View
          testID="provider-chat-load-error"
          style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: SPACING.xl }}
        >
          <Text style={[TYPE.callout, { color: COLORS.mutedBrown, textAlign: "center" }]}>
            {t("common.somethingWrong")}
          </Text>
          {threadId ? (
            <PressableScale
              testID="provider-chat-retry"
              onPress={() => refetch()}
              accessibilityRole="button"
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              style={{ marginTop: SPACING.md, paddingVertical: SPACING.sm, paddingHorizontal: SPACING.lg }}
            >
              <Text style={[TYPE.subhead, { fontWeight: "700", color: COLORS.coral }]}>{t("common.retry")}</Text>
            </PressableScale>
          ) : null}
        </View>
      ) : (
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ padding: 16, paddingBottom: 16 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          // The list shrinks when the keyboard lifts the composer: keep the newest message in view.
          onLayout={() => scrollRef.current?.scrollToEnd({ animated: false })}
        >
          {ordered.length === 0 ? (
            <View style={{ alignItems: "center", paddingVertical: 60 }}>
              <Text
                style={[
                  TYPE.callout,
                  { color: COLORS.mutedBrown, textAlign: "center" },
                ]}
              >
                {t("servicesUi.providerChat.noMessagesYetSayHello")}
              </Text>
            </View>
          ) : (
            ordered.map((msg) => {
              const mine = String(msg.sender_user_id) === String(mineId);
              return (
                <View
                  key={msg.id}
                  style={{
                    alignSelf: mine ? "flex-end" : "flex-start",
                    maxWidth: "78%",
                    marginBottom: SPACING.sm,
                  }}
                >
                  <View
                    style={{
                      backgroundColor: mine ? COLORS.coral : COLORS.card,
                      borderRadius: RADIUS.control,
                      paddingHorizontal: SPACING.md,
                      paddingVertical: SPACING.sm,
                      borderWidth: mine ? 0 : 1,
                      borderColor: MATERIALS.hairline,
                    }}
                  >
                    {msg.attachment_url ? (
                      <Pressable
                        onPress={() => setViewerUri(msg.attachment_url)}
                        accessibilityRole="button"
                        accessibilityLabel={t("common.viewPhoto")}
                      >
                        <Image
                          source={{ uri: msg.attachment_url }}
                          style={{ width: 180, height: 180, borderRadius: 10, marginBottom: msg.body ? 6 : 0 }}
                          contentFit="cover"
                        />
                      </Pressable>
                    ) : null}
                    {msg.body ? (
                      <Text
                        style={[
                          TYPE.body,
                          { color: mine ? "#FFF" : COLORS.warmBrown, lineHeight: 20 },
                        ]}
                      >
                        {msg.body}
                      </Text>
                    ) : null}
                    <Text
                      style={{
                        fontSize: 10,
                        marginTop: 4,
                        color: mine ? "rgba(255,255,255,0.8)" : COLORS.mutedBrown,
                        textAlign: "right",
                      }}
                    >
                      {formatTime(msg.created_at)}
                    </Text>
                  </View>
                  {!mine && asksForSecrets(msg.body) ? <ChatSafetyHint variant="received" /> : null}
                </View>
              );
            })
          )}
        </ScrollView>
      )}

      {containsCardNumber(draft) ? <ChatSafetyHint variant="composer" /> : null}
      <GlassSurface
        intensity={BLUR.thick}
        style={{ borderTopWidth: 1, borderColor: MATERIALS.glassBorder }}
        contentStyle={{
          flexDirection: "row",
          alignItems: "center",
          gap: SPACING.sm,
          paddingHorizontal: SPACING.md,
          paddingTop: SPACING.sm,
          paddingBottom: (keyboardVisible ? 0 : insets.bottom) + SPACING.sm,
        }}
      >
        <PressableScale
          onPress={onAttachImage}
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
            opacity: uploading ? 0.5 : 1,
          }}
        >
          {uploading ? (
            <ActivityIndicator size="small" color={COLORS.coral} />
          ) : (
            <ImageIcon size={20} color={COLORS.mutedBrown} />
          )}
        </PressableScale>
        <TextInput
          accessibilityLabel={t("servicesUi.providerChat.typeAMessage")}
          value={draft}
          onChangeText={setDraft}
          placeholder={t("servicesUi.providerChat.typeAMessage")}
          placeholderTextColor={COLORS.mutedBrown}
          style={[
            TYPE.body,
            {
              flex: 1,
              backgroundColor: MATERIALS.surfaceSunken,
              borderRadius: RADIUS.chip,
              paddingHorizontal: SPACING.md,
              paddingVertical: SPACING.sm,
              color: COLORS.warmBrown,
              maxHeight: 100,
            },
          ]}
          multiline
        />
        <PressableScale
          onPress={onSendText}
          disabled={isPending || !draft.trim() || containsCardNumber(draft)}
          accessibilityRole="button"
          accessibilityLabel={t("common.send")}
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: COLORS.coral,
            justifyContent: "center",
            alignItems: "center",
            opacity: isPending || !draft.trim() || containsCardNumber(draft) ? 0.5 : 1,
          }}
        >
          {isPending ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <Send size={18} color="#FFF" />
          )}
        </PressableScale>
      </GlassSurface>
      <ImageLightbox uri={viewerUri} onClose={() => setViewerUri(null)} />
    </KeyboardAvoidingAnimatedView>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
