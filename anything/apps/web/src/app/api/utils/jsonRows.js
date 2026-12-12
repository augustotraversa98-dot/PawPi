// Reading several lists in ONE statement (one json column each) instead of one statement per list.
//
// Why: on the request's connection porsager sends a parameterised statement it has not prepared yet as Parse+Describe,
// WAITS for the answer, then Bind+Execute, and such statements never overlap even inside a Promise.all
// (docs/perf-audit-2026-10-23.md §6.1). A screen that reads nine lists pays ~18 round trips to sa-east-1 the first time
// each connection sees them; one statement pays at most two.
//
// Inside json a timestamp/date comes back as a string, where porsager returns a Date. `reviveDates` turns the named
// fields back into Dates, so a row reads exactly as it did as a plain row (Response.json writes Dates as ISO strings).
// Numerics: cast them to text in the SQL (porsager returns numeric as a string). int8 is a JS number either way.

/** Pure: a copy of `row` with each field in `keys` that holds a date string turned into a Date. */
export function reviveDates(row, keys) {
  if (!row || typeof row !== "object") return row;
  const out = { ...row };
  for (const k of keys) {
    if (typeof out[k] === "string") {
      const d = new Date(out[k]);
      if (!Number.isNaN(d.getTime())) out[k] = d;
    }
  }
  return out;
}

/** Pure: a json array column as rows (null / not an array → []), each with `dateKeys` revived. */
export function jsonRows(value, dateKeys = []) {
  return (Array.isArray(value) ? value : []).map((r) => reviveDates(r, dateKeys));
}
