import { useCallback, useEffect, useRef, useState } from "react";
import { PX_PER_MIN, SNAP_MIN, snapMinutes } from "../lib/calendar";

// Drag to move / resize a block on the business calendar, with a mouse, a pen or a finger.
//
//   • Mouse: press and move more than 4 px → the block follows the pointer.
//   • Touch / pen (iPad): press and HOLD ~0.35 s, then move (like Apple Calendar). Moving before the hold
//     completes is a scroll, so the page still scrolls normally over a busy day.
//   • Move snaps to 15 min and can cross into another day column; resize (the bottom edge) changes the end.
//   • Releasing calls onDrop({ item, fromDay, toDay, fromStart, fromEnd, toStart, toEnd }) when something
//     changed. A press that never became a drag is left alone, so the block's click still opens it.
//
// `getColumns()` returns the day-column elements in order (the pointer's x picks the day). `bounds` =
// { min, max } in minutes: the visible grid band a block is kept inside.
const HOLD_MS = 350;
const MOUSE_SLOP = 4;
const TOUCH_SLOP = 8;

export function useCalendarDrag({ getColumns, bounds, onDrop }) {
  const [drag, setDrag] = useState(null);
  const ref = useRef(null); // the live gesture (not state: pointer handlers read it synchronously)
  const suppressClick = useRef(false);
  const latest = useRef({ getColumns, bounds, onDrop });
  latest.current = { getColumns, bounds, onDrop };

  const compute = (g, x, y) => {
    const { min, max } = latest.current.bounds;
    const delta = snapMinutes((y - g.y0) / PX_PER_MIN, SNAP_MIN);
    const length = g.endMin - g.startMin;
    if (g.mode === "resize") {
      const toEnd = Math.min(Math.max(g.endMin + delta, g.startMin + SNAP_MIN), max);
      return { toDay: g.dayIndex, toStart: g.startMin, toEnd };
    }
    let toDay = g.dayIndex;
    const cols = latest.current.getColumns() ?? [];
    cols.forEach((el, i) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (x >= r.left && x < r.right) toDay = i;
    });
    const toStart = Math.min(Math.max(g.startMin + delta, min), Math.max(min, max - length));
    return { toDay, toStart, toEnd: toStart + length };
  };

  const show = (g, x, y) => {
    const c = compute(g, x, y);
    g.last = c;
    setDrag({ key: g.key, item: g.item, mode: g.mode, ...c });
  };

  const end = useCallback(() => {
    const g = ref.current;
    if (!g) return;
    clearTimeout(g.timer);
    window.removeEventListener("pointermove", g.onMove);
    window.removeEventListener("pointerup", g.onUp);
    window.removeEventListener("pointercancel", g.onCancel);
    document.removeEventListener("touchmove", g.onTouchMove);
    ref.current = null;
  }, []);

  useEffect(() => end, [end]);

  const start = (event, { item, key, dayIndex, startMin, endMin, mode = "move" }) => {
    if (event.button != null && event.button !== 0) return;
    if (ref.current) end();
    if (mode === "resize") event.stopPropagation();
    const g = {
      item,
      key,
      mode,
      dayIndex,
      startMin,
      endMin,
      x0: event.clientX,
      y0: event.clientY,
      pointerId: event.pointerId,
      touchLike: event.pointerType && event.pointerType !== "mouse",
      active: false,
      timer: null,
      last: null,
    };
    const activate = () => {
      g.active = true;
      show(g, g.x0, g.y0);
      try {
        navigator.vibrate?.(10);
      } catch {
        // no haptics: fine
      }
    };
    g.onMove = (ev) => {
      if (ev.pointerId !== g.pointerId) return;
      const dist = Math.hypot(ev.clientX - g.x0, ev.clientY - g.y0);
      if (!g.active) {
        if (g.touchLike) {
          if (dist > TOUCH_SLOP) end(); // it's a scroll, not a drag
          return;
        }
        if (dist <= MOUSE_SLOP) return;
        activate();
      }
      ev.preventDefault?.();
      show(g, ev.clientX, ev.clientY);
    };
    g.onUp = (ev) => {
      if (ev.pointerId !== g.pointerId) return;
      const wasActive = g.active;
      const c = wasActive ? compute(g, ev.clientX, ev.clientY) : null;
      end();
      if (!wasActive) return;
      suppressClick.current = true;
      setTimeout(() => {
        suppressClick.current = false;
      }, 0);
      setDrag(null);
      if (c && (c.toDay !== g.dayIndex || c.toStart !== g.startMin || c.toEnd !== g.endMin)) {
        latest.current.onDrop({
          item: g.item,
          fromDay: g.dayIndex,
          fromStart: g.startMin,
          fromEnd: g.endMin,
          ...c,
        });
      }
    };
    g.onCancel = (ev) => {
      if (ev.pointerId !== g.pointerId) return;
      end();
      setDrag(null);
    };
    // Once a touch drag is live, stop the page from scrolling under the finger (needs a non-passive listener).
    g.onTouchMove = (ev) => {
      if (g.active && ev.cancelable) ev.preventDefault();
    };
    ref.current = g;
    window.addEventListener("pointermove", g.onMove);
    window.addEventListener("pointerup", g.onUp);
    window.addEventListener("pointercancel", g.onCancel);
    document.addEventListener("touchmove", g.onTouchMove, { passive: false });
    if (g.touchLike) g.timer = setTimeout(activate, HOLD_MS);
  };

  // True right after a drag ended: the click the browser fires next must not open the block or add an entry.
  const consumeClick = () => suppressClick.current;

  return { drag, start, consumeClick };
}
