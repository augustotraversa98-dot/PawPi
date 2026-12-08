// Android pass F (2026-12): the Messages hub and the owner's business-thread list printed a
// hardcoded English "Yesterday" / "now" next to each conversation, also with the app in Spanish.
// Spanish catalog + hooks mocked; asserts the relative-time labels localize and nothing throws.

import React from "react";
import { render } from "@testing-library/react-native";

let mockDM;
let mockBiz;

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props) => <View {...props} /> };
});
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/hooks/useDMs", () => ({
  useDMThreads: () => mockDM,
  useStartDM: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock("@/hooks/useProviders", () => ({
  useMyThreads: () => mockBiz,
}));
jest.mock("@/hooks/useSearch", () => ({
  useSearch: () => ({ data: { owners: [] }, isFetching: false }),
  useDebouncedValue: (v) => v,
}));

import MessagesScreen from "./messages";
import ProviderMessagesScreen from "./provider-messages";

// Early yesterday: more than 24 h ago AND on the previous calendar day ("Ayer" counts calendar days, R4-3-04).
const yesterdayEarly = () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  d.setHours(0, 0, 1, 0);
  return d.toISOString();
};

beforeEach(() => {
  mockDM = { data: [], isLoading: false };
  mockBiz = { data: [], isLoading: false };
});

test("Messages hub: a conversation from yesterday reads 'Ayer', never 'Yesterday'", () => {
  mockDM = {
    data: [
      {
        id: 3,
        other_user_id: 9,
        other_name: "Juana Pérez con un nombre muy largo para la pantalla",
        last_message_body: "hola",
        last_message_at: yesterdayEarly(),
        unread_count: 1,
      },
    ],
    isLoading: false,
  };
  const { getByText, queryByText } = render(<MessagesScreen />);
  expect(getByText("Ayer")).toBeTruthy();
  expect(queryByText("Yesterday")).toBeNull();
});

test("Provider messages: 'Recién' and 'Ayer' in Spanish", () => {
  mockBiz = {
    data: [
      { id: 7, provider_name: "Veterinaria", owner_user_id: 5, last_message_body: "ok", last_message_at: new Date().toISOString(), unread_count: 0 },
      { id: 8, provider_name: "Paseador", owner_user_id: 5, last_message_body: "ok", last_message_at: yesterdayEarly(), unread_count: 2 },
    ],
    isLoading: false,
    refetch: jest.fn(),
  };
  const { getByText, queryByText } = render(<ProviderMessagesScreen />);
  expect(getByText("Recién")).toBeTruthy();
  expect(getByText("Ayer")).toBeTruthy();
  expect(queryByText("now")).toBeNull();
  expect(queryByText("Yesterday")).toBeNull();
});

test("Provider messages: empty list renders without crashing", () => {
  mockBiz = { data: undefined, isLoading: false, refetch: jest.fn() };
  expect(() => render(<ProviderMessagesScreen />)).not.toThrow();
});

// Android pass F-09: a failed load is an error + Retry, never "no conversations yet".
test("Messages hub: a failed load shows a Spanish error with Retry, not the empty state", () => {
  const { fireEvent } = require("@testing-library/react-native");
  const es = require("@/i18n/locales/es.json");
  const refetch = jest.fn();
  mockDM = { data: undefined, isLoading: false, isError: true, refetch };
  const { getByTestId, getByText, queryByText } = render(<MessagesScreen />);
  expect(getByTestId("messages-error")).toBeTruthy();
  expect(getByText(es.common.somethingWrong)).toBeTruthy();
  expect(queryByText(es.messagesScreen.emptyTitle)).toBeNull();
  fireEvent.press(getByText(es.common.retry));
  expect(refetch).toHaveBeenCalled();
});

// Night run 2 R2-G-12: the owner's business-thread list showed "no conversations yet" on a failed
// load (a non-scrollable dead end). It is an error + Reintentar now.
test("Provider messages: a failed load shows a Spanish error with Retry, not the empty state", () => {
  const { fireEvent } = require("@testing-library/react-native");
  const es = require("@/i18n/locales/es.json");
  const refetch = jest.fn();
  mockBiz = { data: undefined, isLoading: false, isError: true, refetch };
  const { getByTestId, queryByText } = render(<ProviderMessagesScreen />);
  expect(getByTestId("provider-messages-error")).toBeTruthy();
  expect(queryByText(es.servicesUi.providerMessages.noConversationsYet)).toBeNull();
  fireEvent.press(getByTestId("provider-messages-error-retry"));
  expect(refetch).toHaveBeenCalled();
});

// Night run 2 R2-G-13: a message from seconds ago (or a server clock slightly ahead) read "0m" / "-1m".
test("Messages hub: a brand-new or slightly future message reads 'Recién'", () => {
  mockDM = {
    data: [
      { id: 3, other_user_id: 9, other_name: "Ana", last_message_body: "hola", last_message_at: new Date(Date.now() + 90000).toISOString(), unread_count: 0 },
    ],
    isLoading: false,
  };
  const { getByText, queryByText } = render(<MessagesScreen />);
  expect(getByText("Recién")).toBeTruthy();
  expect(queryByText(/^-?\d+m$/)).toBeNull();
});

// R2-J-14 (night 7): minutes / hours read "5m" / "3h" (English letters) in Spanish too.
test("Messages hub + provider messages: minutes and hours use the Spanish units", () => {
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  mockDM = {
    data: [
      { id: 3, other_user_id: 9, other_name: "Ana", last_message_body: "hola", last_message_at: ago(5 * 60000 + 5000), unread_count: 0 },
    ],
    isLoading: false,
  };
  const hub = render(<MessagesScreen />);
  expect(hub.getByText("hace 5 min")).toBeTruthy();
  expect(hub.queryByText("5m")).toBeNull();
  hub.unmount();
  mockBiz = {
    data: [
      { id: 7, provider_name: "Veterinaria", owner_user_id: 5, last_message_body: "ok", last_message_at: ago(3 * 3600000 + 60000), unread_count: 0 },
    ],
    isLoading: false,
    refetch: jest.fn(),
  };
  const biz = render(<ProviderMessagesScreen />);
  expect(biz.getByText("hace 3 h")).toBeTruthy();
  expect(biz.queryByText("3h")).toBeNull();
});
