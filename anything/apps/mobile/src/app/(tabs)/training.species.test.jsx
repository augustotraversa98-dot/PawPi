// Any-pet (0177): the training curriculum is written for dogs. A cat gets a friendly empty state, never dog lessons.
import React from "react";
import { render } from "@testing-library/react-native";

let mockPet;

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/Services/ServicesDiscovery", () => () => null);
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: mockPet }) }));
jest.mock("@/hooks/useSelfTraining", () => ({
  useSelfTrainingProgress: () => ({ completedSet: new Set() }),
  useToggleSession: () => ({ mutate: jest.fn(), isPending: false }),
}));

import TrainingScreen from "./training";
import { TRAINING_PROGRAMS } from "@/data/trainingCurriculum";

test("a cat sees the empty state and no dog programs", () => {
  mockPet = { id: 2, name: "Mishi", species: "cat" };
  const { getByTestId, getByText, queryByTestId } = render(<TrainingScreen />);
  expect(getByTestId("training-species-empty")).toBeTruthy();
  expect(getByText("Training is for dogs for now")).toBeTruthy();
  expect(getByText(/preparing content for Mishi/)).toBeTruthy();
  expect(queryByTestId(`program-${TRAINING_PROGRAMS[0].key}`)).toBeNull();
});

test("a dog still gets the curriculum", () => {
  mockPet = { id: 1, name: "Rex", species: "dog" };
  const { queryByTestId, getByTestId } = render(<TrainingScreen />);
  expect(queryByTestId("training-species-empty")).toBeNull();
  expect(getByTestId(`program-${TRAINING_PROGRAMS[0].key}`)).toBeTruthy();
});
