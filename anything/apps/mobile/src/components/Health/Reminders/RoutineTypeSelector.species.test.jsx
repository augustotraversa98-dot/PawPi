// Any-pet (0178): routine types follow the pet's species.
import React from "react";
import { render } from "@testing-library/react-native";
import RoutineTypeSelector from "./RoutineTypeSelector";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));

test("a dog is offered Walks; a cat is not", () => {
  const dog = render(<RoutineTypeSelector visible onClose={() => {}} onSelectType={() => {}} species="dog" />);
  expect(dog.getByTestId("routine-type-walk")).toBeTruthy();
  dog.unmount();
  const cat = render(<RoutineTypeSelector visible onClose={() => {}} onSelectType={() => {}} species="cat" />);
  expect(cat.queryByTestId("routine-type-walk")).toBeNull();
  expect(cat.getByTestId("routine-type-feeding")).toBeTruthy();
  expect(cat.getByText("Recurring photos of paws, claws, ears, teeth, eyes, and more")).toBeTruthy();
});

test("no species (a pet from before 0178) reads as a dog", () => {
  const { getByTestId } = render(<RoutineTypeSelector visible onClose={() => {}} onSelectType={() => {}} />);
  expect(getByTestId("routine-type-walk")).toBeTruthy();
});
