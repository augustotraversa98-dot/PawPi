// QA night 2026-12-05 (Android) N-42: a dog with no adoption fee showed "Sin aporte de adopción" as a faded,
// disabled-looking button between the real actions. It is information, so it reads as a plain line now;
// a dog WITH a fee keeps its pay button.
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("expo-av", () => ({ Video: () => null, ResizeMode: {} }));
jest.mock("@/components/Map/MapLocationView", () => () => null);
jest.mock("@/components/moderation/ModerationMenu", () => ({ ModerationMenu: () => null }));
jest.mock("@/hooks/useSheetInsets", () => ({
  usePageSheetTopInset: () => 0,
  useSafeInsetsOrZero: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/hooks/useProviders", () => ({
  useApplyForAdoption: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useStartThread: () => ({ mutate: jest.fn(), isPending: false }),
  useAdoptionCheckout: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useDonationOptions: () => ({ data: { mercadopago: true, transfer: null } }),
  useAdoptionFavorites: () => ({ data: [] }),
  useToggleAdoptionFavorite: () => ({ mutate: jest.fn(), isPending: false }),
}));

import React from "react";
import { render } from "@testing-library/react-native";
import { ListingDetailModal } from "./AdoptionListingViews";

const place = { id: 9, name: "Refugio" };
const listing = (fee) => ({
  id: 1,
  name: "Nina",
  age_years: 2,
  age_months: 0,
  photo_urls: [],
  adoption_fee_cents: fee,
  currency: "ARS",
});

test("no fee: a plain info line, not a button", () => {
  const { getByTestId, getByText } = render(
    <ListingDetailModal data={{ listing: listing(0), place }} onClose={() => {}} router={{ push: jest.fn() }} />,
  );
  const line = getByTestId("adoption-no-fee");
  expect(line.props.children).toBe("Sin aporte de adopción");
  // Not inside anything pressable: no button role, no disabled state on an ancestor.
  let node = getByText("Sin aporte de adopción");
  while (node) {
    expect(node.props.accessibilityRole).not.toBe("button");
    expect(node.props.onPress).toBeUndefined();
    node = node.parent;
    if (node && node.type === ListingDetailModal) break;
  }
});

test("with a fee: the pay button is still there and the info line is not", () => {
  const { queryByTestId, getByText } = render(
    <ListingDetailModal data={{ listing: listing(150000), place }} onClose={() => {}} router={{ push: jest.fn() }} />,
  );
  expect(queryByTestId("adoption-no-fee")).toBeNull();
  expect(getByText(/^Pagar aporte de adopción · /)).toBeTruthy();
});
