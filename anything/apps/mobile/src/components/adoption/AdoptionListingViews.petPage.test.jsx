// The adoption pet page (Tats, 2026-12-12, after Chewy's adoptable-pet page): a photo board (big photo + thumbnails,
// "All photos" when more), a report card that lists only what is true, the shelter card with a link to its page,
// a heart that saves the dog to Favoritos, and the apply + chat actions in a bar that stays on screen.
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("en"));
jest.mock("expo-av", () => ({ Video: () => null, ResizeMode: {} }));
jest.mock("@/components/Map/MapLocationView", () => () => null);
jest.mock("@/components/moderation/ModerationMenu", () => ({ ModerationMenu: () => null }));
jest.mock("@/hooks/useSheetInsets", () => ({
  usePageSheetTopInset: () => 0,
  useSafeInsetsOrZero: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
const mockToggle = jest.fn();
let mockFavorites = [];
jest.mock("@/hooks/useProviders", () => ({
  useApplyForAdoption: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useStartThread: () => ({ mutate: jest.fn(), isPending: false }),
  useAdoptionCheckout: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useDonationOptions: () => ({ data: { mercadopago: true, transfer: null } }),
  useAdoptionFavorites: () => ({ data: mockFavorites }),
  useToggleAdoptionFavorite: () => ({ mutate: mockToggle, isPending: false }),
}));

import React from "react";
import { render, fireEvent, within } from "@testing-library/react-native";
import { ListingDetailModal } from "./AdoptionListingViews";

const place = { id: 9, name: "Refugio Sol" };
const base = {
  id: 1,
  name: "Nina",
  age_years: 2,
  age_months: 0,
  gender: "female",
  breed: "Mestiza",
  adoption_fee_cents: 0,
  currency: "ARS",
  provider_name: "Refugio Sol",
  provider_slug: "refugio-sol",
};
const open = (listing, props = {}) =>
  render(<ListingDetailModal data={{ listing, place }} onClose={jest.fn()} router={{ push: jest.fn() }} {...props} />);

beforeEach(() => {
  mockToggle.mockReset();
  mockFavorites = [];
});

test("six photos: a big photo, two thumbnails and an 'All photos' tile that opens every photo", () => {
  const photos = ["a", "b", "c", "d", "e", "f"].map((x) => `https://img.test/${x}.jpg`);
  const { getByTestId, queryByTestId, getByText } = open({ ...base, photo_urls: photos });
  expect(getByTestId("gallery-photo-0")).toBeTruthy();
  expect(getByTestId("photo-board-thumb-1")).toBeTruthy();
  expect(getByTestId("photo-board-thumb-2")).toBeTruthy();
  expect(queryByTestId("photo-board-thumb-3")).toBeNull();
  const all = getByTestId("photo-board-all");
  expect(within(all).getByText("+3")).toBeTruthy();
  expect(getByText("All photos")).toBeTruthy();
});

test("two photos: one thumbnail, no 'All photos' tile; no photos at all: the paw placeholder", () => {
  const two = open({ ...base, photo_urls: ["https://img.test/a.jpg", "https://img.test/b.jpg"] });
  expect(two.getByTestId("photo-board-thumb-1")).toBeTruthy();
  expect(two.queryByTestId("photo-board-all")).toBeNull();
  two.unmount();
  const none = open({ ...base, photo_urls: [] });
  expect(none.getByTestId("photo-board-empty")).toBeTruthy();
});

test("the short line and the report card show only what is true", () => {
  const { getByTestId, queryByTestId } = open({
    ...base,
    photo_urls: [],
    vaccination_status: "up_to_date",
    good_with_kids: true,
    good_with_cats: false,
  });
  expect(getByTestId("pet-subtitle").props.children).toBe("Female · 2 yrs · Mestiza");
  expect(getByTestId("report-vaccinated")).toBeTruthy();
  expect(getByTestId("report-kids")).toBeTruthy();
  expect(queryByTestId("report-cats")).toBeNull();
  expect(queryByTestId("report-dogs")).toBeNull();
});

test("no known traits: no empty report card", () => {
  const { queryByTestId } = open({ ...base, photo_urls: [] });
  expect(queryByTestId("report-card")).toBeNull();
});

test("'See the shelter' opens its page from the browse, and is hidden on the shelter's own page", () => {
  const router = { push: jest.fn() };
  const onClose = jest.fn();
  const browse = render(<ListingDetailModal data={{ listing: { ...base, photo_urls: [] }, place }} onClose={onClose} router={router} />);
  fireEvent.press(browse.getByTestId("view-shelter"));
  expect(onClose).toHaveBeenCalled();
  expect(router.push).toHaveBeenCalledWith({ pathname: "/service/provider", params: { slug: "refugio-sol" } });
  browse.unmount();
  const storefront = open({ ...base, photo_urls: [] }, { hideShelterLink: true });
  expect(storefront.queryByTestId("view-shelter")).toBeNull();
});

test("the heart saves the dog, and a saved dog's heart removes it", () => {
  const first = open({ ...base, photo_urls: [] });
  fireEvent.press(first.getByTestId("favorite-toggle"));
  expect(mockToggle.mock.calls[0][0]).toEqual({ listing_id: 1, favorited: true });
  first.unmount();
  mockFavorites = [{ listing_id: 1 }];
  const saved = open({ ...base, photo_urls: [] });
  expect(saved.getByTestId("favorite-toggle").props.accessibilityState.selected).toBe(true);
  fireEvent.press(saved.getByTestId("favorite-toggle"));
  expect(mockToggle.mock.calls[1][0]).toEqual({ listing_id: 1, favorited: false });
});

test("apply and chat sit together in the bar that stays on screen", () => {
  const { getByTestId } = open({ ...base, photo_urls: [] });
  const bar = getByTestId("adoption-action-bar");
  expect(within(bar).getByText("Apply to adopt")).toBeTruthy();
  expect(within(bar).getByTestId("chat-with-shelter")).toBeTruthy();
});

// iOS build 49 (Tats): "El centro está revisando tu solicitud" ran edge to edge in the bar. The status is short now,
// and the label can wrap to two centred lines (or shrink a little) inside a padded button.
test("an application under review: short status, padded, centred, can wrap", () => {
  const { getByTestId, getByText } = open({ ...base, photo_urls: [], my_application_status: "under_review" });
  const button = getByTestId("application-status-under_review");
  const label = getByText("Application under review");
  expect(label.props.numberOfLines).toBe(2);
  expect(label.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ textAlign: "center" })]));
  const flat = [].concat(button.props.style).reduce((a, s) => ({ ...a, ...(s || {}) }), {});
  expect(flat.paddingHorizontal).toBeGreaterThan(0);
});
