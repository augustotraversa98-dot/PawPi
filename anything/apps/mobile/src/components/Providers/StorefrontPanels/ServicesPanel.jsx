import React from "react";
import { View, Text } from "react-native";
// Network photos: cached, downsampled, retried (see RemoteImage).
import Image from "@/components/ui/RemoteImage";
import { Clock } from "lucide-react-native";
import { Card, PressableScale } from "@/components/ui";
import { COLORS } from "@/constants/colors";
import { TYPE, RADIUS, SPACING } from "@/constants/theme";
import { Section, Row, formatPrice } from "./primitives";
import { FeaturedBadge } from "./catalogShared";
import { useTranslation } from "react-i18next";

// Services section (moved verbatim from app/service/provider.jsx). Presentational: takes the
// already-fetched active services. Renders nothing when there are none. A featured service
// (Phase 2a) shows a Featured pill next to its name.
//
// onPressService (optional): when provided, each row becomes a tap target that opens booking
// for THAT service (feat/tap-service-to-book). Without it, rows render non-interactive exactly
// as before, so any other usage is unaffected.
export default function ServicesPanel({ services = [], t, onPressService }) {
  if (services.length === 0) return null;
  return (
    <Section title={t("servicesUi.servicesPanel.services")}>
      {services.map((s) => {
        const card = (
          <Card
            level="sm"
            radius={RADIUS.md}
            style={{ padding: SPACING.md + 2, marginBottom: SPACING.sm + 2 }}
          >
            {/* Left = name + description + duration + images; Right = price with the Book button
                directly beneath it (ticket 2.93 rev — tightens the card vertically). */}
            <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
              <View style={{ flex: 1, marginRight: SPACING.md }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
                  <Text style={[TYPE.headline, { color: COLORS.warmBrown, flexShrink: 1 }]}>
                    {s.name}
                  </Text>
                  {s.is_featured && t ? (
                    <FeaturedBadge t={t} testID={`service-featured-${s.id}`} />
                  ) : null}
                </View>
                {s.description ? (
                  <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "500", marginTop: 4 }]}>
                    {s.description}
                  </Text>
                ) : null}
                {s.duration_min ? (
                  <Row icon={<Clock size={13} color={COLORS.mutedBrown} />}>
                    {`${s.duration_min} min`}
                  </Row>
                ) : null}
                {Array.isArray(s.image_urls) && s.image_urls.length > 0 ? (
                  <View
                    style={{
                      flexDirection: "row",
                      flexWrap: "wrap",
                      gap: SPACING.sm,
                      marginTop: SPACING.sm + 2,
                    }}
                  >
                    {s.image_urls.map((uri, i) => (
                      <Image
                        key={`${s.id}-img-${i}`}
                        testID="service-image"
                        source={{ uri }}
                        style={{
                          width: 72,
                          height: 72,
                          borderRadius: RADIUS.control,
                          backgroundColor: COLORS.sand,
                        }}
                      />
                    ))}
                  </View>
                ) : null}
              </View>

              {/* Right column — price on top, Book directly under it. */}
              <View style={{ alignItems: "flex-end", gap: SPACING.sm }}>
                {formatPrice(s.price_cents) ? (
                  <Text style={[TYPE.headline, { color: COLORS.coral }]}>
                    {formatPrice(s.price_cents)}
                  </Text>
                ) : null}
                {onPressService ? (
                  <PressableScale
                    testID={`service-book-${s.id}`}
                    onPress={() => onPressService(s)}
                    accessibilityRole="button"
                    style={{
                      backgroundColor: COLORS.coral,
                      borderRadius: RADIUS.control,
                      paddingHorizontal: SPACING.lg,
                      paddingVertical: SPACING.sm,
                    }}
                  >
                    <Text style={[TYPE.subhead, { color: "#FFF", fontWeight: "800" }]}>
                      {t ? t("providers.book") : "Book"}
                    </Text>
                  </PressableScale>
                ) : null}
              </View>
            </View>
          </Card>
        );
        return onPressService ? (
          <PressableScale
            key={s.id}
            testID={`service-row-${s.id}`}
            onPress={() => onPressService(s)}
            accessibilityRole="button"
          >
            {card}
          </PressableScale>
        ) : (
          <React.Fragment key={s.id}>{card}</React.Fragment>
        );
      })}
    </Section>
  );
}
