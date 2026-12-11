// One post, opened from a notification that knows only the post id (a push for a paw or a bark, or an older bell row).
// It looks up the post's dog (GET /api/posts/[id]) and replaces itself with that dog's profile, the post open on top
// (or its barks, for a bark). A post that was deleted, hidden or whose author is blocked says so here, with one way on.

import React, { useEffect } from "react";
import { View, Text, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { COLORS, SPACING, TYPE } from "@/constants/theme";
import { Button } from "@/components/ui/Button";
import { postRoute } from "@/utils/notificationDeepLink";
import { goBackOr } from "@/utils/navigationBack";

const one = (v) => (Array.isArray(v) ? v[0] : v);

export default function PostScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams();
  const postId = one(params.postId) || "";
  const openBarks = one(params.openBarks) === "1";

  const { data, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["postLocation", postId],
    queryFn: async () => {
      const response = await fetch(`/api/posts/${encodeURIComponent(postId)}`);
      if (response.status === 404 || response.status === 400) return { gone: true };
      if (!response.ok) throw new Error("Failed to load post");
      const body = await response.json();
      return body?.post?.pet_id != null ? { petId: body.post.pet_id } : { gone: true };
    },
    enabled: !!postId,
    retry: 1,
  });

  useEffect(() => {
    if (data?.petId != null) router.replace(postRoute(postId, data.petId, { openBarks }));
  }, [data?.petId, postId, openBarks, router]);

  const gone = !postId || data?.gone === true;
  const failed = !gone && isError && !!error;

  return (
    <View
      testID="post-screen"
      style={{
        flex: 1,
        backgroundColor: COLORS.cream,
        alignItems: "center",
        justifyContent: "center",
        paddingTop: insets.top + SPACING.xl,
        paddingBottom: insets.bottom + SPACING.xl,
        paddingHorizontal: SPACING.xxl,
      }}
    >
      {gone || failed ? (
        <>
          <Text style={[TYPE.title2, { color: COLORS.warmBrown, textAlign: "center" }]}>
            {gone ? t("petProfile.postGoneTitle") : t("common.error")}
          </Text>
          <Text
            style={[
              TYPE.body,
              { color: COLORS.mutedBrown, textAlign: "center", marginTop: SPACING.md, marginBottom: SPACING.xl },
            ]}
          >
            {gone ? t("petProfile.postGoneBody") : t("common.pleaseTryAgain")}
          </Text>
          {failed ? (
            <Button
              title={t("common.retry")}
              variant="primary"
              size="lg"
              testID="post-retry"
              disabled={isFetching}
              onPress={() => refetch()}
            />
          ) : (
            <Button
              title={t("notFoundScreen.goHome")}
              variant="primary"
              size="lg"
              testID="post-go-home"
              onPress={() => goBackOr(router, "/(tabs)")}
            />
          )}
        </>
      ) : (
        <ActivityIndicator testID="post-loading" color={COLORS.coral} accessibilityLabel={t("common.loading")} />
      )}
    </View>
  );
}

// Route-level crash fallback (same as the other screens).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
