import { useCallback, useEffect, useRef } from "react";

// One cancellable "close after the confirmation" timer for a tracker sheet (R2-C-12).
//
// The trackers show "Saved!" and close 1.5 s later. A bare setTimeout(onClose) outlived the sheet:
// close it by hand and reopen within 1.5 s, and the old timer closed the NEW sheet (and reset what
// was being typed). schedule() replaces any pending timer; clear() cancels it. It is also cancelled
// when the sheet hides (visible → false) and on unmount.
export default function useCloseTimer(visible = true) {
  const timerRef = useRef(null);
  const clear = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  const schedule = useCallback(
    (fn, ms = 1500) => {
      clear();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        fn();
      }, ms);
    },
    [clear],
  );
  useEffect(() => {
    if (!visible) clear();
  }, [visible, clear]);
  useEffect(() => clear, [clear]);
  return { schedule, clear };
}
