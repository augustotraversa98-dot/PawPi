import { COLORS } from "@/constants/theme";
import React, { useContext, useEffect, useRef, useState } from "react";
import { View, Text, ScrollView, TouchableOpacity, Alert } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGuardedRouter } from "@/hooks/useGuardedRouter";
import { NavigationContext } from "@react-navigation/native";
import { useTranslation } from "react-i18next";
import { ChevronRight, LogOut, Menu, X } from "lucide-react-native";
import { useAuth } from "@/utils/auth/useAuth";
import { useMyProviders } from "@/hooks/useProviders";
import { PetSwitcher } from "@/components/Pets/PetSwitcher";
import { markExpectedNavigation } from "@/telemetry/navExpect";
import { clearAccountStorage } from "@/utils/accountStorage";
import { watchMenuReturn } from "@/utils/menuReturn";
import { SheetModal } from "@/components/SheetModal";
import { PawMark } from "@/components/ui/PawMark";

const C = {
  coral: COLORS.coral,
  apricot: COLORS.apricot,
  peach: COLORS.peach,
  terracotta: COLORS.terracotta,
  sage: COLORS.sage,
  sageDark: COLORS.sageDark,
  cream: COLORS.cream,
  sand: COLORS.sand,
  card: COLORS.card,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
};

// The "More" menu behind the Profile tab's top-right burger (ticket 2.39, reused
// by 2.60 so the Profile tab can BE the pet's social profile while every former
// More destination + the My Dogs switcher stay reachable from here). Closing the
// sheet before navigating keeps tab nav clean (honors the 2.19 fix); coming back
// from the chosen screen opens the sheet again (utils/menuReturn.js).
export function OwnerMenu() {
  const insets = useSafeAreaInsets();
  const router = useGuardedRouter();
  const { t } = useTranslation();
  const { setAuth } = useAuth();
  const [menuVisible, setMenuVisible] = useState(false);
  // Business mode: an account that is ALSO active staff of ≥1 provider keeps the pet app but gets a
  // clear way to switch into Business home. Empty for a pure pet owner → the item never renders.
  const { data: myProviders = [], isSuccess: providersLoaded } = useMyProviders();
  const isBusiness = (myProviders?.length ?? 0) > 0;

  const navigation = useContext(NavigationContext); // undefined outside a navigator
  const menuReturn = useRef(null);
  useEffect(() => {
    const watcher = watchMenuReturn(navigation, () => setMenuVisible(true));
    menuReturn.current = watcher;
    return watcher.dispose;
  }, [navigation]);

  // `returnToMenu: false` is for a destination that is a mode switch rather than a visit.
  const goMenu = (path, { returnToMenu = true } = {}) => {
    setMenuVisible(false);
    if (returnToMenu) menuReturn.current?.arm();
    router.push(path);
  };

  const handleLogout = async () => {
    try {
      // Removes account/session data only; language, notification prefs and the telemetry opt-out
      // stay (see utils/accountStorage). Never throws.
      await clearAccountStorage();
      if (setAuth) setAuth(null);
      markExpectedNavigation(); // anonymous telemetry: a user action, not an unexpected redirect
      router.replace("/welcome");
    } catch (error) {
      markExpectedNavigation();
      router.replace("/welcome");
    }
  };

  // Signing out is easy to hit by accident and means re-entering credentials, so ask first
  // (QA 2026-10-16 bug 07). Same destructive-confirm pattern as business "Log out".
  const confirmLogout = () => {
    Alert.alert(t("ownerMenu.logOutConfirmTitle"), t("ownerMenu.logOutConfirmBody"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("ownerMenu.logOut"), style: "destructive", onPress: handleLogout },
    ]);
  };

  // `mark`: the brand paw (PawMark) instead of an emoji; the 🐾 emoji is never the paw mark (brand rule 1, R2-19).
  const MenuItem = ({ title, color, emoji, mark = false, onPress }) => (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.9}
      // Read as one button with its title (the decorative emoji is not announced).
      accessibilityRole="button"
      accessibilityLabel={title}
      style={{
        flexDirection: "row",
        alignItems: "center",
        padding: 16,
        backgroundColor: C.card,
        borderRadius: 18,
        marginBottom: 10,
        shadowColor: C.terracotta,
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.06,
        shadowRadius: 10,
        elevation: 2,
        borderWidth: 1,
        borderColor: C.peach,
      }}
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 14,
          backgroundColor: (color || C.sageDark) + "20",
          justifyContent: "center",
          alignItems: "center",
          marginRight: 14,
        }}
      >
        {mark ? <PawMark size={22} color={COLORS.coral} /> : <Text style={{ fontSize: 22 }}>{emoji}</Text>}
      </View>
      <Text
        style={{ flex: 1, fontSize: 16, fontWeight: "700", color: C.warmBrown }}
      >
        {title}
      </Text>
      <ChevronRight size={18} color={C.peach} />
    </TouchableOpacity>
  );

  return (
    <>
      <TouchableOpacity
        accessibilityLabel={t("ownerMenu.openMenu")}
        accessibilityRole="button"
        // 40pt circle + 2pt each side = a 44pt touch target.
        hitSlop={{ top: 2, bottom: 2, left: 2, right: 2 }}
        onPress={() => setMenuVisible(true)}
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: C.sand,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <Menu size={22} color={C.warmBrown} />
      </TouchableOpacity>

      <SheetModal
        visible={menuVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setMenuVisible(false)}
      >
        <View style={{ flex: 1, backgroundColor: "transparent" /* dim drawn by SheetModal */ }}>
          <TouchableOpacity
            style={{ flex: 1 }}
            activeOpacity={1}
            accessible={false}
            onPress={() => setMenuVisible(false)}
          />
          <View
            style={{
              backgroundColor: C.cream,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              paddingTop: 6,
              paddingBottom: insets.bottom + 20,
              maxHeight: "82%",
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingHorizontal: 20,
                paddingVertical: 14,
              }}
            >
              <Text style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown }}>
                {t("ownerMenu.title")}
              </Text>
              <TouchableOpacity
                accessibilityLabel={t("ownerMenu.closeMenu")}
                accessibilityRole="button"
                testID="owner-menu-close"
                // 22pt icon: pad the target to 44pt.
                hitSlop={{ top: 11, bottom: 11, left: 11, right: 11 }}
                onPress={() => setMenuVisible(false)}
              >
                <X size={22} color={C.mutedBrown} />
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 0 }}>
              {/* My Dogs — switch/add the active pet (kept reachable here). */}
              <PetSwitcher variant="row" />

              {/* Business — only for accounts that are ALSO provider staff. Switches to Business
                  home (post moments + glance); a pure pet owner never sees this. */}
              {isBusiness ? (
                <>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "800",
                      color: C.mutedBrown,
                      marginBottom: 10,
                      marginTop: 18,
                      marginLeft: 2,
                      letterSpacing: 0.8,
                    }}
                  >
                    {t("business.menu.item").toUpperCase()}
                  </Text>
                  <MenuItem
                    title={t("business.menu.item")}
                    emoji="🏪"
                    color={C.coral}
                    onPress={() => goMenu("/business", { returnToMenu: false })}
                  />
                </>
              ) : null}

              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "800",
                  color: C.mutedBrown,
                  marginBottom: 10,
                  marginTop: 18,
                  marginLeft: 2,
                  letterSpacing: 0.8,
                }}
              >
                {t("ownerMenu.sectionCommunity")}
              </Text>
              <MenuItem
                title={t("ownerMenu.community")}
                emoji="👥"
                color={C.sageDark}
                onPress={() => goMenu("/(tabs)/more/community")}
              />

              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "800",
                  color: C.mutedBrown,
                  marginBottom: 10,
                  marginTop: 18,
                  marginLeft: 2,
                  letterSpacing: 0.8,
                }}
              >
                {t("ownerMenu.sectionAccount")}
              </Text>
              <MenuItem
                title={t("ownerMenu.myHub")}
                emoji="🗂️"
                color={C.sageDark}
                onPress={() => goMenu("/(tabs)/more/hub")}
              />
              <MenuItem
                title={t("ownerMenu.dogProfile")}
                mark
                color={COLORS.coral}
                onPress={() => goMenu("/(tabs)/more/profile")}
              />
              <MenuItem
                title={t("ownerMenu.family")}
                emoji="👨‍👩‍👧"
                color={C.sageDark}
                onPress={() => goMenu("/pet-sharing")}
              />
              <MenuItem
                title={t("ownerMenu.household")}
                emoji="🏡"
                color={C.sageDark}
                onPress={() => goMenu("/household")}
              />
              <MenuItem
                title={t("ownerMenu.lostFound")}
                emoji="🔍"
                color={C.coral}
                onPress={() => goMenu("/lost-found")}
              />
              <MenuItem
                title={t("ownerMenu.memories")}
                emoji="✨"
                color={C.apricot}
                onPress={() => goMenu("/memories")}
              />
              {/* Care (training curriculum + hire walkers, sitters, daycare, trainers) lived on the centre tab until
                  Voice took that place (2026-12-10). */}
              <MenuItem
                title={t("ownerMenu.care")}
                emoji="🎾"
                color={C.sageDark}
                onPress={() => goMenu("/training")}
              />
              <MenuItem
                title={t("ownerMenu.reminders")}
                emoji="🔔"
                color="#FF9A62"
                onPress={() => goMenu("/(tabs)/more/reminders")}
              />
              <MenuItem
                title={t("ownerMenu.settings")}
                emoji="⚙️"
                color={C.mutedBrown}
                onPress={() => goMenu("/(tabs)/more/settings")}
              />

              {/* An owner who also runs a pet business could only register it from the signed-OUT
                  Welcome screen (sign out first). Offer it here once we know they have none. */}
              {providersLoaded && !isBusiness ? (
                <MenuItem
                  title={t("ownerMenu.registerBusiness")}
                  emoji="🏪"
                  color={C.coral}
                  onPress={() => goMenu("/vet-business-access")}
                />
              ) : null}

              <TouchableOpacity
                onPress={confirmLogout}
                accessibilityRole="button"
                testID="owner-menu-logout"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 16,
                  backgroundColor: C.card,
                  borderRadius: 16,
                  marginTop: 20,
                  borderWidth: 1.5,
                  borderColor: "#FFCDD2",
                  gap: 10,
                }}
              >
                <LogOut size={18} color="#E53935" />
                <Text style={{ color: "#E53935", fontWeight: "700", fontSize: 15 }}>
                  {t("ownerMenu.logOut")}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </SheetModal>
    </>
  );
}

export default OwnerMenu;
