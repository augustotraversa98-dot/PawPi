import React, { useState } from "react";
import { Alert } from "react-native";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import {
  ArrowLeft,
  Search,
  Users,
  Trash2,
  Check,
  X,
  ShieldCheck,
  Heart,
  PawPrint,
} from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { useCurrentPet, usePetProfile } from "@/hooks/usePetProfile";
import { usePetPermissions } from "@/hooks/usePetPermissions";
import { SharedPetBadge } from "@/components/Pets/SharedPetBadge";
import { grantStatusLabel, granteeLabel, ownerHandleLabel } from "@/utils/sharingLabels";
import { useSearch, useDebouncedValue } from "@/hooks/useSearch";
import {
  usePetGrants,
  useSharedWithMe,
  useInviteCaregiver,
  useRespondGrant,
  useRevokeGrant,
  useLeaveGrant,
  useResendInvite,
} from "@/hooks/usePetSharing";
import useInviteCooldownStore from "@/store/inviteCooldownStore";
import CaregiverLogWalkModal from "@/components/Pets/CaregiverLogWalkModal";
import InviteCodePanel from "@/components/Pets/InviteCodePanel";
import RedeemInviteCard from "@/components/Pets/RedeemInviteCard";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { ErrorState } from "@/components/ui";
import { goBackOr } from "@/utils/navigationBack";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  peach: COLORS.peach,
  terracotta: COLORS.terracotta,
  sage: COLORS.sage,
  sageDark: COLORS.sageDark,
  sand: COLORS.sand,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
};

const useRoleLabel = () => {
  const { t } = useTranslation();
  return {
    family: t("petSharing.roleFamilyLabel"),
    caregiver: t("petSharing.roleCaregiverLabel"),
  };
};

// "Resend" on a pending invite. After sending it rests (the server allows one an hour) and says so.
function ResendButton({ grant, cooling, busy, onPress }) {
  const { t } = useTranslation();
  const disabled = cooling || busy;
  return (
    <TouchableOpacity
      testID={`resend-${grant.id}`}
      accessibilityRole="button"
      accessibilityLabel={t("sharedDog.resendA11y", { name: granteeLabel(t, grant.grantee_username) })}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
      style={{
        borderRadius: 10,
        paddingVertical: 6,
        paddingHorizontal: 10,
        backgroundColor: cooling ? C.sand : C.coral + "1A",
        opacity: busy && !cooling ? 0.6 : 1,
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: "700", color: cooling ? C.mutedBrown : C.coral }}>
        {cooling ? t("sharedDog.resendSent") : t("sharedDog.resend")}
      </Text>
    </TouchableOpacity>
  );
}

export default function PetSharingScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const ROLE_LABEL = useRoleLabel();
  const params = useLocalSearchParams();
  const { data: activePet, isLoading: petLoading } = useCurrentPet();
  // Opened from Data access for one of the owner's own dogs (?petId=): that dog is managed, whichever is on screen.
  const { data: pets } = usePetProfile();
  const askedPet = params?.petId
    ? (pets?.find((p) => String(p.id) === String(params.petId) && !p.is_shared) ?? null)
    : null;
  const currentPet = askedPet ?? activePet;
  const petId = currentPet?.id;
  // Managing who has access is the OWNER's. When the active dog is one SHARED with this person (family / caregiver) the Manage tab explains
  // who decides instead of offering invite / revoke (the server would refuse them).
  const { can, ownerName } = usePetPermissions(askedPet ?? undefined);
  const canManage = can("manageSharing");

  // FF2: the shared pet a family caregiver is logging a walk for ({ id, name } | null).
  const [logWalkPet, setLogWalkPet] = useState(null);

  // Opened from an invite link (?code=) or from onboarding (?tab=shared): start on "Shared with me".
  const linkCode = typeof params?.code === "string" ? params.code : "";
  const [tab, setTab] = useState(linkCode || params?.tab === "shared" ? "shared" : "manage"); // 'manage' | 'shared'
  const [role, setRole] = useState("family");
  const [query, setQuery] = useState("");
  const debounced = useDebouncedValue(query, 300);
  const { data: results, isFetching } = useSearch(debounced);

  const {
    data: grants,
    isLoading: grantsLoading,
    isError: grantsError,
    refetch: refetchGrants,
  } = usePetGrants(canManage ? petId : null);
  const {
    data: shared,
    isLoading: sharedLoading,
    isError: sharedError,
    refetch: refetchShared,
  } = useSharedWithMe();
  const invite = useInviteCaregiver(petId);
  const respond = useRespondGrant();
  const fromOnboarding = params?.from === "onboarding";
  const revoke = useRevokeGrant(petId);
  const leave = useLeaveGrant();
  const resend = useResendInvite(petId);
  const resendUntil = useInviteCooldownStore((s) => s.until);

  const confirmLeave = (g) => {
    Alert.alert(
      t("sharedDog.leaveConfirmTitle", { name: g.pet_name }),
      t("sharedDog.leaveConfirmBody", { name: g.pet_name }),
      [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("sharedDog.leave"), style: "destructive", onPress: () => leave.mutate(g.id) },
      ],
    );
  };

  // Removing someone's access is one tap on a small trash icon: confirm first (Android has no undo).
  const confirmRevoke = (g) => {
    Alert.alert(
      t("petSharing.revokeTitle"),
      t("petSharing.revokeBody", {
        name: granteeLabel(t, g.grantee_username),
        pet: currentPet?.name || t("common.yourPet"),
      }),
      [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("petSharing.revokeConfirm"), style: "destructive", onPress: () => revoke.mutate(g.id) },
      ],
    );
  };

  const handleInvite = (owner) => {
    if (!petId || !canManage) return;
    // (AUDIT A-26) Guard against a double-tap sending two invites for the same
    // caregiver while the first is still in flight.
    if (invite.isPending) return;
    invite.mutate({ granteeUserId: owner.id, granteeUsername: owner.username, role });
    setQuery("");
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.cream, paddingTop: insets.top }}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 20,
          paddingVertical: 14,
          borderBottomWidth: 1,
          borderBottomColor: C.peach,
        }}
      >
        <TouchableOpacity accessibilityLabel={t("common.back")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} testID="sharing-back" onPress={() => goBackOr(router, "/(tabs)/more")} style={{ marginRight: 12 }}>
          <ArrowLeft size={22} color={C.warmBrown} />
        </TouchableOpacity>
        <Text style={{ flexShrink: 1, fontSize: 20, fontWeight: "800", color: C.warmBrown }}>
          {t("petSharing.screenTitle")}
        </Text>
      </View>

      {/* Tabs */}
      <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 20, paddingTop: 14 }}>
        {[
          { key: "manage", label: t("petSharing.tabManage") },
          { key: "shared", label: t("petSharing.tabShared") },
        ].map(({ key, label }) => (
          <TouchableOpacity
            key={key}
            testID={`tab-${key}`}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === key }}
            onPress={() => setTab(key)}
            style={{
              paddingVertical: 9,
              paddingHorizontal: 16,
              borderRadius: 20,
              backgroundColor: tab === key ? C.sageDark : C.sand,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: "700", color: tab === key ? "#FFF" : C.warmBrown }}>
              {label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <KeyboardAwareScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40 }}
        keyboardShouldPersistTaps="handled"
      >
        {tab === "manage" && !petId ? (
          // No active dog (still loading, or the account has none). This screen must NEVER navigate away or
          // route to onboarding from here — a loading/empty pets read is not a reason to leave. Loading shows a
          // spinner; no dog shows a plain explanation (the "Shared with me" tab still works: a person with no
          // dog of their own can be a caregiver for someone else's).
          petLoading ? (
            <ActivityIndicator color={C.sage} testID="pet-sharing-loading" />
          ) : (
            <View testID="pet-sharing-no-pet" style={{ alignItems: "center", paddingVertical: 40, paddingHorizontal: 12 }}>
              <PawPrint size={36} color={C.sage} />
              <Text style={{ fontSize: 17, fontWeight: "800", color: C.warmBrown, marginTop: 14, textAlign: "center" }}>
                {t("petSharing.noPetTitle")}
              </Text>
              <Text style={{ fontSize: 14, color: C.mutedBrown, marginTop: 8, lineHeight: 20, textAlign: "center" }}>
                {t("petSharing.noPetBody")}
              </Text>
            </View>
          )
        ) : tab === "manage" && !canManage ? (
          // The active dog is SHARED with this person: only the owner invites / removes people.
          <View testID="pet-sharing-owner-only" style={{ alignItems: "center", paddingVertical: 32, paddingHorizontal: 12 }}>
            <SharedPetBadge pet={currentPet} align="center" />
            <Text style={{ fontSize: 17, fontWeight: "800", color: C.warmBrown, marginTop: 14, textAlign: "center" }}>
              {t("sharedDog.manageOwnerOnlyTitle")}
            </Text>
            <Text style={{ fontSize: 14, color: C.mutedBrown, marginTop: 8, lineHeight: 20, textAlign: "center" }}>
              {ownerName
                ? t("sharedDog.manageOwnerOnlyBody", { owner: ownerName, name: currentPet?.name || t("common.yourPet") })
                : t("sharedDog.manageOwnerOnlyBodyNoName", { name: currentPet?.name || t("common.yourPet") })}
            </Text>
            <TouchableOpacity
              testID="open-household"
              accessibilityRole="button"
              onPress={() => router.push("/household")}
              style={{ marginTop: 16, backgroundColor: C.sageDark, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 20 }}
            >
              <Text style={{ color: "#FFF", fontWeight: "800" }}>{t("sharedDog.householdCta")}</Text>
            </TouchableOpacity>
          </View>
        ) : tab === "manage" ? (
          <>
            <Text style={{ fontSize: 14, color: C.mutedBrown, marginBottom: 14, lineHeight: 20 }}>
              {t("petSharing.intro", { name: currentPet?.name || t("common.yourPet") })}
            </Text>

            {/* Role selector */}
            <View style={{ flexDirection: "row", gap: 10, marginBottom: 14 }}>
              <TouchableOpacity
                testID="role-family"
                accessibilityRole="radio"
                accessibilityState={{ selected: role === "family" }}
                onPress={() => setRole("family")}
                style={[styles.roleBtn, role === "family" && styles.roleActive]}
              >
                <Heart size={15} color={role === "family" ? "#FFF" : C.warmBrown} />
                <Text style={[styles.roleText, role === "family" && styles.roleTextActive]}>{t("petSharing.roleFamily")}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="role-caregiver"
                accessibilityRole="radio"
                accessibilityState={{ selected: role === "caregiver" }}
                onPress={() => setRole("caregiver")}
                style={[styles.roleBtn, role === "caregiver" && styles.roleActive]}
              >
                <ShieldCheck size={15} color={role === "caregiver" ? "#FFF" : C.warmBrown} />
                <Text style={[styles.roleText, role === "caregiver" && styles.roleTextActive]}>
                  {t("petSharing.roleCaregiver")}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Invite search */}
            <View style={styles.searchRow}>
              <Search size={16} color={C.mutedBrown} />
              <TextInput
                testID="invite-search"
                value={query}
                onChangeText={setQuery}
                placeholder={t("petSharing.searchPlaceholder")}
                placeholderTextColor={C.mutedBrown + "90"}
                // Android wraps a long placeholder onto a clipped 2nd line (QA night N-33): keep one line.
                numberOfLines={1}
                accessibilityLabel={t("petSharing.searchPlaceholder")}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                style={{ flex: 1, fontSize: 15, color: C.warmBrown }}
              />
              {isFetching && <ActivityIndicator size="small" color={C.sage} />}
            </View>

            {results?.owners?.map((owner) => (
              <TouchableOpacity
                key={owner.id}
                testID={`invite-${owner.id}`}
                accessibilityRole="button"
                accessibilityLabel={`${t("petSharing.invite")} @${owner.username}`}
                disabled={invite.isPending}
                onPress={() => handleInvite(owner)}
                style={styles.resultRow}
              >
                <Text style={{ flex: 1, fontSize: 14, fontWeight: "700", color: C.warmBrown }}>
                  @{owner.username}
                </Text>
                <Text style={{ fontSize: 12, fontWeight: "700", color: C.coral }}>{t("petSharing.invite")}</Text>
              </TouchableOpacity>
            ))}

            {/* Or invite with a code (someone who cannot be found by name) */}
            <InviteCodePanel petId={petId} petName={currentPet?.name || t("common.yourPet")} role={role} />

            {/* Existing grants */}
            <Text style={styles.sectionLabel}>{t("petSharing.whoHasAccess")}</Text>
            {grantsLoading && <ActivityIndicator color={C.sage} />}
            {/* A failed read left this section blank under "Who has access" (R4-4-13). */}
            {!grantsLoading && grantsError && !grants && (
              <ErrorState testID="grants-error" onRetry={() => refetchGrants()} style={{ padding: 12 }} />
            )}
            {!grantsLoading && grants && grants.length === 0 && (
              <Text style={{ fontSize: 13, color: C.mutedBrown }}>
                {t("petSharing.noAccessYet")}
              </Text>
            )}
            {grants?.map((g) => (
              <View key={g.id} testID={`grant-${g.id}`} style={styles.grantRow}>
                <View
                  style={{
                    width: 38, height: 38, borderRadius: 19,
                    backgroundColor: g.role === "family" ? C.coral + "22" : C.sage + "33",
                    alignItems: "center", justifyContent: "center",
                  }}
                >
                  <Users size={18} color={g.role === "family" ? C.coral : C.sageDark} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: C.warmBrown }}>
                    {granteeLabel(t, g.grantee_username)}
                  </Text>
                  <Text style={{ fontSize: 12, color: C.mutedBrown }}>
                    {ROLE_LABEL[g.role]} · {grantStatusLabel(t, g.status)}
                  </Text>
                </View>
                {g.status === "pending" ? (
                  <ResendButton
                    grant={g}
                    cooling={(resendUntil[g.id] ?? 0) > Date.now()}
                    busy={resend.isPending}
                    onPress={() => resend.mutate(g.id)}
                  />
                ) : null}
                {g.status === "active" || g.status === "pending" ? (
                  <TouchableOpacity accessibilityLabel={t("common.delete")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} testID={`revoke-${g.id}`} onPress={() => confirmRevoke(g)}>
                    <Trash2 size={18} color={C.terracotta} />
                  </TouchableOpacity>
                ) : null}
              </View>
            ))}
          </>
        ) : (
          <>
            <RedeemInviteCard key={linkCode} initialCode={linkCode} />
            <Text style={styles.sectionLabel}>{t("petSharing.petsSharedWithMe")}</Text>
            {sharedLoading && <ActivityIndicator color={C.sage} />}
            {!sharedLoading && sharedError && !shared && (
              <ErrorState testID="shared-error" onRetry={() => refetchShared()} style={{ padding: 12 }} />
            )}
            {!sharedLoading && shared && shared.length === 0 && (
              <Text style={{ fontSize: 13, color: C.mutedBrown }}>
                {t("petSharing.noSharedYet")}
              </Text>
            )}
            {shared?.map((g) => (
              <View key={g.id} testID={`shared-${g.id}`} style={styles.grantRow}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: C.warmBrown }}>
                    {g.pet_name}
                  </Text>
                  <Text style={{ fontSize: 12, color: C.mutedBrown }}>
                    {t("petSharing.sharedFrom", { username: ownerHandleLabel(t, g.owner_username), roleLabel: ROLE_LABEL[g.role], status: grantStatusLabel(t, g.status) })}
                  </Text>
                  {/* FF2: a FAMILY caregiver on an ACTIVE grant can log day-to-day care (a Viewer
                      cannot — the server rejects a health write, and 0049 keeps it read-only). */}
                  {g.status === "active" && g.role === "family" ? (
                    <TouchableOpacity
                      testID={`log-walk-${g.id}`}
                      accessibilityRole="button"
                      onPress={() => setLogWalkPet({ id: g.pet_id, name: g.pet_name })}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        alignSelf: "flex-start",
                        marginTop: 8,
                        backgroundColor: C.coral + "1A",
                        borderRadius: 10,
                        paddingVertical: 6,
                        paddingHorizontal: 10,
                      }}
                    >
                      <PawPrint size={14} color={C.coral} />
                      <Text style={{ flexShrink: 1, fontSize: 12, fontWeight: "700", color: C.coral }}>
                        {t("caregiverLog.logWalkCta")}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
                {g.status === "pending" ? (
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    {/* H-06: 44dp targets side by side (overlapping hitSlops made the 32dp Accept easy to miss), and
                        one answer at a time — a double tap used to send two responses. */}
                    <TouchableOpacity accessibilityRole="button" accessibilityLabel={t("common.accept")}
                      accessibilityState={{ disabled: respond.isPending }}
                      testID={`accept-${g.id}`}
                      disabled={respond.isPending}
                      onPress={() =>
                        respond.mutate(
                          { grantId: g.id, accept: true },
                          // Reached from onboarding ("I have an invite"): the dog they help with is
                          // their way in — go home instead of back into the create-a-dog wizard.
                          { onSuccess: () => fromOnboarding && router.replace("/(tabs)") },
                        )
                      }
                      style={[styles.answerBtn, { backgroundColor: C.sageDark, opacity: respond.isPending ? 0.5 : 1 }]}
                    >
                      <Check size={16} color="#FFF" />
                    </TouchableOpacity>
                    <TouchableOpacity accessibilityLabel={t("common.decline")} accessibilityRole="button"
                      accessibilityState={{ disabled: respond.isPending }}
                      testID={`decline-${g.id}`}
                      disabled={respond.isPending}
                      onPress={() => respond.mutate({ grantId: g.id, accept: false })}
                      style={[styles.answerBtn, { backgroundColor: C.sand, opacity: respond.isPending ? 0.5 : 1 }]}
                    >
                      <X size={16} color={C.terracotta} />
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={{ alignItems: "flex-end", gap: 6 }}>
                    <Text style={{ fontSize: 12, fontWeight: "700", color: C.sageDark }}>{t("petSharing.activeChip")}</Text>
                    <TouchableOpacity
                      testID={`leave-${g.id}`}
                      accessibilityRole="button"
                      disabled={leave.isPending}
                      onPress={() => confirmLeave(g)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "700", color: C.terracotta }}>{t("sharedDog.leave")}</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            ))}
          </>
        )}
      </KeyboardAwareScrollView>

      {/* FF2: family caregiver quick "Log a walk" for a shared pet. */}
      <CaregiverLogWalkModal
        visible={!!logWalkPet}
        petId={logWalkPet?.id}
        petName={logWalkPet?.name}
        onClose={() => setLogWalkPet(null)}
      />
    </View>
  );
}

const styles = {
  answerBtn: { minWidth: 44, minHeight: 44, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  roleBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: C.card,
    borderWidth: 1.5,
    borderColor: C.peach,
  },
  roleActive: { backgroundColor: C.sageDark, borderColor: C.sageDark },
  roleText: { fontSize: 14, fontWeight: "700", color: C.warmBrown },
  roleTextActive: { color: "#FFF" },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: C.card,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: C.peach,
  },
  resultRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: C.card,
    borderRadius: 12,
    padding: 14,
    marginTop: 8,
    borderWidth: 1,
    borderColor: C.peach,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "800",
    color: C.mutedBrown,
    letterSpacing: 0.8,
    marginTop: 24,
    marginBottom: 12,
  },
  grantRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: C.card,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: C.peach,
  },
};

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
