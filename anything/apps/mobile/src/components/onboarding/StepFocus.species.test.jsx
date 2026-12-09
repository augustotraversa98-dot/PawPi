// Any-pet (0178): the onboarding focus step only offers Training to species that have training content.
import React from "react";
import { render } from "@testing-library/react-native";
import { StepFocus } from "./QuickSetupFlow";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});

test("a dog is offered the Training focus; a cat is not", () => {
  const dog = render(<StepFocus dogName="Mango" species="dog" onContinue={() => {}} onSkip={() => {}} />);
  expect(dog.getByTestId("focus-training")).toBeTruthy();
  dog.unmount();
  const cat = render(<StepFocus dogName="Mishi" species="cat" onContinue={() => {}} onSkip={() => {}} />);
  expect(cat.queryByTestId("focus-training")).toBeNull();
  expect(cat.getByTestId("focus-health")).toBeTruthy();
});
