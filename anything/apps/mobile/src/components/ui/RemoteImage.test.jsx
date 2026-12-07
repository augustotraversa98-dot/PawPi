import * as React from "react";
import { act, render } from "@testing-library/react-native";

// Capture every mount of expo-image so the test can fire its onError and see the remount.
const mounts = [];
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  const Image = (props) => {
    mounts.push(props);
    return <View testID={props.testID} />;
  };
  return { Image };
});

import RemoteImage from "./RemoteImage";

beforeEach(() => {
  mounts.length = 0;
});

describe("RemoteImage", () => {
  it("renders network photos through expo-image with a disk cache and RN's resizeMode mapped", () => {
    render(<RemoteImage testID="photo" source={{ uri: "https://cdn/a.jpg" }} resizeMode="contain" />);
    const props = mounts.at(-1);
    expect(props.source).toEqual({ uri: "https://cdn/a.jpg" });
    expect(props.contentFit).toBe("contain");
    expect(props.cachePolicy).toBe("memory-disk");
  });

  it("defaults to cover like react-native's Image", () => {
    render(<RemoteImage source={{ uri: "https://cdn/a.jpg" }} />);
    expect(mounts.at(-1).contentFit).toBe("cover");
  });

  // A large photo that failed to load stayed blank until the screen was reopened.
  it("retries a failed load once, then reports the error", () => {
    const onError = jest.fn();
    render(<RemoteImage source={{ uri: "https://cdn/big.jpg" }} onError={onError} />);
    const first = mounts.length;
    act(() => mounts.at(-1).onError({ error: "timeout" }));
    expect(mounts.length).toBeGreaterThan(first);
    expect(onError).not.toHaveBeenCalled();
    act(() => mounts.at(-1).onError({ error: "timeout" }));
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
