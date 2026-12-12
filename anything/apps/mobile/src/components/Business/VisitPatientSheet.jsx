import React, { useEffect, useState } from "react";
import { View, Text, TextInput } from "react-native";
import { useTranslation } from "react-i18next";
import { Check, UserPlus } from "lucide-react-native";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import { PressableScale } from "@/components/ui";
import { COLORS, SPACING, TYPE } from "@/constants/theme";

// "Which patient is it?" — opens as the vet starts recording a consultation (Vet Voice). Big rows for a vet who is
// talking to a client at the same time: today's appointments (PawPi bookings and the ones the clinic added by hand),
// then "Walk-in / new / other", whose details can be written now or after the visit. Nothing here blocks the recording.
//
// onPick({ kind: "booking", appointment_id, label } | { kind: "entry", calendar_entry_id, label }
//        | { kind: "walkin", pet_name, pet_species, client_name, client_email, label } | null)

export const SPECIES = ["dog", "cat", "other"];
const SPECIES_KEY = {
  dog: "speciesDog",
  cat: "speciesCat",
  other: "speciesOther",
};
const BIG = 19;

export function patientLabel(p, t) {
  if (!p) return null;
  const pet = p.pet_name || t("vetVisit.unnamedPatient");
  return p.client_name ? `${pet} · ${p.client_name}` : pet;
}

const fieldStyle = {
  backgroundColor: COLORS.card,
  borderRadius: 14,
  borderWidth: 1.5,
  borderColor: COLORS.peach,
  paddingHorizontal: 16,
  paddingVertical: 14,
  fontSize: BIG,
  color: COLORS.warmBrown,
  marginBottom: SPACING.md,
};

function PatientRow({ item, onPress, t }) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      testID={`visit-patient-${item.key}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: SPACING.lg,
        backgroundColor: COLORS.card,
        borderRadius: 18,
        borderWidth: 1.5,
        borderColor: COLORS.peach,
        paddingVertical: 18,
        paddingHorizontal: SPACING.lg,
        marginBottom: SPACING.md,
      }}
    >
      <Text
        style={{
          fontSize: 22,
          fontWeight: "800",
          color: COLORS.coral,
          minWidth: 64,
        }}
      >
        {item.time || "—"}
      </Text>
      <View style={{ flex: 1 }}>
        <Text
          style={{ fontSize: 21, fontWeight: "800", color: COLORS.warmBrown }}
          numberOfLines={1}
        >
          {item.pet_name || t("vetVisit.unnamedPatient")}
        </Text>
        {[item.client_name, item.service_name].filter(Boolean).length ? (
          <Text
            style={{ fontSize: 17, color: COLORS.mutedBrown, marginTop: 2 }}
            numberOfLines={1}
          >
            {[item.client_name, item.service_name].filter(Boolean).join(" · ")}
          </Text>
        ) : null}
        {item.summary_id ? (
          <Text
            style={{
              fontSize: 15,
              color: COLORS.sageDark,
              fontWeight: "700",
              marginTop: 2,
            }}
          >
            {t("vetVisit.hasSummary")}
          </Text>
        ) : null}
      </View>
    </PressableScale>
  );
}

function BigButton({ label, onPress, primary, testID }) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      testID={testID}
      style={{
        minHeight: 58,
        borderRadius: 16,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: SPACING.lg,
        backgroundColor: primary ? COLORS.coral : "transparent",
        borderWidth: primary ? 0 : 1.5,
        borderColor: COLORS.peach,
      }}
    >
      <Text
        style={{
          fontSize: BIG,
          fontWeight: "800",
          color: primary ? "#FFF" : COLORS.warmBrown,
        }}
      >
        {label}
      </Text>
    </PressableScale>
  );
}

export default function VisitPatientSheet({
  visible,
  today = [],
  onPick,
  onClose,
  startWalkIn = false,
  initial = null,
}) {
  const { t } = useTranslation();
  const [walkIn, setWalkIn] = useState(startWalkIn);
  const [form, setForm] = useState({
    pet_name: "",
    pet_species: "",
    client_name: "",
    client_email: "",
  });

  useEffect(() => {
    if (!visible) return;
    setWalkIn(startWalkIn);
    setForm({
      pet_name: initial?.pet_name ?? "",
      pet_species: initial?.pet_species ?? "",
      client_name: initial?.client_name ?? "",
      client_email: initial?.client_email ?? "",
    });
  }, [visible, startWalkIn, initial]);

  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  const pickWalkIn = () =>
    onPick({
      kind: "walkin",
      pet_name: form.pet_name.trim(),
      pet_species: form.pet_species,
      client_name: form.client_name.trim(),
      client_email: form.client_email.trim(),
      label: patientLabel(
        {
          pet_name: form.pet_name.trim(),
          client_name: form.client_name.trim(),
        },
        t,
      ),
    });

  const footer = walkIn ? (
    <View style={{ paddingHorizontal: 24, paddingTop: 8, gap: 10 }}>
      <BigButton
        primary
        label={t("vetVisit.done")}
        onPress={pickWalkIn}
        testID="visit-walkin-done"
      />
      <BigButton
        label={t("vetVisit.fillLater")}
        onPress={pickWalkIn}
        testID="visit-walkin-later"
      />
    </View>
  ) : (
    <View style={{ paddingHorizontal: 24, paddingTop: 8 }}>
      <BigButton
        label={t("vetVisit.pickerLater")}
        onPress={() => onPick(null)}
        testID="visit-pick-later"
      />
    </View>
  );

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onClose}
      onBackPress={() => {
        if (walkIn && !startWalkIn) {
          setWalkIn(false);
          return true;
        }
        return false;
      }}
      ratio={0.88}
      testID="visit-patient-sheet"
      header={
        <View
          style={{ paddingHorizontal: 24, paddingTop: 22, paddingBottom: 8 }}
        >
          <Text
            style={{
              fontSize: 26,
              lineHeight: 32,
              fontWeight: "800",
              color: COLORS.warmBrown,
            }}
          >
            {walkIn ? t("vetVisit.walkInTitle") : t("vetVisit.pickerTitle")}
          </Text>
        </View>
      }
      footer={footer}
      contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 12 }}
    >
      {walkIn ? (
        <View testID="visit-walkin-form">
          <Text
            style={[
              TYPE.headline,
              { color: COLORS.warmBrown, marginBottom: 6 },
            ]}
          >
            {t("vetVisit.petName")}
          </Text>
          <TextInput
            value={form.pet_name}
            onChangeText={set("pet_name")}
            placeholder={t("vetVisit.petName")}
            accessibilityLabel={t("vetVisit.petName")}
            placeholderTextColor={COLORS.mutedBrown}
            style={fieldStyle}
            maxLength={120}
            testID="visit-walkin-pet"
          />
          <Text
            style={[
              TYPE.headline,
              { color: COLORS.warmBrown, marginBottom: 6 },
            ]}
          >
            {t("vetVisit.species")}
          </Text>
          <View
            style={{
              flexDirection: "row",
              gap: SPACING.sm,
              marginBottom: SPACING.md,
            }}
          >
            {SPECIES.map((s) => {
              const on = form.pet_species === s;
              return (
                <PressableScale
                  key={s}
                  onPress={() => set("pet_species")(on ? "" : s)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  testID={`visit-walkin-species-${s}`}
                  style={{
                    flex: 1,
                    minHeight: 52,
                    borderRadius: 14,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1.5,
                    borderColor: on ? COLORS.coral : COLORS.peach,
                    backgroundColor: on ? COLORS.coral : COLORS.card,
                    flexDirection: "row",
                    gap: 6,
                  }}
                >
                  {on ? <Check size={18} color="#FFF" /> : null}
                  <Text
                    style={{
                      fontSize: 18,
                      fontWeight: "700",
                      color: on ? "#FFF" : COLORS.warmBrown,
                    }}
                  >
                    {t(`vetVisit.${SPECIES_KEY[s]}`)}
                  </Text>
                </PressableScale>
              );
            })}
          </View>
          <Text
            style={[
              TYPE.headline,
              { color: COLORS.warmBrown, marginBottom: 6 },
            ]}
          >
            {t("vetVisit.ownerName")}
          </Text>
          <TextInput
            value={form.client_name}
            onChangeText={set("client_name")}
            placeholder={t("vetVisit.ownerName")}
            accessibilityLabel={t("vetVisit.ownerName")}
            placeholderTextColor={COLORS.mutedBrown}
            style={fieldStyle}
            maxLength={120}
            autoComplete="name"
            testID="visit-walkin-owner"
          />
          <Text
            style={[
              TYPE.headline,
              { color: COLORS.warmBrown, marginBottom: 2 },
            ]}
          >
            {t("vetVisit.ownerEmail")}
          </Text>
          <Text
            style={{ fontSize: 15, color: COLORS.mutedBrown, marginBottom: 6 }}
          >
            {t("vetVisit.ownerEmailHint")}
          </Text>
          <TextInput
            value={form.client_email}
            onChangeText={set("client_email")}
            placeholder={t("vetVisit.ownerEmail")}
            accessibilityLabel={t("vetVisit.ownerEmail")}
            placeholderTextColor={COLORS.mutedBrown}
            style={fieldStyle}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            maxLength={254}
            testID="visit-walkin-email"
          />
        </View>
      ) : (
        <View>
          <Text
            style={[
              TYPE.headline,
              { color: COLORS.mutedBrown, marginBottom: SPACING.md },
            ]}
          >
            {t("vetVisit.pickerToday")}
          </Text>
          {today.length === 0 ? (
            <Text
              style={{
                fontSize: 18,
                color: COLORS.mutedBrown,
                marginBottom: SPACING.lg,
              }}
            >
              {t("vetVisit.pickerNoneToday")}
            </Text>
          ) : (
            today.map((item) => (
              <PatientRow
                key={item.key}
                item={item}
                t={t}
                onPress={() =>
                  onPick(
                    item.kind === "booking"
                      ? {
                          kind: "booking",
                          appointment_id: item.appointment_id,
                          label: patientLabel(item, t),
                        }
                      : {
                          kind: "entry",
                          calendar_entry_id: item.calendar_entry_id,
                          label: patientLabel(item, t),
                        },
                  )
                }
              />
            ))
          )}
          <PressableScale
            onPress={() => setWalkIn(true)}
            accessibilityRole="button"
            testID="visit-patient-walkin"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: SPACING.lg,
              borderRadius: 18,
              borderWidth: 2,
              borderStyle: "dashed",
              borderColor: COLORS.coral,
              paddingVertical: 18,
              paddingHorizontal: SPACING.lg,
              marginTop: SPACING.sm,
            }}
          >
            <UserPlus size={30} color={COLORS.coral} />
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 21,
                  fontWeight: "800",
                  color: COLORS.warmBrown,
                }}
              >
                {t("vetVisit.pickerWalkIn")}
              </Text>
              <Text
                style={{ fontSize: 16, color: COLORS.mutedBrown, marginTop: 2 }}
              >
                {t("vetVisit.pickerWalkInHint")}
              </Text>
            </View>
          </PressableScale>
        </View>
      )}
    </KeyboardSafeSheet>
  );
}
