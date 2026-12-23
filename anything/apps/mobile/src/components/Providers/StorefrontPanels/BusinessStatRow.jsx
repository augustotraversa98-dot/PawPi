import React from "react";
import { useTranslation } from "react-i18next";
import { SocialStatRow } from "@/components/social/SocialStatRow";
import { COLORS } from "@/constants/colors";

// Business storefront stat row (ticket 2.93) — the same strip the pet social profile uses,
// with the four business stats: Posts · Paws · Barks · Followers ("Following" is omitted — a
// business doesn't follow). All four counts come from the public profile payload's `stats`
// (real counts; Paws stays 0 until the 2.94 paw table exists, since the server degrades a
// missing table to 0). (AUDIT_2026-12 A-41) Followers used to read its own useProviderFollow
// round trip just for the count, which popped in a beat after the rest of the row — the
// public-profile route now returns followersCount in the same `stats` payload.
export default function BusinessStatRow({ stats }) {
  const { t } = useTranslation();

  const s = stats ?? {};
  return (
    <SocialStatRow
      stats={[
        { key: "posts", value: s.postsCount ?? 0, label: t("storefront.social.posts") },
        {
          key: "paws",
          value: s.pawsCount ?? 0,
          label: t("storefront.social.paws"),
          color: COLORS.coral,
        },
        { key: "barks", value: s.barksCount ?? 0, label: t("storefront.social.barks") },
        {
          key: "followers",
          value: Number(s.followersCount ?? 0),
          label: t("storefront.social.followers"),
          color: COLORS.sageDark,
        },
      ]}
    />
  );
}
