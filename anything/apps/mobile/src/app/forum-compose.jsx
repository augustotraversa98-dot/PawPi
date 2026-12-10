import React, { useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react-native";
import { useCreateThread, FORUM_CATEGORIES } from "@/hooks/useForum";
import {
  COLORS,
  TYPE,
  RADIUS,
  SPACING,
  MATERIALS,
  BLUR,
} from "@/constants/theme";
import { GlassSurface, PressableScale } from "@/components/ui";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import useRouteDiscardGuard from "@/hooks/useRouteDiscardGuard";

// Categories minus the "All" pseudo-filter.
const CATEGORIES = FORUM_CATEGORIES.filter((c) => c !== "All");

export default function ForumComposeScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const createThread = useCreateThread();

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  // Start in the category the user was browsing (it always reset to General, and after posting the
  // new thread was missing from the filtered list they returned to).
  const { category: categoryParam } = useLocalSearchParams();
  const [category, setCategory] = useState(
    FORUM_CATEGORIES.includes(categoryParam) && categoryParam !== "All" ? categoryParam : "General",
  );
  const bodyRef = useRef(null);

  const canSubmit = title.trim().length > 0 && !createThread.isPending;
  // Android Back / swipe / the back arrow on a half-written post asks before throwing it away.
  const { allowLeave } = useRouteDiscardGuard(Boolean(title.trim() || body.trim()), t, {
    busy: createThread.isPending,
  });

  // One tap, one post: canSubmit reads isPending, which only turns true after a re-render, so a fast double tap
  // on a busy phone (both taps delivered before React commits) created the same thread twice.
  const postingRef = useRef(false);
  const handleSubmit = () => {
    if (!canSubmit || postingRef.current) return;
    postingRef.current = true;
    createThread.mutate(
      { title: title.trim(), body: body.trim() || null, category },
      {
        onSuccess: () => {
          allowLeave();
          router.back();
        },
        onSettled: () => {
          postingRef.current = false;
        },
      },
    );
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
          flexDirection: "row",
          alignItems: "center",
          paddingTop: insets.top + SPACING.sm,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.lg,
        }}
      >
        <PressableScale accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          testID="compose-back"
          onPress={() => router.back()}
          style={{ marginRight: SPACING.md }}
        >
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </PressableScale>
        <Text style={[TYPE.title2, { color: COLORS.warmBrown }]}>
          {t("forum.composeTitle")}
        </Text>
      </GlassSurface>

      <KeyboardAwareScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: SPACING.xl, paddingBottom: insets.bottom + 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.label}>{t("forum.categoryLabel")}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm, marginBottom: 18 }}>
          {CATEGORIES.map((cat) => (
            <PressableScale
              key={cat}
              testID={`compose-category-${cat}`}
              accessibilityRole="button"
              accessibilityState={{ selected: category === cat }}
              onPress={() => setCategory(cat)}
              style={{
                paddingHorizontal: SPACING.md,
                paddingVertical: SPACING.sm,
                borderRadius: RADIUS.chip,
                backgroundColor: category === cat ? COLORS.coral : MATERIALS.surfaceSunken,
              }}
            >
              <Text
                style={[
                  TYPE.subhead,
                  {
                    fontWeight: "700",
                    color: category === cat ? "#FFF" : COLORS.mutedBrown,
                  },
                ]}
              >
                {/* Shown in the app language (it was the raw English value, "Health"/"Food", in Spanish too). */}
                {t(`community.category.${cat}`)}
              </Text>
            </PressableScale>
          ))}
        </View>

        <Text style={styles.label}>{t("forum.titleLabel")}</Text>
        <TextInput
          accessibilityLabel={t("forum.titleLabel")}
          testID="compose-title"
          value={title}
          onChangeText={setTitle}
          placeholder={t("forum.questionPlaceholder")}
          returnKeyType="next"
          blurOnSubmit={false}
          onSubmitEditing={() => bodyRef.current?.focus?.()}
          placeholderTextColor={COLORS.mutedBrown + "90"}
          style={styles.input}
        />

        <Text style={[styles.label, { marginTop: SPACING.lg }]}>{t("forum.detailsLabel")}</Text>
        <TextInput
          accessibilityLabel={t("forum.detailsLabel")}
          testID="compose-body"
          ref={bodyRef}
          value={body}
          onChangeText={setBody}
          placeholder={t("forum.contextPlaceholder")}
          placeholderTextColor={COLORS.mutedBrown + "90"}
          multiline
          style={[styles.input, { minHeight: 120, textAlignVertical: "top" }]}
        />

        <PressableScale
          testID="compose-submit"
          onPress={handleSubmit}
          disabled={!canSubmit}
          accessibilityRole="button"
          accessibilityLabel={t("forum.postButton")}
          accessibilityState={{ disabled: !canSubmit, busy: createThread.isPending }}
          style={{
            backgroundColor: canSubmit ? COLORS.coral : MATERIALS.surfaceSunken,
            borderRadius: RADIUS.control,
            paddingVertical: SPACING.lg,
            alignItems: "center",
            marginTop: 28,
            opacity: canSubmit ? 1 : 0.6,
          }}
        >
          {createThread.isPending ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <Text
              style={[
                TYPE.headline,
                {
                  fontWeight: "800",
                  color: canSubmit ? "#FFF" : COLORS.mutedBrown,
                },
              ]}
            >
              {t("forum.postButton")}
            </Text>
          )}
        </PressableScale>
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = {
  label: { ...TYPE.callout, fontWeight: "700", color: COLORS.warmBrown, marginBottom: SPACING.sm },
  input: {
    backgroundColor: MATERIALS.surfaceSunken,
    borderRadius: RADIUS.control,
    padding: SPACING.md,
    ...TYPE.body,
    color: COLORS.warmBrown,
    borderWidth: 1,
    borderColor: MATERIALS.hairline,
  },
};

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
