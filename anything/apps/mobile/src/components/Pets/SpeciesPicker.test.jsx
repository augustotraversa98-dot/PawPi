import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import SpeciesPicker from "./SpeciesPicker";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));

test("dog and cat first; the rest one tap away; picking reports the key", () => {
  const onChange = jest.fn();
  const { getByTestId, queryByTestId, getByText } = render(<SpeciesPicker value="dog" onChange={onChange} />);
  expect(getByTestId("species-option-dog").props.accessibilityState).toEqual({ selected: true });
  expect(getByText("Cat")).toBeTruthy();
  expect(queryByTestId("species-option-bird")).toBeNull();
  fireEvent.press(getByTestId("species-more-toggle"));
  fireEvent.press(getByTestId("species-option-reptile"));
  expect(onChange).toHaveBeenCalledWith("reptile");
  fireEvent.press(getByTestId("species-option-cat"));
  expect(onChange).toHaveBeenLastCalledWith("cat");
});

test("a pet that is not a dog or cat opens with the full list showing its choice", () => {
  const { getByTestId } = render(<SpeciesPicker value="horse" onChange={() => {}} />);
  expect(getByTestId("species-option-horse").props.accessibilityState).toEqual({ selected: true });
});
