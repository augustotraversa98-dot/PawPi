// The shared Switch moves on tap, even when the screen only learns the saved value later (the ~1 s "buggy" toggle on
// iOS 1.0.7), follows the saved value when it changes, and goes back when the save fails.

import React from "react";
import { Switch as RNSwitch } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";
import { Switch } from "./Switch";

const shown = (utils) => utils.UNSAFE_getByType(RNSwitch).props.value;
const tap = (utils, v) => fireEvent(utils.UNSAFE_getByType(RNSwitch), "valueChange", v);

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

it("shows the tap at once while the save is still in flight", () => {
  const save = deferred();
  const utils = render(<Switch accessibilityLabel="x" value={false} onValueChange={() => save.promise} />);
  tap(utils, true);
  expect(shown(utils)).toBe(true);
});

it("shows the tap at once for a handler that returns nothing and a parent that never updates", () => {
  const onValueChange = jest.fn();
  const utils = render(<Switch accessibilityLabel="x" value={false} onValueChange={onValueChange} />);
  tap(utils, true);
  expect(onValueChange).toHaveBeenCalledWith(true);
  expect(shown(utils)).toBe(true);
});

it("goes back to the saved value when the save rejects", async () => {
  const save = deferred();
  const utils = render(<Switch accessibilityLabel="x" value={false} onValueChange={() => save.promise} />);
  tap(utils, true);
  await act(async () => {
    save.reject(new Error("offline"));
    await save.promise.catch(() => {});
  });
  expect(shown(utils)).toBe(false);
});

it("goes back when the save resolves false", async () => {
  const utils = render(<Switch accessibilityLabel="x" value={true} onValueChange={async () => false} />);
  await act(async () => {
    tap(utils, false);
  });
  expect(shown(utils)).toBe(true);
});

it("a slow failed save does not undo a newer tap", async () => {
  const first = deferred();
  const second = deferred();
  const saves = [first, second];
  const utils = render(<Switch accessibilityLabel="x" value={false} onValueChange={() => saves.shift().promise} />);
  tap(utils, true);
  tap(utils, false);
  await act(async () => {
    first.reject(new Error("late"));
    await first.promise.catch(() => {});
  });
  expect(shown(utils)).toBe(false);
});

it("follows the value prop when it changes", () => {
  const utils = render(<Switch accessibilityLabel="x" value={false} onValueChange={() => {}} />);
  utils.rerender(<Switch accessibilityLabel="x" value={true} onValueChange={() => {}} />);
  expect(shown(utils)).toBe(true);
});

it("after the screen is gone, a late native change is dropped and a late failed save touches nothing", async () => {
  const save = deferred();
  const onValueChange = jest.fn(() => save.promise);
  const utils = render(<Switch accessibilityLabel="x" value={false} onValueChange={onValueChange} />);
  const lateNativeChange = utils.UNSAFE_getByType(RNSwitch).props.onValueChange;
  tap(utils, true);
  const errors = jest.spyOn(console, "error").mockImplementation(() => {});
  utils.unmount();
  lateNativeChange(false); // a UISwitch event arriving after unmount
  expect(onValueChange).toHaveBeenCalledTimes(1);
  await act(async () => {
    save.reject(new Error("late"));
    await save.promise.catch(() => {});
  });
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
});
