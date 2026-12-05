// useFormBaseline (night run 3, R2-F-11): "changed since the form opened", for forms whose fields are
// loaded by effects. The baseline is the value AFTER the open/reset effects ran, never the pre-load state.
import React, { useEffect, useState } from "react";
import { render, act } from "@testing-library/react-native";
import useFormBaseline from "./useFormBaseline";

let api;
function Form({ visible, routine }) {
  const [name, setName] = useState("");
  useEffect(() => {
    setName(routine?.name || "");
  }, [routine, visible]);
  const isDirty = useFormBaseline({ name }, { visible, resetKeys: [routine] });
  api = { isDirty, setName };
  return null;
}

test("a form loaded by an effect is not dirty until the user changes it", () => {
  render(<Form visible routine={{ name: "Apoquel" }} />);
  expect(api.isDirty()).toBe(false);
  act(() => api.setName("Apoquel 16 mg"));
  expect(api.isDirty()).toBe(true);
  act(() => api.setName("Apoquel"));
  expect(api.isDirty()).toBe(false);
});

test("a new routine (reset key) takes a new baseline; a hidden form is never dirty", () => {
  const view = render(<Form visible routine={{ name: "A" }} />);
  act(() => api.setName("typed"));
  expect(api.isDirty()).toBe(true);
  view.rerender(<Form visible routine={{ name: "B" }} />);
  expect(api.isDirty()).toBe(false);
  view.rerender(<Form visible={false} routine={{ name: "B" }} />);
  act(() => api.setName("typed again"));
  expect(api.isDirty()).toBe(false);
  view.rerender(<Form visible routine={{ name: "B" }} />);
  expect(api.isDirty()).toBe(false);
});
