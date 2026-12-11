import React, { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, ActivityIndicator } from "react-native";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { currentDateLocale } from "@/utils/localeDateTime";
import { resolveLocation } from "@/utils/resolveLocation";
import { shiftDay } from "@/utils/smartEntry/review";

// Vets on PawPi with a free appointment in the next week, right under the voice answer ("¿Querés que te busque un veterinario
// con turno?"). Near the owner when the phone already has location permission (never asks for it here); otherwise the
// soonest slots. Tapping a vet opens its page, where the owner picks the slot and confirms: nothing is booked from here.
// Results only: the buttons around it are on screen from the first frame.

export const MAX_VETS = 3;
const RADIUS_KM = 15;

/** "jue 14:30": a slot in the vet's own time zone (where the appointment is). */
export function slotLabel(slot, timeZone, locale = currentDateLocale()) {
  const d = new Date(slot.start);
  if (Number.isNaN(d.getTime())) return "";
  const tz = timeZone || undefined;
  const day = d.toLocaleDateString(locale, { weekday: "short", timeZone: tz });
  const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz });
  return `${day} ${time}`;
}

async function fetchVets(today) {
  const params = new URLSearchParams({ date: today, to: shiftDay(today, 0, 7), category: "vet", limit: String(MAX_VETS), via: "voice" });
  try {
    const where = await resolveLocation({ prompt: false });
    const coord = where?.status === "ready" ? where.coord : null;
    if (coord && Number.isFinite(coord.lat) && Number.isFinite(coord.lng)) {
      params.set("lat", String(coord.lat));
      params.set("lng", String(coord.lng));
      params.set("radius", String(RADIUS_KM));
    }
  } catch {
    // no location: the soonest slots anywhere
  }
  const res = await fetch(`/api/services/available?${params.toString()}`);
  if (!res.ok) throw new Error("available");
  const data = await res.json();
  return (Array.isArray(data?.items) ? data.items : []).filter((it) => it?.slug && Array.isArray(it.next_slots) && it.next_slots.length > 0).slice(0, MAX_VETS);
}

export default function NearbyVetSlots({ today, onOpenVet }) {
  const { t } = useTranslation();
  const [vets, setVets] = useState(undefined); // undefined while loading, null on failure

  useEffect(() => {
    let alive = true;
    fetchVets(today)
      .then((items) => alive && setVets(items))
      .catch(() => alive && setVets(null));
    return () => {
      alive = false;
    };
  }, [today]);

  if (vets === undefined) {
    return (
      <View testID="vet-slots-loading" style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
        <ActivityIndicator color={COLORS.coral} />
        <Text style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>{t("smartEntry.vets.looking")}</Text>
      </View>
    );
  }
  if (!vets || vets.length === 0) {
    return (
      <Text testID="vet-slots-none" style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>
        {t("smartEntry.vets.none")}
      </Text>
    );
  }
  return (
    <View testID="vet-slots" style={{ gap: SPACING.sm }}>
      <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "800" }]}>{t("smartEntry.vets.title")}</Text>
      {vets.map((vet) => (
        <TouchableOpacity
          key={vet.id ?? vet.slug}
          testID={`vet-slot-${vet.slug}`}
          onPress={() => onOpenVet(vet)}
          accessibilityRole="button"
          accessibilityHint={t("smartEntry.vets.openHint")}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACING.sm,
            minHeight: 48,
            padding: SPACING.md,
            borderRadius: RADIUS.control,
            borderWidth: 1,
            borderColor: MATERIALS.hairline,
            backgroundColor: MATERIALS.surface,
          }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "700" }]} numberOfLines={1}>
              {vet.name}
            </Text>
            <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]} numberOfLines={1}>
              {t("smartEntry.vets.free", { slots: vet.next_slots.slice(0, 3).map((s) => slotLabel(s, vet.time_zone)).join(" · ") })}
            </Text>
          </View>
          <ChevronRight size={18} color={COLORS.mutedBrown} />
        </TouchableOpacity>
      ))}
    </View>
  );
}
