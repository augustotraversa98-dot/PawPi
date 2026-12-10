// Cold start / offline launch: the pet switcher must not say "Add your first pet" to a user who has pets just because the pets
// read has not answered yet (or failed). It asks to add a pet only once the read answered with ZERO pets.
import React from "react";
import { render } from "@testing-library/react-native";

let mockCurrent;
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => mockCurrent }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("./PetAvatar", () => ({ PetAvatar: () => null }));
jest.mock("./PetPickerSheet", () => ({ PetPickerSheet: () => null }));
jest.mock("./AddDogModal", () => ({ AddDogModal: () => null }));
jest.mock("./SharedPetBadge", () => ({ SharedPetBadge: () => null }));

import { PetSwitcher } from "./PetSwitcher";

const LOADING = { data: null, isLoading: true, isError: false, hasPet: false, hasNoPets: false };
const FAILED = { data: null, isLoading: false, isError: true, hasPet: false, hasNoPets: false };
const NO_PETS = { data: null, isLoading: false, isError: false, hasPet: false, hasNoPets: true };
const REX = { data: { id: 1, name: "Rex" }, isLoading: false, isError: false, hasPet: true, hasNoPets: false };

describe.each(["pill", "row"])("PetSwitcher (%s)", (variant) => {
  test.each([
    ["still loading", LOADING],
    ["the read failed (offline launch)", FAILED],
  ])("%s: no 'Add your … pet' copy", (_label, state) => {
    mockCurrent = state;
    const { queryByText } = render(<PetSwitcher variant={variant} />);
    expect(queryByText("Add your first pet")).toBeNull();
    expect(queryByText("Add your pet")).toBeNull();
  });

  test("the read answered with zero pets: asks to add one", () => {
    mockCurrent = NO_PETS;
    const { getByText } = render(<PetSwitcher variant={variant} />);
    expect(getByText(variant === "row" ? "Add your first pet" : "Add your pet")).toBeTruthy();
  });

  test("an active pet shows its name", () => {
    mockCurrent = REX;
    const { getByText } = render(<PetSwitcher variant={variant} />);
    expect(getByText(/Rex/)).toBeTruthy();
  });
});
