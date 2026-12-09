// Tapping the vet on a treatment or its routine: Chat (prewritten first line, EN/ES) or View profile.
import { Alert } from "react-native";
import { act, renderHook } from "@testing-library/react-native";

const mockLang = { current: "en" };
const mockPush = jest.fn();
const mockStart = jest.fn();
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLang.current).useTranslation(),
}));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("@/hooks/useProviders", () => ({ useStartThread: () => ({ mutateAsync: mockStart }) }));
jest.mock("@/utils/appAlert", () => ({ friendlyErrorMessage: () => "oops" }));

import { useVetContact } from "./useVetContact";

let alertSpy;
beforeEach(() => {
  mockLang.current = "en";
  mockPush.mockReset();
  mockStart.mockReset().mockResolvedValue({ thread: { id: 11, owner_user_id: 2 } });
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  global.fetch = jest.fn();
});
afterEach(() => alertSpy.mockRestore());

const vet = { providerId: 3, providerSlug: "vet-krauss", providerName: "Vet Krauss", medicine: "Amoxicilina", petName: "Mango" };

test.each([
  ["en", "Hi! I have a question about Mango's treatment (Amoxicilina): ", ["Chat", "View profile", "Cancel"]],
  ["es", "¡Hola! Tengo una duda sobre el tratamiento de Mango (Amoxicilina): ", ["Chatear", "Ver perfil", "Cancelar"]],
])("(%s) Chat opens the vet's conversation with the first line written; View profile opens their page", async (lang, draft, labels) => {
  mockLang.current = lang;
  const { result } = renderHook(() => useVetContact());
  await act(async () => result.current(vet));
  const [title, , buttons] = alertSpy.mock.calls[0];
  expect(title).toBe("Vet Krauss");
  expect(buttons.map((b) => b.text)).toEqual(labels);
  await act(async () => buttons[0].onPress());
  expect(mockStart).toHaveBeenCalledWith({ providerId: 3 });
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/provider-chat",
    params: { threadId: "11", providerName: "Vet Krauss", providerSlug: "vet-krauss", ownerUserId: "2", draft },
  });
  buttons[1].onPress();
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/service/provider", params: { slug: "vet-krauss" } });
});

test("a routine knows only its treatment: the vet is looked up from the pet's treatments", async () => {
  global.fetch.mockResolvedValue({
    ok: true,
    json: async () => ({ plans: [{ id: 4, providerId: 3, providerSlug: "vet-krauss", providerName: "Vet Krauss" }] }),
  });
  const { result } = renderHook(() => useVetContact());
  await act(async () => result.current({ providerName: "Vet Krauss", petId: "9", carePlanId: 4 }));
  expect(global.fetch).toHaveBeenCalledWith("/api/care-plans?petId=9");
  expect(alertSpy.mock.calls[0][2].map((b) => b.text)).toEqual(["Chat", "View profile", "Cancel"]);
});

test("nothing to reach: says so instead of a dead tap", async () => {
  global.fetch.mockResolvedValue({ ok: false });
  const { result } = renderHook(() => useVetContact());
  await act(async () => result.current({ providerName: "Vet Krauss", petId: "9", carePlanId: 4 }));
  expect(alertSpy).toHaveBeenCalledWith("Vet Krauss", "This vet can't be reached from PawPi right now.");
});
