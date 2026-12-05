// Night run 2 (area I): H-06 Accept / Decline are real 44dp targets, answer once, and are labelled; tabs + roles expose state.

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

let mockGrants;
let mockShared;
let mockInvite;
let mockRespond;
let mockRevoke;
let mockLeave;
let mockResend;
let mockSearch;
let mockCurrentPet;
const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), navigate: jest.fn() };

jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => globalThis.__sharingParams ?? {},
  Redirect: () => {
    throw new Error("pet-sharing must never render a <Redirect>");
  },
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k) => k }) }));
// The caregiver log-walk sheet pulls in react-query; stub it (its own test covers it).
jest.mock("@/components/Pets/CaregiverLogWalkModal", () => () => null);
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => mockCurrentPet,
  usePetProfile: () => ({ data: globalThis.__sharingPets }),
}));
jest.mock("@/hooks/useSearch", () => ({
  useDebouncedValue: (v) => v,
  useSearch: () => mockSearch,
}));
// Invite codes have their own tests (components/Pets/inviteCode.test.jsx).
jest.mock("@/components/Pets/InviteCodePanel", () => () => null);
jest.mock("@/components/Pets/RedeemInviteCard", () => () => null);
jest.mock("@/hooks/usePetSharing", () => ({
  usePetGrants: (petId) => {
    globalThis.__sharingGrantsPet = petId;
    return mockGrants;
  },
  useSharedWithMe: () => mockShared,
  useInviteCaregiver: () => mockInvite,
  useRespondGrant: () => mockRespond,
  useRevokeGrant: () => mockRevoke,
  useLeaveGrant: () => mockLeave,
  useResendInvite: () => mockResend,
}));

import PetSharingScreen from "./pet-sharing";

beforeEach(() => {
  jest.clearAllMocks();
  mockCurrentPet = { data: { id: 1, name: "Rex" }, isLoading: false };
  mockGrants = {
    data: [{ id: 10, grantee_username: "jane", role: "family", status: "active" }],
    isLoading: false,
  };
  mockShared = {
    data: [{ id: 20, pet_name: "Bella", owner_username: "bob", role: "caregiver", status: "pending" }],
    isLoading: false,
  };
  mockInvite = { mutate: jest.fn(), isPending: false };
  mockRespond = { mutate: jest.fn(), isPending: false };
  mockRevoke = { mutate: jest.fn(), isPending: false };
  mockLeave = { mutate: jest.fn(), isPending: false };
  mockResend = { mutate: jest.fn(), isPending: false };
  mockSearch = { data: { owners: [{ id: 8, username: "kim" }] }, isFetching: false };
});

const flat = (style) => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));

test("H-06: Accept and Decline are each at least 44dp, labelled Accept / Decline", () => {
  const { getByTestId } = render(<PetSharingScreen />);
  fireEvent.press(getByTestId("tab-shared"));
  for (const id of ["accept-20", "decline-20"]) {
    const s = flat(getByTestId(id).props.style);
    expect(s.minWidth).toBeGreaterThanOrEqual(44);
    expect(s.minHeight).toBeGreaterThanOrEqual(44);
  }
  expect(getByTestId("accept-20").props.accessibilityLabel).toBe("common.accept");
  expect(getByTestId("decline-20").props.accessibilityLabel).toBe("common.decline");
});

test("while an answer is being sent, Accept / Decline cannot send a second one", () => {
  mockRespond = { mutate: jest.fn(), isPending: true };
  const { getByTestId } = render(<PetSharingScreen />);
  fireEvent.press(getByTestId("tab-shared"));
  fireEvent.press(getByTestId("accept-20"));
  fireEvent.press(getByTestId("decline-20"));
  expect(mockRespond.mutate).not.toHaveBeenCalled();
});

test("tabs and the role choice tell a screen reader which one is selected", () => {
  const { getByTestId } = render(<PetSharingScreen />);
  expect(getByTestId("tab-manage").props.accessibilityState).toEqual({ selected: true });
  expect(getByTestId("tab-shared").props.accessibilityState).toEqual({ selected: false });
  expect(getByTestId("role-family").props.accessibilityState).toEqual({ selected: true });
  fireEvent.press(getByTestId("role-caregiver"));
  expect(getByTestId("role-caregiver").props.accessibilityState).toEqual({ selected: true });
});

test("the username search does not auto-capitalise or autocorrect", () => {
  const { getByTestId } = render(<PetSharingScreen />);
  const input = getByTestId("invite-search");
  expect(input.props.autoCapitalize).toBe("none");
  expect(input.props.autoCorrect).toBe(false);
});

test("common.decline exists in EN and ES", () => {
  expect(require("@/i18n/locales/en.json").common.decline).toBe("Decline");
  expect(require("@/i18n/locales/es.json").common.decline).toBe("Rechazar");
});
