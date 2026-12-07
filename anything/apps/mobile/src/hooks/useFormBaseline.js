import { useCallback, useEffect, useRef, useState } from "react";

// "Has the user changed this form since it opened?" for forms whose fields are loaded by effects
// (R2-F-11 / R2-C-16). Pairs with the opt-in discard guard (`isDirty` on KeyboardSafeSheet /
// KeyboardSafeFormModal, or hooks/useDiscardGuard for a plain Modal).
//
// const isDirty = useFormBaseline({ name, dose, times }, { visible, resetKeys: [editingRoutine] });
//
// How the baseline is taken: when `visible` turns true (or a reset key changes) this hook bumps an
// internal counter from an effect. React batches that update with the form's own "load the fields"
// effects of the same commit, so the next render already holds the loaded values and the baseline is
// snapshotted from it. Closing (visible false) drops the baseline: a closed form is never dirty.
//
// Returns a stable function (read at press time, so it never goes stale): true when the current value
// differs (JSON) from the baseline. Only put what the user edits in `value` (not expanded/scroll state).
const serialize = (value) => {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
};

export default function useFormBaseline(value, { visible = true, resetKeys = [] } = {}) {
  const valueRef = useRef(value);
  valueRef.current = value;
  const baselineRef = useRef(undefined);
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    baselineRef.current = undefined;
    if (!visible) return;
    // Nothing to edit (e.g. no sub-form open): that IS the baseline, no extra render needed.
    if (valueRef.current == null) baselineRef.current = serialize(null);
    else setEpoch((e) => e + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, ...resetKeys]);

  useEffect(() => {
    if (epoch > 0 && visible) baselineRef.current = serialize(valueRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);

  const isDirty = useCallback(() => {
    if (baselineRef.current === undefined) return false;
    return serialize(valueRef.current) !== baselineRef.current;
  }, []);
  return isDirty;
}
