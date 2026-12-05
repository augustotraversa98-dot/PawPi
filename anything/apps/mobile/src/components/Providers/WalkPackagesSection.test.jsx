import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));

import WalkPackagesSection from "./WalkPackagesSection";

const PACKS = [
  { id: 1, walks_count: 1, price_cents: 10000, currency: "ARS" },
  { id: 2, walks_count: 10, price_cents: 90000, currency: "ARS" },
];

describe("WalkPackagesSection", () => {
  it("renders nothing when there are no packages", () => {
    const { toJSON } = render(<WalkPackagesSection packages={[]} onBuy={jest.fn()} />);
    expect(toJSON()).toBeNull();
  });

  it("shows a Buy button per package and calls onBuy with the package", () => {
    const onBuy = jest.fn();
    const { getByTestId } = render(
      <WalkPackagesSection packages={PACKS} remaining={0} onBuy={onBuy} />,
    );
    fireEvent.press(getByTestId("walk-package-buy-2"));
    expect(onBuy).toHaveBeenCalledWith(PACKS[1]);
  });

  it("shows the remaining-balance line only when the owner has walks", () => {
    const { queryByTestId, rerender } = render(
      <WalkPackagesSection packages={PACKS} remaining={0} onBuy={jest.fn()} />,
    );
    expect(queryByTestId("walk-credits-balance")).toBeNull();

    rerender(
      <WalkPackagesSection packages={PACKS} remaining={3} businessName="Paw Walks" onBuy={jest.fn()} />,
    );
    expect(queryByTestId("walk-credits-balance")).toBeTruthy();
  });

  it("disables the Buy buttons while a purchase is in flight", () => {
    const onBuy = jest.fn();
    const { getByTestId } = render(
      <WalkPackagesSection packages={PACKS} remaining={0} onBuy={onBuy} buying />,
    );
    fireEvent.press(getByTestId("walk-package-buy-1"));
    expect(onBuy).not.toHaveBeenCalled(); // disabled
  });

  it("shows Show-QR + Schedule-with-pack only when the owner has a balance", () => {
    const onSchedule = jest.fn();
    const zero = render(
      <WalkPackagesSection packages={PACKS} remaining={0} onBuy={jest.fn()} onShowQR={jest.fn()} onSchedule={onSchedule} />,
    );
    expect(zero.queryByTestId("walk-schedule-with-pack")).toBeNull();
    expect(zero.queryByTestId("walk-show-pickup-qr")).toBeNull();
    zero.unmount();

    const withBal = render(
      <WalkPackagesSection packages={PACKS} remaining={3} onBuy={jest.fn()} onShowQR={jest.fn()} onSchedule={onSchedule} />,
    );
    fireEvent.press(withBal.getByTestId("walk-schedule-with-pack"));
    expect(onSchedule).toHaveBeenCalled();
    expect(withBal.getByTestId("walk-show-pickup-qr")).toBeTruthy();
  });
});

// R2-D-24 (night 7): the "Show QR" pill was ~30dp tall; with its hitSlop the target reaches 44dp.
it("Show QR pill has a 44dp touch target", () => {
  const { StyleSheet } = require("react-native");
  const s = render(<WalkPackagesSection packages={PACKS} remaining={3} onBuy={jest.fn()} onShowQR={jest.fn()} />);
  const pill = s.getByTestId("walk-show-pickup-qr");
  const minHeight = StyleSheet.flatten(pill.props.style)?.minHeight ?? 0;
  const slop = pill.props.hitSlop || {};
  expect(minHeight + (slop.top || 0) + (slop.bottom || 0)).toBeGreaterThanOrEqual(44);
});
