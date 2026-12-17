import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";

// A list's search, filters and page live in the address (?q=&missing=1&page=4), so going into a record and pressing
// Back, or reloading, opens the list as it was left. Each change replaces the address instead of adding to the
// browser's history: Back leaves the list, it does not undo one filter after another.
//
// `defaults` names every value the list keeps, as strings; a value equal to its default is left out of the address.
// `page` is kept counting from 1 in the address and handed out counting from 0.
export function useListParams(defaults) {
  const [params, setParams] = useSearchParams();
  const values = useMemo(() => {
    const out = {};
    for (const [key, fallback] of Object.entries(defaults)) out[key] = params.get(key) ?? fallback;
    const page = Number.parseInt(params.get("page"), 10);
    out.page = Number.isInteger(page) && page > 1 ? page - 1 : 0;
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
  const set = useCallback(
    (patch) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(patch)) {
            const text = key === "page" ? String(value + 1) : String(value ?? "");
            const fallback = key === "page" ? "1" : (defaults[key] ?? "");
            if (text === fallback || text === "") next.delete(key);
            else next.set(key, text);
          }
          return next;
        },
        { replace: true },
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setParams],
  );
  return [values, set];
}

/**
 * The search box of such a list: what is typed shows at once, and reaches the address (and the server) once typing
 * stops, going back to the first page. A search that arrives from elsewhere (the panel search) replaces what is typed.
 */
export function useListSearch(q, set, delay = 300) {
  const [typed, setTyped] = useState(q);
  useEffect(() => setTyped((now) => (now.trim() === q ? now : q)), [q]);
  useEffect(() => {
    const next = typed.trim();
    if (next === q) return undefined;
    const timer = setTimeout(() => set({ q: next, page: 0 }), delay);
    return () => clearTimeout(timer);
  }, [typed, q, set, delay]);
  return [typed, setTyped];
}
