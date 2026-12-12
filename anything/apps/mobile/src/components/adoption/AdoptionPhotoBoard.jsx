import React, { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { View, Text, ScrollView, Modal, Dimensions } from "react-native";
// Network photos: cached, downsampled, retried (see RemoteImage).
import Image from "@/components/ui/RemoteImage";
import { Video, ResizeMode } from "expo-av";
import { PawPrint, ChevronLeft, ChevronRight, LayoutGrid, Play, X } from "lucide-react-native";
import { usePageSheetTopInset, useSafeInsetsOrZero } from "@/hooks/useSheetInsets";
import { COLORS } from "@/constants/colors";
import { TYPE, RADIUS, SPACING } from "@/constants/theme";
import { PressableScale } from "@/components/ui";

// The adoption pet's photo BOARD (Tats, 2026-12-12): one big swipeable hero photo with arrows and dots, then a row
// of up to three thumbnails under it. When the dog has more media than fits, the last thumbnail reads "All photos"
// and opens every photo stacked full width. Photos first, the intro video last; nothing at all → a paw placeholder
// (never fake media).

const THUMBS = 3;

export function mediaItems(photos, video) {
  return [
    ...(Array.isArray(photos) ? photos.filter(Boolean).map((uri) => ({ type: "photo", uri })) : []),
    ...(video ? [{ type: "video", uri: video }] : []),
  ];
}

function RoundButton({ onPress, label, children, style, testID }) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      style={[
        {
          width: 36,
          height: 36,
          borderRadius: 18,
          backgroundColor: COLORS.card + "E6",
          alignItems: "center",
          justifyContent: "center",
        },
        style,
      ]}
    >
      {children}
    </PressableScale>
  );
}

function VideoTile({ size }) {
  return (
    <View style={{ flex: 1, backgroundColor: COLORS.warmBrown, alignItems: "center", justifyContent: "center" }}>
      <Play size={size} color={COLORS.cream} fill={COLORS.cream} />
    </View>
  );
}

export function PhotoBoard({ photos, video, name }) {
  const { t } = useTranslation();
  const items = mediaItems(photos, video);
  const [page, setPage] = useState(0);
  const [allOpen, setAllOpen] = useState(false);
  const scroller = useRef(null);
  const width = Dimensions.get("window").width - SPACING.lg * 2;
  const heroH = Math.round(width * 0.75);
  const gap = SPACING.sm;
  const thumbW = (width - gap * (THUMBS - 1)) / THUMBS;
  const thumbH = Math.round(thumbW * 0.78);

  if (items.length === 0) {
    return (
      <View
        testID="photo-board-empty"
        style={{
          marginHorizontal: SPACING.lg,
          height: heroH,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.sand,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <PawPrint size={56} color={COLORS.coral} />
      </View>
    );
  }

  const goTo = (i) => {
    const next = Math.max(0, Math.min(items.length - 1, i));
    setPage(next);
    scroller.current?.scrollTo?.({ x: next * width, animated: true });
  };

  // Thumbnails show the media AFTER the hero's first one, so the board never repeats the big photo on open.
  const rest = items.slice(1);
  const thumbs = rest.slice(0, THUMBS);
  const hidden = rest.length - thumbs.length;

  return (
    <View testID="photo-board" style={{ paddingHorizontal: SPACING.lg }}>
      <View style={{ width, height: heroH, borderRadius: RADIUS.card, overflow: "hidden", backgroundColor: COLORS.sand }}>
        <ScrollView
          ref={scroller}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / Math.max(1, width)))}
        >
          {items.map((item, i) =>
            item.type === "photo" ? (
              <PressableScale
                key={`p${i}`}
                accessibilityRole="imagebutton"
                accessibilityLabel={t("adoption.listing.photoOf", { name, n: i + 1, total: items.length })}
                onPress={() => setAllOpen(true)}
                scaleTo={1}
              >
                <Image
                  testID={`gallery-photo-${i}`}
                  source={{ uri: item.uri }}
                  style={{ width, height: heroH, backgroundColor: COLORS.sand }}
                />
              </PressableScale>
            ) : (
              <Video
                key={`v${i}`}
                testID="gallery-video"
                source={{ uri: item.uri }}
                useNativeControls
                resizeMode={ResizeMode.CONTAIN}
                style={{ width, height: heroH, backgroundColor: COLORS.warmBrown }}
              />
            ),
          )}
        </ScrollView>
        {items.length > 1 ? (
          <>
            {page > 0 ? (
              <RoundButton
                testID="photo-board-prev"
                label={t("adoption.listing.previousPhoto")}
                onPress={() => goTo(page - 1)}
                style={{ position: "absolute", left: SPACING.md, top: heroH / 2 - 18 }}
              >
                <ChevronLeft size={20} color={COLORS.warmBrown} />
              </RoundButton>
            ) : null}
            {page < items.length - 1 ? (
              <RoundButton
                testID="photo-board-next"
                label={t("adoption.listing.nextPhoto")}
                onPress={() => goTo(page + 1)}
                style={{ position: "absolute", right: SPACING.md, top: heroH / 2 - 18 }}
              >
                <ChevronRight size={20} color={COLORS.warmBrown} />
              </RoundButton>
            ) : null}
            <View
              pointerEvents="none"
              style={{ position: "absolute", bottom: SPACING.md, left: 0, right: 0, flexDirection: "row", justifyContent: "center", gap: 6 }}
            >
              {items.map((_, i) => (
                <View
                  key={i}
                  style={{
                    width: i === page ? 18 : 7,
                    height: 7,
                    borderRadius: RADIUS.chip,
                    backgroundColor: i === page ? COLORS.card : COLORS.card + "99",
                  }}
                />
              ))}
            </View>
          </>
        ) : null}
      </View>

      {thumbs.length > 0 ? (
        <View style={{ flexDirection: "row", gap, marginTop: gap }}>
          {thumbs.map((item, k) => {
            const index = k + 1;
            const isLast = k === thumbs.length - 1;
            const showAll = isLast && hidden > 0;
            return (
              <PressableScale
                key={index}
                accessibilityRole="button"
                accessibilityLabel={showAll ? t("adoption.listing.allPhotos") : t("adoption.listing.photoOf", { name, n: index + 1, total: items.length })}
                testID={showAll ? "photo-board-all" : `photo-board-thumb-${index}`}
                onPress={() => (showAll ? setAllOpen(true) : goTo(index))}
                style={{
                  width: thumbW,
                  height: thumbH,
                  borderRadius: RADIUS.md,
                  overflow: "hidden",
                  backgroundColor: COLORS.sand,
                  borderWidth: 2,
                  borderColor: page === index ? COLORS.coral : "transparent",
                }}
              >
                {item.type === "photo" ? (
                  <Image source={{ uri: item.uri }} style={{ width: "100%", height: "100%" }} />
                ) : (
                  <VideoTile size={22} />
                )}
                {showAll ? (
                  <View
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      right: 0,
                      bottom: 0,
                      backgroundColor: COLORS.warmBrown + "8C",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 4,
                    }}
                  >
                    <LayoutGrid size={20} color={COLORS.cream} />
                    <Text style={[TYPE.subhead, { color: COLORS.cream, fontWeight: "800" }]} numberOfLines={1}>
                      {t("adoption.listing.allPhotos")}
                    </Text>
                    <Text style={[TYPE.caption, { color: COLORS.cream }]}>{`+${hidden + 1}`}</Text>
                  </View>
                ) : null}
              </PressableScale>
            );
          })}
        </View>
      ) : null}

      <AllPhotosSheet
        visible={allOpen}
        items={items}
        name={name}
        onClose={() => setAllOpen(false)}
        onPick={(i) => {
          setAllOpen(false);
          goTo(i);
        }}
      />
    </View>
  );
}

// Every photo, stacked full width on a cream page (the "All images" view). Tapping one jumps the board to it.
function AllPhotosSheet({ visible, items, name, onClose, onPick }) {
  const { t } = useTranslation();
  const sheetTop = usePageSheetTopInset();
  const { bottom: bottomInset } = useSafeInsetsOrZero();
  const width = Dimensions.get("window").width - SPACING.lg * 2;
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View testID="all-photos" style={{ flex: 1, backgroundColor: COLORS.cream }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            padding: SPACING.lg,
            paddingTop: SPACING.lg + sheetTop,
          }}
        >
          <Text style={[TYPE.title2, { color: COLORS.warmBrown, flex: 1 }]} numberOfLines={1}>
            {t("adoption.listing.allPhotosOf", { name })}
          </Text>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={t("common.close")}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            onPress={onClose}
          >
            <X size={22} color={COLORS.warmBrown} />
          </PressableScale>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: SPACING.lg, paddingBottom: SPACING.huge + bottomInset, gap: SPACING.md }}>
          {items.map((item, i) =>
            item.type === "photo" ? (
              <PressableScale key={i} accessibilityRole="imagebutton" onPress={() => onPick(i)} scaleTo={0.99}>
                <Image
                  source={{ uri: item.uri }}
                  style={{ width, height: Math.round(width * 0.8), borderRadius: RADIUS.card, backgroundColor: COLORS.sand }}
                />
              </PressableScale>
            ) : (
              <View key={i} style={{ width, height: Math.round(width * 0.8), borderRadius: RADIUS.card, overflow: "hidden" }}>
                <Video
                  source={{ uri: item.uri }}
                  useNativeControls
                  resizeMode={ResizeMode.CONTAIN}
                  style={{ width: "100%", height: "100%", backgroundColor: COLORS.warmBrown }}
                />
              </View>
            ),
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}
