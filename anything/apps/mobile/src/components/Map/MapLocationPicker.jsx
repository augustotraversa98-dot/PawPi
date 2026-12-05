import React, { useEffect, useRef, useState } from "react";
import { COLORS } from "@/constants/theme";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
} from "react-native";
import MapView, { Marker, PROVIDER_DEFAULT } from "react-native-maps";
import * as Location from "expo-location";
import { Crosshair, MapPin } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { isValidCoord } from "@/utils/walkBuddies";
import { useDebouncedValue } from "@/hooks/useSearch";
import { reverseGeocode, forwardGeocode } from "@/utils/geocoding";
import { mapsAvailable } from "@/utils/mapsAvailable";
import { resolveLocation } from "@/utils/resolveLocation";
import { alertPermissionDenied } from "@/utils/permissionAlert";

const C = {
  card: COLORS.card, // brand tokens (were off-palette near-duplicates)
  coral: COLORS.coral,
  peach: COLORS.peach,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
  sage: COLORS.sage,
};

// No hard-coded default centre (it used to be New York): with no pin the picker centres on the user's
// position when location is already allowed, otherwise it shows a neutral "no map yet" state with
// "My location", the address field (when shown) and "Browse the map" (the platform's own default
// view, no invented place). night-run 2026-12-02 follow-up.
const pinRegion = (lat, lng) => ({
  latitude: lat,
  longitude: lng,
  latitudeDelta: 0.02,
  longitudeDelta: 0.02,
});

/**
 * MapLocationPicker — the SHARED, reusable location picker (ticket 2.68).
 *
 * Generalizes the old WalkMapPicker so every location/address section can drop
 * the SAME Apple-Maps picker (PROVIDER_DEFAULT = Apple on iOS, no key; Google on
 * web via the maps.web polyfill). Tap-to-drop + draggable marker + "My location"
 * (expo-location, graceful when denied) + a pinned-coords readout.
 *
 * Address autofill (ticket N1): once a dropped/dragged pin settles, the coordinates
 * are reverse-geocoded (debounced — never on every drag frame) and the resolved
 * "street, city" is shown in the pin readout, and — when showAddress is on — written
 * into the address field via onAddressChange. Symmetrically, submitting/blurring the
 * address field forward-geocodes the typed text and moves the pin there; a miss shows
 * an inline "couldn't find that address" message instead of crashing or no-opping.
 * Both directions degrade to the plain manual lat/lng path when permission is denied
 * or geocoding returns nothing.
 *
 * Props:
 *   value: { lat, lng } | null            — current pin
 *   onChange({ lat, lng })                — fired on tap / drag / "My location" / a
 *                                            successful address forward-geocode
 *   height?: number                       — map height (default 220)
 *   showAddress?: boolean                 — render an editable address text field
 *   address?: string                      — controlled address text (with showAddress)
 *   onAddressChange?(text)                — address text handler; also receives the
 *                                            reverse-geocoded address once a new pin
 *                                            settles
 *   label?: string                        — optional field label above the map
 *   testID?: string
 */
export default function MapLocationPicker({
  value,
  onChange,
  height = 220,
  showAddress = false,
  address = "",
  onAddressChange,
  label,
  testID = "map-location-picker",
}) {
  const { t } = useTranslation();
  // Android without a Google Maps key can't mount a MapView (it crashes) — the address field and
  // "My location" still work, only the tap-to-drop map is hidden.
  const mapOn = mapsAvailable();
  const [locating, setLocating] = useState(false);
  const [region, setRegion] = useState(
    value && isValidCoord(value.lat, value.lng) ? pinRegion(value.lat, value.lng) : null,
  );
  const [browse, setBrowse] = useState(false);
  const showMap = mapOn && (!!region || browse);
  const [resolvedAddress, setResolvedAddress] = useState(null);
  const [resolvingAddress, setResolvingAddress] = useState(false);
  const [addressNotFound, setAddressNotFound] = useState(false);

  // No pin yet: centre on the user's real position if location is ALREADY allowed (no permission
  // dialog on open). Denied / off / no coordinates → stay on the neutral state.
  useEffect(() => {
    if (region) return undefined;
    let cancelled = false;
    resolveLocation({ prompt: false }).then((res) => {
      if (cancelled || res.status !== "ready") return;
      setRegion((prev) => prev || pinRegion(res.coord.lat, res.coord.lng));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasPin = value && isValidCoord(value.lat, value.lng);
  const pinKey = hasPin ? `${value.lat},${value.lng}` : null;
  const debouncedPinKey = useDebouncedValue(pinKey, 450);
  const isFirstPin = useRef(true);

  // Reverse-geocode the pin once it SETTLES (ticket N1) — debounced so a drag doesn't
  // fire a lookup per frame, and skipped on the very first render so opening the
  // picker with an already-saved pin (edit flow) never clobbers an existing address.
  // Never throws / never blocks: a denied permission or no match just leaves the
  // coordinate readout showing, exactly like before this feature existed.
  useEffect(() => {
    if (isFirstPin.current) {
      isFirstPin.current = false;
      return;
    }
    if (!debouncedPinKey) {
      setResolvedAddress(null);
      return;
    }
    const [lat, lng] = debouncedPinKey.split(",").map(Number);
    let cancelled = false;
    reverseGeocode(lat, lng)
      .then((addr) => {
        if (cancelled) return;
        setResolvedAddress(addr);
        if (addr && showAddress && onAddressChange) {
          onAddressChange(addr);
        }
      })
      // (AUDIT A-29) A rejected reverse-geocode was an unhandled promise; swallow
      // it deliberately (the address is optional) but keep the pin usable.
      .catch((err) => {
        if (!cancelled) {
          console.warn("[MapLocationPicker] reverse geocode failed:", err?.message);
          setResolvedAddress(null);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedPinKey]);

  const handleMapPress = (e) => {
    const { latitude, longitude } = e?.nativeEvent?.coordinate || {};
    if (isValidCoord(latitude, longitude)) {
      onChange?.({ lat: latitude, lng: longitude });
    }
  };

  const handleAddressChangeText = (text) => {
    setAddressNotFound(false);
    onAddressChange?.(text);
  };

  // Forward-geocode the typed address on submit/blur and move the pin there
  // (ticket N1). A miss surfaces the inline fallback message rather than crashing
  // or silently doing nothing; the manual-entry text itself is always preserved.
  const submitAddress = async () => {
    const query = (address || "").trim();
    if (!query) {
      setAddressNotFound(false);
      return;
    }
    setResolvingAddress(true);
    const coords = await forwardGeocode(query);
    setResolvingAddress(false);
    if (coords) {
      setAddressNotFound(false);
      setRegion(pinRegion(coords.lat, coords.lng));
      onChange?.(coords);
    } else {
      setAddressNotFound(true);
    }
  };

  const useMyLocation = async () => {
    try {
      setLocating(true);
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        // A tap that silently does nothing reads as a broken button; on Android a twice-refused
        // permission never shows the system dialog again, so Settings is the only way back.
        alertPermissionDenied(t, t("common.locationOffTitle"), t("common.locationOffBody"));
        return;
      }
      const pos = await Location.getCurrentPositionAsync({});
      const lat = pos?.coords?.latitude;
      const lng = pos?.coords?.longitude;
      if (isValidCoord(lat, lng)) {
        setRegion(pinRegion(lat, lng));
        onChange?.({ lat, lng });
      }
    } catch (err) {
      console.warn("[MapLocationPicker] location error", err?.message);
    } finally {
      setLocating(false);
    }
  };

  return (
    <View testID={testID}>
      {label ? (
        <Text
          style={{
            fontSize: 13,
            fontWeight: "700",
            color: C.warmBrown,
            marginBottom: 6,
          }}
        >
          {label}
        </Text>
      ) : null}

      {showAddress ? (
        <>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              marginBottom: addressNotFound ? 4 : 8,
            }}
          >
            <TextInput
              testID={`${testID}-address`}
              value={address}
              onChangeText={handleAddressChangeText}
              onSubmitEditing={submitAddress}
              onBlur={submitAddress}
              placeholder={t("map.addressPlaceholder")}
              placeholderTextColor={C.mutedBrown}
              style={{
                flex: 1,
                backgroundColor: C.card,
                borderWidth: 1.5,
                borderColor: addressNotFound ? C.coral : C.peach,
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 10,
                fontSize: 14,
                color: C.warmBrown,
              }}
            />
            {resolvingAddress ? (
              <ActivityIndicator
                testID={`${testID}-address-loading`}
                size="small"
                color={C.coral}
              />
            ) : null}
          </View>
          {addressNotFound ? (
            <Text
              testID={`${testID}-address-error`}
              style={{ fontSize: 12, color: C.coral, marginBottom: 8 }}
            >
              {t("map.addressNotFound")}
            </Text>
          ) : null}
        </>
      ) : null}

      {mapOn && !showMap ? (
        <View
          testID={`${testID}-no-map`}
          style={{
            height,
            borderRadius: 16,
            borderWidth: 1.5,
            borderColor: C.peach,
            backgroundColor: C.card,
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            padding: 16,
          }}
        >
          <MapPin size={20} color={C.mutedBrown} />
          <Text style={{ fontSize: 13, color: C.mutedBrown, textAlign: "center" }}>
            {t("map.noMapYet")}
          </Text>
          <TouchableOpacity
            testID={`${testID}-browse`}
            accessibilityRole="button"
            onPress={() => setBrowse(true)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={{ fontSize: 13, fontWeight: "700", color: C.coral }}>
              {t("map.browseMap")}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {showMap ? (
        <View
          style={{
            height,
            borderRadius: 16,
            overflow: "hidden",
            borderWidth: 1.5,
            borderColor: C.peach,
          }}
        >
          <MapView
            testID={`${testID}-map`}
            provider={PROVIDER_DEFAULT}
            style={{ flex: 1 }}
            region={region || undefined}
            onRegionChangeComplete={setRegion}
            onPress={handleMapPress}
          >
            {hasPin && (
              <Marker
                testID={`${testID}-marker`}
                coordinate={{ latitude: value.lat, longitude: value.lng }}
                draggable
                onDragEnd={handleMapPress}
              />
            )}
          </MapView>
        </View>
      ) : null}

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          marginTop: 8,
        }}
      >
        <View
          style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}
        >
          <MapPin size={14} color={hasPin ? C.coral : C.mutedBrown} />
          <Text
            numberOfLines={1}
            style={{ fontSize: 12, color: C.mutedBrown, flex: 1 }}
          >
            {hasPin
              ? resolvedAddress ||
                `${t("map.pinned")} · ${value.lat.toFixed(4)}, ${value.lng.toFixed(4)}`
              : showMap
                ? t("map.tapToDrop")
                : mapOn
                  ? t("map.noLocation")
                  : t("mapFallback.addressOrLocation")}
          </Text>
        </View>
        <TouchableOpacity
          testID={`${testID}-locate`}
          onPress={useMyLocation}
          disabled={locating}
          accessibilityRole="button"
          accessibilityState={{ disabled: !!locating, busy: !!locating }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            backgroundColor: C.sage,
            borderRadius: 12,
            paddingHorizontal: 12,
            paddingVertical: 8,
            opacity: locating ? 0.6 : 1,
          }}
        >
          {locating ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <Crosshair size={14} color="#FFF" />
          )}
          <Text style={{ fontSize: 12, fontWeight: "700", color: "#FFF" }}>
            {t("map.myLocation")}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
