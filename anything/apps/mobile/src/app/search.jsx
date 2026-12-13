import React, { useState } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Modal,
  Platform,
} from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ChevronLeft,
  X,
  Search,
  PawPrint,
  Megaphone,
  Store,
  User,
  Sparkles,
  Lock,
  Camera,
} from "lucide-react-native";
import { useGuardedRouter } from "@/hooks/useGuardedRouter";
import { useTranslation } from "react-i18next";
import { breedLabel } from "@/data/dogBreeds";
import { ownerDisplayName } from "@/utils/ownerDisplayName";
import { providerTypeLabel } from "@/utils/providerTypeLabel";
import { COLORS } from "@/constants/colors";
import { PawMark, ErrorState } from "@/components/ui";
import { useDiscover } from "@/hooks/useDiscover";
import { useSearch, useDebouncedValue } from "@/hooks/useSearch";
import { goBackOr } from "@/utils/navigationBack";

// Route-level crash fallback (round-2 A-03): renders inside the root Stack, so besides "Try again"
// it can offer "Go home" (back through the launch gate) instead of looping on the root boundary.
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";

// Search & Discover on REAL data (ticket 2.25). No mock fallback — empty → empty state.
// When the (debounced) query is < 2 chars we show Discover (popular profiles + moments);
// otherwise we show real Search results (pets / owners / businesses).
export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const router = useGuardedRouter();
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const androidHint = Platform.OS === "android";
  const debounced = useDebouncedValue(query, 300);
  const searching = debounced.trim().length >= 2;

  const discover = useDiscover();
  const search = useSearch(debounced);

  const openPet = (petId) =>
    router.push({ pathname: "/pet-profile", params: { petId: String(petId) } });
  const openProvider = (slug) =>
    router.push({ pathname: "/service/provider", params: { slug } });
  // A pet-parent result opens their pet's profile (any species: Shadow the cat like any dog). The search API sends
  // each owner's pets; with several, the row expands to list them (SearchResults). Only an owner with no pet yet
  // falls back to a 1:1 chat (same push as Messages search), so the row is never a dead tap.
  const openOwnerChat = (owner) =>
    router.push({
      pathname: "/chat",
      params: {
        otherUserId: String(owner.id),
        otherName: owner.full_name || t("messagesScreen.petParent"),
        otherAvatar: owner.avatar_url || "",
      },
    });

  // Discover tiles are a sneak peek: the thumbnail is always visible, but until the viewer has
  // posted their own daily moment (the server tags the tile `locked`) a tap prompts instead of
  // opening. The destination screens are server-gated too, so this is UX, not the lock itself.
  const [lockedPromptOpen, setLockedPromptOpen] = useState(false);
  const openMoment = (moment) =>
    moment.locked ? setLockedPromptOpen(true) : openPet(moment.pet_id);
  const postToUnlock = () => {
    setLockedPromptOpen(false);
    // Same `compose` param the weekly-digest prompt uses: the Feed opens its composer.
    router.push({ pathname: "/(tabs)", params: { compose: String(Date.now()) } });
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <View
        style={{
          paddingTop: insets.top + 6,
          paddingHorizontal: 20,
          paddingBottom: 14,
          backgroundColor: COLORS.card,
          borderBottomWidth: 1,
          borderBottomColor: COLORS.peach,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 14,
          }}
        >
          {/* Back (not a close X): PP1 made this screen a card push, so it sits on a
              real back stack — the affordance has to read as "back", not "dismiss". */}
          <TouchableOpacity
            testID="search-back"
            accessibilityRole="button"
            accessibilityLabel={t("common.back")}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            // A cold-start pawpi://search link has no history: fall back to the Feed tab.
            onPress={() => goBackOr(router, "/(tabs)")}
          >
            <ChevronLeft size={24} color={COLORS.mutedBrown} />
          </TouchableOpacity>
          <Text
            style={{
              flexShrink: 1,
              fontSize: 18,
              fontWeight: "800",
              color: COLORS.warmBrown,
              letterSpacing: -0.3,
            }}
          >
            {t("search.title")}
          </Text>
          <View style={{ width: 22 }} />
        </View>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            backgroundColor: COLORS.sand,
            borderRadius: 16,
            paddingHorizontal: 14,
            paddingVertical: 12,
            borderWidth: 1,
            borderColor: COLORS.peach,
            gap: 10,
          }}
        >
          <Search size={18} color={COLORS.mutedBrown} />
          <View style={{ flex: 1, justifyContent: "center" }}>
            {/* Android wraps a long hint onto a clipped second line of the one-line field (numberOfLines doesn't
                stop it), so there the hint is a one-line Text under the empty field (QA night N-38). */}
            {androidHint && query.length === 0 ? (
              <Text
                testID="search-hint"
                pointerEvents="none"
                numberOfLines={1}
                style={{ position: "absolute", left: 0, right: 0, fontSize: 15, color: COLORS.mutedBrown }}
              >
                {t("search.placeholder")}
              </Text>
            ) : null}
            <TextInput
              style={{ fontSize: 15, color: COLORS.warmBrown, padding: 0 }}
              placeholder={androidHint ? undefined : t("search.placeholder")}
              placeholderTextColor={COLORS.mutedBrown}
              accessibilityLabel={t("search.placeholder")}
              value={query}
              onChangeText={setQuery}
              autoFocus
            />
          </View>
          {query.length > 0 && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={t("search.clearQuery")}
              onPress={() => setQuery("")}
            >
              <X size={16} color={COLORS.mutedBrown} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
        // The field auto-focuses: dragging the results closes the keyboard so the last ones are reachable.
        keyboardDismissMode="on-drag"
      >
        {searching ? (
          <SearchResults
            t={t}
            data={search.data}
            isLoading={search.isLoading}
            isError={search.isError && !search.data}
            onRetry={() => search.refetch()}
            onOpenPet={openPet}
            onOpenProvider={openProvider}
            onOpenOwnerChat={openOwnerChat}
          />
        ) : (
          <Discover
            t={t}
            data={discover.data}
            isLoading={discover.isLoading}
            isError={discover.isError && !discover.data}
            onRetry={() => discover.refetch()}
            onOpenPet={openPet}
            onOpenMoment={openMoment}
          />
        )}
      </ScrollView>

      <Modal
        visible={lockedPromptOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setLockedPromptOpen(false)}
      >
        <View
          testID="discover-locked-prompt"
          style={{
            flex: 1,
            backgroundColor: "rgba(59,36,27,0.45)",
            justifyContent: "center",
            padding: 28,
          }}
        >
          <View
            style={{
              backgroundColor: COLORS.card,
              borderRadius: 24,
              padding: 24,
              alignItems: "center",
              borderWidth: 1.5,
              borderColor: COLORS.peach,
            }}
          >
            <PawMark size={36} color={COLORS.coral} />
            <Text
              style={{
                fontSize: 18,
                fontWeight: "800",
                color: COLORS.warmBrown,
                textAlign: "center",
                marginTop: 10,
                marginBottom: 6,
              }}
            >
              {t("search.lockedPromptTitle")}
            </Text>
            <Text
              style={{
                fontSize: 13,
                color: COLORS.mutedBrown,
                textAlign: "center",
                lineHeight: 19,
                marginBottom: 20,
              }}
            >
              {t("search.lockedPromptBody")}
            </Text>
            <TouchableOpacity
              testID="discover-locked-prompt-cta"
              accessibilityRole="button"
              onPress={postToUnlock}
              style={{
                backgroundColor: COLORS.coral,
                borderRadius: 16,
                paddingVertical: 14,
                paddingHorizontal: 24,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Camera size={18} color="#FFF" />
              <Text style={{ flexShrink: 1, color: "#FFF", fontWeight: "800", fontSize: 15 }}>
                {t("search.lockedPromptCta")}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="discover-locked-prompt-dismiss"
              accessibilityRole="button"
              onPress={() => setLockedPromptOpen(false)}
              style={{ paddingVertical: 12, marginTop: 6 }}
            >
              <Text style={{ color: COLORS.mutedBrown, fontWeight: "700", fontSize: 14 }}>
                {t("search.lockedPromptDismiss")}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function SectionHeader({ Icon, color, label }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 12,
        gap: 6,
      }}
    >
      <Icon size={14} color={color} />
      <Text
        style={{
          flexShrink: 1,
          fontSize: 12,
          fontWeight: "800",
          color: COLORS.mutedBrown,
          letterSpacing: 0.7,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

function Loading() {
  return (
    <View style={{ alignItems: "center", paddingVertical: 50 }}>
      <ActivityIndicator color={COLORS.coral} />
    </View>
  );
}

function EmptyState({ emoji = "🔍", mark = false, title, subtitle }) {
  return (
    <View style={{ alignItems: "center", paddingVertical: 50 }}>
      {mark ? (
        <PawMark size={40} color={COLORS.warmBrown} />
      ) : (
        <Text style={{ fontSize: 40 }}>{emoji}</Text>
      )}
      <Text
        style={{
          fontSize: 15,
          fontWeight: "600",
          color: COLORS.mutedBrown,
          marginTop: 12,
        }}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text style={{ fontSize: 13, color: COLORS.mutedBrown, marginTop: 4 }}>
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}

// A failed read is an error with Retry, never "No results" / "Nothing here yet" (R4-4-12).
function SearchResults({ t, data, isLoading, isError, onRetry, onOpenPet, onOpenProvider, onOpenOwnerChat }) {
  // The pet-parent row whose pets are listed under it (an owner with more than one pet).
  const [expandedOwnerId, setExpandedOwnerId] = useState(null);
  if (isLoading) return <Loading />;
  if (isError) return <ErrorState testID="search-error" onRetry={onRetry} style={{ paddingTop: 48 }} />;
  const pets = data?.pets ?? [];
  const owners = data?.owners ?? [];
  const providers = data?.providers ?? [];
  const total = pets.length + owners.length + providers.length;

  if (total === 0) {
    return (
      <EmptyState
        title={t("search.noResults")}
        subtitle={t("search.noResultsHint")}
      />
    );
  }

  return (
    <View>
      {pets.length > 0 && (
        <>
          <SectionHeader
            Icon={PawPrint}
            color={COLORS.terracotta}
            label={t("search.pets")}
          />
          {pets.map((p) => (
            <ResultRow
              key={`pet-${p.id}`}
              testID="search-pet"
              avatar={p.avatar_url}
              title={p.name}
              subtitle={[breedLabel(t, p.breed), p.handle ? `@${p.handle}` : null]
                .filter(Boolean)
                .join(" • ")}
              onPress={() => onOpenPet(p.id)}
            />
          ))}
        </>
      )}

      {providers.length > 0 && (
        <>
          <SectionHeader
            Icon={Store}
            color={COLORS.coral}
            label={t("search.businesses")}
          />
          {providers.map((pr) => (
            <ResultRow
              key={`prov-${pr.id}`}
              testID="search-provider"
              avatar={pr.logo_url}
              fallbackIcon={Store}
              title={pr.name}
              subtitle={providerTypeLabel(t, pr.provider_type)}
              onPress={() => onOpenProvider(pr.slug)}
            />
          ))}
        </>
      )}

      {owners.length > 0 && (
        <>
          <SectionHeader
            Icon={User}
            color={COLORS.sage}
            label={t("search.petParents")}
          />
          {owners.map((o) => {
            const ownerPets = (o.pets ?? []).filter((p) => p?.id != null);
            const expanded = ownerPets.length > 1 && String(expandedOwnerId) === String(o.id);
            const onPress = () => {
              if (ownerPets.length === 1) return onOpenPet(ownerPets[0].id);
              if (ownerPets.length > 1) {
                return setExpandedOwnerId(expanded ? null : o.id);
              }
              return onOpenOwnerChat(o);
            };
            return (
              <React.Fragment key={`owner-${o.id}`}>
                <ResultRow
                  testID="search-owner"
                  avatar={o.avatar_url}
                  fallbackIcon={User}
                  title={ownerDisplayName(o.full_name, t)}
                  subtitle={
                    ownerPets.length > 0
                      ? ownerPets.map((p) => p.name).filter(Boolean).join(" • ")
                      : t("search.ownerNoPets")
                  }
                  accessibilityState={ownerPets.length > 1 ? { expanded } : undefined}
                  onPress={onPress}
                />
                {expanded
                  ? ownerPets.map((p) => (
                      <ResultRow
                        key={`owner-${o.id}-pet-${p.id}`}
                        testID="search-owner-pet"
                        indent
                        avatar={p.avatar_url}
                        fallbackIcon={PawPrint}
                        title={p.name}
                        onPress={() => onOpenPet(p.id)}
                      />
                    ))
                  : null}
              </React.Fragment>
            );
          })}
        </>
      )}
    </View>
  );
}

function Discover({ t, data, isLoading, isError, onRetry, onOpenPet, onOpenMoment }) {
  if (isLoading) return <Loading />;
  if (isError) return <ErrorState testID="discover-error" onRetry={onRetry} style={{ paddingTop: 48 }} />;
  const profiles = data?.profiles ?? [];
  const moments = data?.moments ?? [];

  if (profiles.length === 0 && moments.length === 0) {
    return (
      <EmptyState
        mark
        title={t("search.nothingHere")}
        subtitle={t("search.nothingHereHint")}
      />
    );
  }

  return (
    <View>
      {profiles.length > 0 && (
        <>
          <SectionHeader
            Icon={PawPrint}
            color={COLORS.terracotta}
            label={t("search.popularProfiles")}
          />
          {profiles.map((p) => (
            <ResultRow
              key={`disc-${p.id}`}
              testID="discover-profile"
              avatar={p.avatar_url}
              title={p.name}
              subtitle={[
                breedLabel(t, p.breed),
                p.owner_name ? t("search.byOwner", { name: p.owner_name }) : null,
              ]
                .filter(Boolean)
                .join(" • ")}
              stats={[
                { Icon: PawPrint, value: p.paws ?? 0 },
                { Icon: Megaphone, value: p.barks ?? 0 },
              ]}
              onPress={() => onOpenPet(p.id)}
            />
          ))}
        </>
      )}

      {moments.length > 0 && (
        <>
          <SectionHeader
            Icon={Sparkles}
            color={COLORS.honey}
            label={t("search.popularMoments")}
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
            style={{ flexGrow: 0 }}
          >
            {moments.map((m) => (
              <TouchableOpacity
                key={`moment-${m.id}`}
                testID="discover-moment"
                accessibilityRole="button"
                onPress={() => onOpenMoment(m)}
                style={{
                  width: 200,
                  backgroundColor: COLORS.card,
                  borderRadius: 18,
                  overflow: "hidden",
                  borderWidth: 1,
                  borderColor: COLORS.peach,
                }}
              >
                {m.image_url || m.video_thumbnail_url ? (
                  <Image
                    source={{ uri: m.image_url || m.video_thumbnail_url }}
                    style={{ width: "100%", height: 140 }}
                    contentFit="cover"
                    transition={100}
                  />
                ) : (
                  // No thumbnail to show (e.g. a video without a poster frame): a plain
                  // placeholder tile, never a broken image.
                  <View
                    testID="discover-moment-placeholder"
                    style={{
                      width: "100%",
                      height: 140,
                      backgroundColor: COLORS.peach,
                      justifyContent: "center",
                      alignItems: "center",
                    }}
                  >
                    {m.locked ? (
                      <Lock size={24} color={COLORS.terracotta} />
                    ) : (
                      <PawPrint size={24} color={COLORS.terracotta} />
                    )}
                  </View>
                )}
                <View style={{ padding: 12 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      marginBottom: 8,
                    }}
                  >
                    <Image
                      source={{ uri: m.pet_avatar }}
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 14,
                        borderWidth: 1.5,
                        borderColor: COLORS.coral,
                      }}
                      transition={100}
                    />
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: "800",
                        color: COLORS.warmBrown,
                        flex: 1,
                      }}
                      numberOfLines={1}
                    >
                      {m.pet_name}
                    </Text>
                  </View>
                  {m.caption ? (
                    <Text
                      style={{
                        fontSize: 12,
                        color: COLORS.warmBrown,
                        lineHeight: 17,
                        marginBottom: 10,
                      }}
                      numberOfLines={2}
                    >
                      {m.caption}
                    </Text>
                  ) : null}
                  <View
                    style={{ flexDirection: "row", alignItems: "center", gap: 14 }}
                  >
                    <Stat Icon={PawPrint} value={m.paw_count ?? 0} />
                    <Stat Icon={Megaphone} value={m.bark_count ?? 0} />
                  </View>
                </View>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </>
      )}
    </View>
  );
}

function Stat({ Icon, value }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Icon size={12} color={COLORS.coral} />
      <Text style={{ flexShrink: 1, fontSize: 12, fontWeight: "700", color: COLORS.mutedBrown }}>
        {value}
      </Text>
    </View>
  );
}

function ResultRow({
  testID,
  avatar,
  fallbackIcon: Fallback,
  title,
  subtitle,
  stats,
  indent = false,
  accessibilityState,
  onPress,
}) {
  const Wrapper = onPress ? TouchableOpacity : View;
  return (
    <Wrapper
      testID={testID}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityState={accessibilityState}
      onPress={onPress}
      style={{
        marginHorizontal: 16,
        marginLeft: indent ? 40 : 16,
        marginBottom: 12,
        backgroundColor: COLORS.card,
        borderRadius: 20,
        padding: 16,
        flexDirection: "row",
        gap: 14,
        alignItems: "center",
        borderWidth: 1,
        borderColor: COLORS.peach,
      }}
    >
      {avatar ? (
        <Image
          source={{ uri: avatar }}
          style={{
            width: 56,
            height: 56,
            borderRadius: 28,
            borderWidth: 2,
            borderColor: COLORS.coral,
          }}
          transition={100}
        />
      ) : (
        <View
          style={{
            width: 56,
            height: 56,
            borderRadius: 28,
            backgroundColor: COLORS.sand,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          {Fallback ? <Fallback size={22} color={COLORS.coral} /> : null}
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text
          style={{ fontSize: 16, fontWeight: "800", color: COLORS.warmBrown }}
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            style={{ fontSize: 13, color: COLORS.mutedBrown, marginTop: 2 }}
            numberOfLines={1}
          >
            {subtitle}
          </Text>
        ) : null}
        {stats ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              marginTop: 6,
            }}
          >
            {stats.map((s, i) => (
              <Stat key={i} Icon={s.Icon} value={s.value} />
            ))}
          </View>
        ) : null}
      </View>
    </Wrapper>
  );
}
