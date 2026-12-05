// useGuardedRouter — `useRouter()` whose push/navigate ignore a repeat of the SAME destination within a short window.
//
// expo-router 4+ `router.push` always pushes (it no longer dedupes like `navigate` did in v3), and none of the shared
// pressables debounce. A quick double tap on a feed card, a list row or a menu row therefore stacked the same screen
// twice, so Back had to be pressed twice to get out (night3 R3-3). This hook drops a second push/navigate to the same
// href that arrives within NAV_GUARD_MS of the first. Anything else is untouched:
//   - a DIFFERENT destination goes through at once (tapping row A then row B is a real choice);
//   - the same destination after the window goes through (coming back and opening it again);
//   - replace / back / dismiss / setParams are passed through as-is.
// The guard lives per hook instance (a ref), so each screen keeps its own state and tests never share it.
import { useMemo, useRef } from "react";
import { useRouter } from "expo-router";

export const NAV_GUARD_MS = 800;

// A stable key for a string or `{ pathname, params }` href.
export function hrefKey(href) {
  if (href == null || typeof href === "string") return String(href);
  try {
    const params = href.params ?? {};
    const sorted = Object.keys(params)
      .sort()
      .map((k) => [k, params[k]]);
    return `${href.pathname ?? ""}?${JSON.stringify(sorted)}`;
  } catch {
    return String(href.pathname ?? href);
  }
}

export function useGuardedRouter() {
  const router = useRouter();
  const last = useRef({ key: null, at: 0 });

  return useMemo(() => {
    if (!router) return router;
    const guard = (fn) =>
      typeof fn === "function"
        ? (href, ...rest) => {
            const key = hrefKey(href);
            const now = Date.now();
            if (last.current.key === key && now - last.current.at < NAV_GUARD_MS) return undefined;
            last.current = { key, at: now };
            return fn(href, ...rest);
          }
        : fn;
    return { ...router, push: guard(router.push), navigate: guard(router.navigate) };
  }, [router]);
}

export default useGuardedRouter;
