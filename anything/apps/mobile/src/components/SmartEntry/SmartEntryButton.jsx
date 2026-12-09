import React from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { PencilLine } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import { useSmartEntryStatus } from "@/hooks/useSmartEntryStatus";
import { canDoOnPet } from "@/utils/petPermissions";

/**
 * The "Quick add" entry point (Health and the pet profile). It exists only when the server says Smart Entry is on AND the
 * person may add records for this pet (owner or family); otherwise nothing renders and nothing else changes.
 */
export default function SmartEntryButton({ pet, style, testID = "quick-add-entry" }) {
  const { t } = useTranslation();
  const router = useRouter();
  const allowed = !!pet && canDoOnPet(pet, "smartEntry");
  const enabled = useSmartEntryStatus({ enabled: allowed });
  if (!allowed || !enabled) return null;

  return (
    <PressableScale
      testID={testID}
      onPress={() => router.push("/quick-add")}
      accessibilityRole="button"
      accessibilityLabel={t("smartEntry.entryLabel", { name: pet.name })}
      // 36pt chip + 4pt each side = a 44pt touch target.
      hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minHeight: 36,
          backgroundColor: MATERIALS.glassTintLight,
          borderRadius: RADIUS.chip,
          paddingHorizontal: SPACING.md,
          paddingVertical: 7,
          borderWidth: 1,
          borderColor: MATERIALS.hairline,
        },
        style,
      ]}
    >
      <PencilLine size={15} color={COLORS.coral} />
      <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "800" }]}>{t("smartEntry.title")}</Text>
    </PressableScale>
  );
}
