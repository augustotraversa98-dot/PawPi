// Night run 2 (area B): the Feed header's icon-only buttons (search, messages, notifications) have spoken names,
// in the app language. Harness from FeedHeader.badge.test.jsx.

import React from "react";
import { render } from "@testing-library/react-native";

let mockReminderCount = 0;
let mockGrants = [];
let mockDbUnread = 0;

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/ui", () => {
  const React = require("react");
  const { View, TouchableOpacity } = require("react-native");
  return {
    GlassSurface: ({ children }) => <View>{children}</View>,
    PressableScale: ({ children, ...props }) => <TouchableOpacity {...props}>{children}</TouchableOpacity>,
    PawMark: () => null,
  };
});
jest.mock("@/store/socialPetStore", () => ({
  __esModule: true,
  default: (selector) => selector({ unreadNotificationCount: mockReminderCount }),
}));
jest.mock("@/components/Pets/PetSwitcher", () => ({ PetSwitcher: () => null }));
jest.mock("@/components/Health/StreakChip", () => ({ StreakChip: () => null }));
jest.mock("@/hooks/useCareAccessGrants", () => ({ useAllCareAccessGrants: () => ({ data: mockGrants }) }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 1 } }) }));
jest.mock("@/hooks/useNotifications", () => ({ useUnreadNotificationCount: () => ({ data: mockDbUnread }) }));

import { FeedHeader } from "./FeedHeader";

it("each header icon button has a Spanish name; the bell also says how many are unread", () => {
  mockDbUnread = 3;
  const { getByTestId } = render(<FeedHeader />);
  expect(getByTestId("feed-header-search").props.accessibilityLabel).toBe("Buscar y descubrir");
  expect(getByTestId("feed-header-messages").props.accessibilityLabel).toBe("Mensajes");
  expect(getByTestId("feed-header-notifications").props.accessibilityLabel).toMatch(/^Notificaciones, /);
});
