// The app's one Switch (toggle) — use it instead of react-native's <Switch> everywhere.
//
// Why: react-native's Switch is fully controlled. When a tap fires onValueChange but the `value` prop does not change in
// that same render (the screen waits for a server answer, a refetch, a GPS fix...), its layout effect snaps the native
// switch BACK, and it flips again only when the answer arrives — the ~1 s "buggy" toggle seen on iOS (TestFlight 1.0.7).
//
// This wrapper shows the tap at once (it keeps the shown value itself) and then:
//   - follows the `value` prop whenever it changes (the saved value always wins);
//   - if onValueChange returns a promise that rejects or resolves to `false`, puts the switch back to the `value` prop
//     (only for the latest tap, so a slow failed save cannot undo a newer tap).
// Callers should still save optimistically and roll back on error in their data layer; this is the visual guarantee.
//
// After unmount it does nothing: a late native change event is dropped (it must not call the screen's handler once the
// screen is gone), and a save that settles later never touches state. The native side of that crash (a UISwitch event
// arriving after its view was recycled → null event emitter → SIGSEGV) is guarded in patches/react-native+0.81.5.patch.

import React, { useEffect, useRef, useState } from "react";
import { Switch as RNSwitch } from "react-native";

export function Switch({ value, onValueChange, ...rest }) {
  const [shown, setShown] = useState(value === true);
  const latestValue = useRef(value === true);
  const tapSeq = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    latestValue.current = value === true;
    setShown(value === true);
  }, [value]);

  const handleChange = (next) => {
    if (!mounted.current) return;
    setShown(next);
    if (!onValueChange) return;
    const seq = ++tapSeq.current;
    const revert = () => {
      if (mounted.current && seq === tapSeq.current) setShown(latestValue.current);
    };
    let result;
    try {
      result = onValueChange(next);
    } catch (e) {
      revert();
      throw e;
    }
    if (result && typeof result.then === "function") {
      result.then(
        (ok) => {
          if (ok === false) revert();
        },
        revert,
      );
    } else if (result === false) {
      revert();
    }
  };

  return <RNSwitch {...rest} value={shown} onValueChange={handleChange} />;
}

export default Switch;
