// Round 3 line-by-line pass of the vet/business onboarding (R3-5-01..04):
//   - a second tap on "Build my profile" / "Save & finish" in the same frame created the business
//     (or its services) twice: one request now;
//   - the close button on a screen opened by a deep link (no history) goes home instead of nowhere;
//   - a failed price-list upload never shows the raw "Upload failed: 500 <html>" text (EN + ES);
//   - buttons and the review checkboxes have roles / names for screen readers.
import React from "react";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";

let mockProviders;
const mockCreate = jest.fn();
const mockCreateLocation = jest.fn();
const mockEnrich = jest.fn();
const mockEnrichDoc = jest.fn();
const mockUpdate = jest.fn();
const mockCreateService = jest.fn();
const mockUpload = jest.fn();
const mockPickDocument = jest.fn();

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/utils/auth/useAuth", () => ({
  useAuth: () => ({
    isReady: true,
    isAuthenticated: true,
    signIn: jest.fn(),
    signUp: jest.fn(),
  }),
}));
jest.mock("@/hooks/useProviders", () => ({
  useMyProviders: () => mockProviders,
  useCreateProvider: () => ({ mutateAsync: mockCreate, isPending: false }),
  useCreateProviderLocation: () => ({ mutateAsync: mockCreateLocation, isPending: false }),
  useEnrichProvider: () => ({ mutateAsync: mockEnrich, isPending: false }),
  useEnrichProviderDocument: () => ({ mutateAsync: mockEnrichDoc, isPending: false }),
  useUpdateProvider: () => ({ mutateAsync: mockUpdate, isPending: false }),
  useCreateProviderService: () => ({ mutateAsync: mockCreateService, isPending: false }),
}));
jest.mock("@/utils/useUpload", () => ({
  __esModule: true,
  default: () => [mockUpload, { loading: false }],
}));
jest.mock("expo-document-picker", () => ({
  getDocumentAsync: (...args) => mockPickDocument(...args),
}));
// The shared map pin (ticket 2.81) → a button that drops a fixed coord.
jest.mock("@/components/Map/LocationField", () => {
  const { Text, TouchableOpacity } = require("react-native");
  return {
    __esModule: true,
    default: ({ onChange }) => (
      <TouchableOpacity
        onPress={() => onChange({ lat: 40.7128, lng: -74.006, address: "123 Bark St" })}
      >
        <Text>Drop pin</Text>
      </TouchableOpacity>
    ),
  };
});

import VetBusinessAccessScreen from "./vet-business-access";

const L = {
  en: require("@/i18n/locales/en.json").vetBusinessAccess,
  es: require("@/i18n/locales/es.json").vetBusinessAccess,
};

beforeEach(() => {
  mockProviders = { data: [], isLoading: false };
  [mockCreate, mockCreateLocation, mockEnrich, mockEnrichDoc, mockUpdate, mockCreateService,
    mockUpload, mockPickDocument, mockRouter.back, mockRouter.replace].forEach((m) => m.mockReset());
  mockRouter.canGoBack.mockReset().mockReturnValue(true);
  mockCreateLocation.mockResolvedValue({ id: 1 });
  mockEnrich.mockResolvedValue({ draft: {} });
  mockEnrichDoc.mockResolvedValue({ draft: {} });
  mockUpdate.mockResolvedValue({ id: 7 });
  mockCreateService.mockResolvedValue({ id: 1 });
});
afterEach(() => {
  delete global.__lang;
});

// Two taps that land before React re-renders (a real double tap): both reach the same onPress.
async function doubleTap(screen, label) {
  const button = screen.getByRole("button", { name: new RegExp(label) });
  await act(async () => {
    const press = findOnPress(button);
    press();
    press();
  });
}
function findOnPress(node) {
  for (let n = node; n; n = n.parent) if (typeof n.props?.onPress === "function") return n.props.onPress;
  throw new Error("no onPress");
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

describe.each(["en", "es"])("vet business onboarding (%s)", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
  });
  const T = () => L[lang];

  const fill = (screen) => {
    fireEvent.changeText(screen.getByPlaceholderText(T().businessNamePlaceholder), "Patitas Felices ñandú 🐾");
    fireEvent.press(screen.getByText(T().capVet));
  };

  test("two quick taps on Build my profile create ONE business", async () => {
    const d = deferred();
    mockCreate.mockReturnValue(d.promise);
    const screen = render(<VetBusinessAccessScreen />);
    fill(screen);
    await doubleTap(screen, T().buildMyProfile);
    await act(async () => d.resolve({ id: 7, name: "Patitas" }));
    expect(await screen.findByText(T().createdHeading)).toBeTruthy();
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0].name).toBe("Patitas Felices ñandú 🐾");
  });

  test("two quick taps on Save & finish create each service ONCE", async () => {
    mockCreate.mockResolvedValue({ id: 7, name: "Patitas" });
    mockEnrich.mockResolvedValue({ draft: { services: [{ name: "Consulta", price: "50" }] } });
    const d = deferred();
    mockCreateService.mockReturnValue(d.promise);
    const screen = render(<VetBusinessAccessScreen />);
    fill(screen);
    fireEvent.press(screen.getByText(T().buildMyProfile));
    expect(await screen.findByText(T().reviewTitle)).toBeTruthy();
    await doubleTap(screen, T().saveAndFinish);
    await act(async () => d.resolve({ id: 1 }));
    expect(await screen.findByText(T().createdHeading)).toBeTruthy();
    expect(mockCreateService).toHaveBeenCalledTimes(1);
    // The proposed row's checkbox is named after the service, not silent.
    expect(screen.queryByText(T().reviewTitle)).toBeNull();
  });

  test("a failed price-list upload says so in the app language, never the raw server text", async () => {
    mockPickDocument.mockResolvedValue({ assets: [{ uri: "file://x.pdf", name: "precios.pdf", mimeType: "application/pdf" }] });
    mockUpload.mockResolvedValue({ error: "Upload failed: 500 <html>Internal Server Error</html>" });
    const screen = render(<VetBusinessAccessScreen />);
    await act(async () => {
      fireEvent.press(screen.getByText(T().uploadPriceHint));
    });
    expect(await screen.findByText(T().uploadFailed)).toBeTruthy();
    expect(screen.queryByText(/Upload failed: 500/)).toBeNull();
  });

  // R6-3-05: a file over the 25 MB cap is refused before the upload, with a "too big" message (not a generic failure).
  test("a price list over 25 MB says it is too big, in the app language", async () => {
    mockPickDocument.mockResolvedValue({ assets: [{ uri: "file://big.pdf", name: "precios.pdf", mimeType: "application/pdf", size: 40e6 }] });
    mockUpload.mockResolvedValue({ error: "Upload failed: File too large.", tooLarge: true });
    const screen = render(<VetBusinessAccessScreen />);
    await act(async () => {
      fireEvent.press(screen.getByText(T().uploadPriceHint));
    });
    expect(await screen.findByText(T().fileTooLarge)).toBeTruthy();
    expect(screen.queryByText(T().uploadFailed)).toBeNull();
  });

  test("buttons and checkboxes are named for screen readers", async () => {
    mockCreate.mockResolvedValue({ id: 7, name: "Patitas" });
    mockEnrich.mockResolvedValue({ draft: { services: [{ name: "Consulta", price: "50" }] } });
    const screen = render(<VetBusinessAccessScreen />);
    expect(screen.getByRole("checkbox", { name: T().capVet })).toBeTruthy();
    expect(screen.getByRole("button", { name: new RegExp(T().buildMyProfile) })).toBeTruthy();
    fill(screen);
    fireEvent.press(screen.getByText(T().buildMyProfile));
    expect(await screen.findByText(T().reviewTitle)).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Consulta" })).toBeTruthy();
  });
});

test("close on a screen opened by a deep link (no history) goes home", () => {
  mockRouter.canGoBack.mockReturnValue(false);
  const screen = render(<VetBusinessAccessScreen />);
  fireEvent.press(screen.getByLabelText("Close"));
  expect(mockRouter.replace).toHaveBeenCalledWith("/");
  expect(mockRouter.back).not.toHaveBeenCalled();
});

test("close with a screen behind goes back", () => {
  const screen = render(<VetBusinessAccessScreen />);
  fireEvent.press(screen.getByLabelText("Close"));
  expect(mockRouter.back).toHaveBeenCalled();
});
