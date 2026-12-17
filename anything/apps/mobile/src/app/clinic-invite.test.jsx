import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ code: "ABCD-EFGH-JKMN" }),
}));
jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key) }),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
const mockSelect = jest.fn();
jest.mock("@/store/selectedPetStore", () => ({ __esModule: true, default: (pick) => pick({ setSelectedPetId: mockSelect }) }));
const mockShare = jest.fn();
jest.mock("@/hooks/useCareAccessGrants", () => ({
  useShareRecord: () => ({
    mutateAsync: async (choice) => {
      mockShare(choice);
      return { outcome: "shared" };
    },
  }),
}));
jest.mock("@/hooks/useSmartEntryStatus", () => ({ useSmartEntryInfo: () => ({ enabled: false }) }));

import ClinicInviteScreen from "./clinic-invite";
import RedeemInviteCard from "@/components/Pets/RedeemInviteCard";

const CODE = "ABCD-EFGH-JKMN";
const invite = (over = {}) => ({
  clinic_name: "Patitas",
  email_hint: "a***@example.com",
  needs_email_code: false,
  pets: [{ patient_id: 5, name: "Mango", same_name: [] }],
  ...over,
});
const done = { provider_id: 3, clinic_name: "Patitas", pets: [{ pet_id: 9, name: "Mango" }] };
const answer = (status, data) => ({ ok: status < 300, status, json: async () => data });
let client;
const open = (ui) => render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
const sent = (n) => [global.fetch.mock.calls[n][0], JSON.parse(global.fetch.mock.calls[n][1].body)];

beforeEach(() => {
  jest.clearAllMocks();
  client = new QueryClient({ defaultOptions: { mutations: { gcTime: 0 }, queries: { gcTime: 0 } } });
  global.fetch = jest.fn();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => client.clear());

it("accepts, opens on the pet, and shares only after a yes", async () => {
  global.fetch.mockResolvedValueOnce(answer(200, { invite: invite() })).mockResolvedValueOnce(answer(200, done));
  open(<ClinicInviteScreen />);
  fireEvent.press(await screen.findByTestId("clinic-invite-accept"));
  await screen.findByTestId("clinic-invite-done");
  expect(sent(1)).toEqual(["/api/clinic-invites/accept", { code: CODE, choices: {} }]);
  expect(mockSelect).toHaveBeenCalledWith(9);
  expect(mockShare).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(screen.getByTestId("share-yes")));
  expect(mockShare).toHaveBeenCalledWith(expect.objectContaining({ petId: 9, providerId: 3, expiry: "until_revoked" }));
  expect(screen.getByText(/share.shared/)).toBeTruthy();
});

it("asks about a pet with the same name before it can be accepted", async () => {
  const pets = [{ patient_id: 5, name: "Mango", same_name: [{ pet_id: 77, name: "Mango" }] }];
  global.fetch.mockResolvedValueOnce(answer(200, { invite: invite({ pets }) })).mockResolvedValueOnce(answer(200, done));
  open(<ClinicInviteScreen />);
  const accept = await screen.findByTestId("clinic-invite-accept");
  fireEvent.press(accept);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByTestId("choice-5-77"));
  fireEvent.press(screen.getByTestId("clinic-invite-accept"));
  await screen.findByTestId("clinic-invite-done");
  expect(sent(1)[1].choices).toEqual({ 5: "77" });
});

it("checks the mailbox when the account uses another email", async () => {
  global.fetch
    .mockResolvedValueOnce(answer(200, { invite: invite({ needs_email_code: true }) }))
    .mockResolvedValueOnce(answer(200, { sent: true }))
    .mockResolvedValueOnce(answer(400, { code: "clinic_invite_confirm_wrong" }));
  open(<ClinicInviteScreen />);
  fireEvent.press(await screen.findByTestId("clinic-invite-send-digits"));
  fireEvent.changeText(await screen.findByTestId("clinic-invite-digits"), "12 34 56");
  fireEvent.press(screen.getByTestId("clinic-invite-accept"));
  expect(await screen.findByText("clinicInvite.errors.confirm_wrong")).toBeTruthy();
  expect(sent(2)[1]).toEqual({ code: CODE, choices: {}, confirm: "123456" });
});

it("invited by WhatsApp, asks for the end of the phone", async () => {
  global.fetch
    .mockResolvedValueOnce(answer(200, { invite: invite({ needs_phone_digits: true, email_hint: null }) }))
    .mockResolvedValueOnce(answer(400, { code: "clinic_invite_phone_wrong" }))
    .mockResolvedValueOnce(answer(200, done));
  open(<ClinicInviteScreen />);
  fireEvent.changeText(await screen.findByTestId("clinic-invite-phone-digits"), "12-345");
  fireEvent.press(screen.getByTestId("clinic-invite-accept"));
  await screen.findByText("clinicInvite.errors.phone_wrong");
  fireEvent.press(screen.getByTestId("clinic-invite-accept"));
  await screen.findByTestId("clinic-invite-done");
  expect(sent(1)).toEqual(["/api/clinic-invites/accept", { code: CODE, choices: {}, confirm: "1234" }]);
  expect(screen.queryByTestId("clinic-invite-send-digits")).toBeNull();
});

it("says why an invitation cannot be used", async () => {
  global.fetch.mockResolvedValueOnce(answer(410, { code: "clinic_invite_expired" }));
  open(<ClinicInviteScreen />);
  expect(await screen.findByText("clinicInvite.errors.expired")).toBeTruthy();
});

describe("the code field", () => {
  const type = async () => {
    open(<RedeemInviteCard />);
    fireEvent.changeText(screen.getByTestId("redeem-invite-input"), CODE);
    await act(async () => fireEvent.press(screen.getByTestId("redeem-invite-join")));
  };
  it("opens a vet's code on its own screen without accepting anything", async () => {
    global.fetch.mockResolvedValueOnce(answer(200, { invite: invite() }));
    await type();
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/clinic-invite", params: { code: CODE } });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
  it.each([[404, { code: "clinic_invite_invalid" }], [503, { code: "clinic_invites_unavailable" }], [500, {}]])(
    "goes on with a family code when it is not a vet's (%s)",
    async (status, body) => {
      global.fetch.mockResolvedValueOnce(answer(status, body)).mockResolvedValueOnce(answer(200, { pet_id: 4, pet_name: "Luna" }));
      await type();
      await waitFor(() => expect(mockSelect).toHaveBeenCalledWith(4));
      expect(sent(1)).toEqual(["/api/pet-invite-codes/redeem", { code: CODE }]);
    },
  );
});
