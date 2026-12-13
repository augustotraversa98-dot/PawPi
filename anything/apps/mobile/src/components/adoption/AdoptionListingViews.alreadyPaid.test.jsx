// Round 2 (payments): paying an adoption fee that was already paid (a second tap, another phone) is refused by the
// server with 409 already_paid. The owner reads "Ya está pagado", not the "payments unavailable" title every other
// checkout failure used to get.
const mockCheckout = jest.fn();
jest.mock("@/hooks/useProviders", () => ({
  useApplyForAdoption: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useStartThread: () => ({ mutate: jest.fn(), isPending: false }),
  useAdoptionCheckout: () => ({ mutateAsync: mockCheckout, isPending: false }),
  useDonationOptions: () => ({ data: { mercadopago: true, transfer: null } }),
  useAdoptionFavorites: () => ({ data: [] }),
  useToggleAdoptionFavorite: () => ({ mutate: jest.fn(), isPending: false }),
}));

import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { ListingDetailModal } from "./AdoptionListingViews";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("expo-av", () => ({ Video: () => null, ResizeMode: {} }));
jest.mock("@/components/Map/MapLocationView", () => () => null);
jest.mock("@/components/moderation/ModerationMenu", () => ({ ModerationMenu: () => null }));
jest.mock("@/hooks/useSheetInsets", () => ({
  usePageSheetTopInset: () => 0,
  useSafeInsetsOrZero: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const place = { id: 9, name: "Refugio" };
const listing = {
  id: 1,
  name: "Nina",
  age_years: 2,
  age_months: 0,
  photo_urls: [],
  adoption_fee_cents: 150000,
  currency: "ARS",
};

beforeEach(() => {
  mockCheckout.mockReset();
});

test("an adoption fee that was already paid says 'Ya está pagado'", async () => {
  mockCheckout.mockRejectedValueOnce(
    Object.assign(new Error("Esto ya está pagado. No se cobró nada de nuevo."), { code: "already_paid", status: 409 }),
  );
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByText } = render(
    <ListingDetailModal data={{ listing, place }} onClose={() => {}} router={{ push: jest.fn() }} />,
  );
  fireEvent.press(getByText(/^Pagar aporte de adopción · /));
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  expect(alert).toHaveBeenCalledWith("Ya está pagado", "Esto ya está pagado, así que no se cobró nada de nuevo.");
  expect(mockCheckout).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "adoption_fee", source_ref: "adoption-listing-1" }),
  );
  alert.mockRestore();
});

test("payments not set up keeps its own title", async () => {
  mockCheckout.mockRejectedValueOnce(
    Object.assign(new Error("Los pagos en línea todavía no están disponibles. No se cobró nada."), {
      code: "payments_not_configured",
      status: 503,
    }),
  );
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByText } = render(
    <ListingDetailModal data={{ listing, place }} onClose={() => {}} router={{ push: jest.fn() }} />,
  );
  fireEvent.press(getByText(/^Pagar aporte de adopción · /));
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  expect(alert.mock.calls[0][0]).not.toBe("Ya está pagado");
  alert.mockRestore();
});
