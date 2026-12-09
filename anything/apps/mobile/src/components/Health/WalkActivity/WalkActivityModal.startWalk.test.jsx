// Track → Paseo → "Iniciar paseo" used to show "Walk started!" and close: nothing was timed or saved. It now opens the
// walk timer (StartWalkModal) and, when the walk is finished, the post-walk sheet that saves it.

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/hooks/useHealthTracking", () => ({ useLogWalk: () => ({ mutateAsync: jest.fn() }) }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 7, name: "Mango" } }) }));
jest.mock("./WalkTrackingSettings", () => () => null);
jest.mock("./StartWalkModal", () => {
  const { Text } = require("react-native");
  return ({ visible, petName, onWalkComplete }) =>
    visible ? (
      <Text testID="walk-timer" onPress={() => onWalkComplete({ durationMinutes: 25, pace: "normal" })}>
        {`timer for ${petName}`}
      </Text>
    ) : null;
});
jest.mock("./PostWalkFeedbackModal", () => {
  const { Text } = require("react-native");
  return ({ visible, walkData, onComplete }) =>
    visible ? (
      <Text testID="post-walk" onPress={onComplete}>{`save ${walkData.durationMinutes} min`}</Text>
    ) : null;
});

import WalkActivityModal from "./WalkActivityModal";

test("Iniciar paseo times a real walk and saves it through the post-walk sheet", () => {
  const onClose = jest.fn();
  const { getByText, getByTestId, queryByTestId, queryByText } = render(
    <WalkActivityModal visible onClose={onClose} />,
  );

  fireEvent.press(getByText("Iniciar paseo"));
  expect(getByTestId("walk-timer").props.children).toBe("timer for Mango");
  expect(queryByText("¡Paseo iniciado! ¡Que lo disfruten!")).toBeNull();
  expect(onClose).not.toHaveBeenCalled();

  fireEvent.press(getByTestId("walk-timer"));
  expect(queryByTestId("walk-timer")).toBeNull();
  expect(getByTestId("post-walk").props.children).toBe("save 25 min");

  fireEvent.press(getByTestId("post-walk"));
  expect(onClose).toHaveBeenCalledTimes(1);
});
