// Group 3+ "paw" (like) notifications on the SAME post into one row ("Mango, Luna and 2 more
// pawed your post") instead of a long list of near-identical rows. 1-2 likes on a post stay as
// their own rows (there is nothing to shorten yet).
//
// Pure: takes the raw rows the bell's API gives (useNotifications), returns the same shape with
// grouped paw rows replaced by one row carrying `_pawGroupActors` / `_pawGroupIds`. The kept row is
// the newest in the group (its created_at decides where the merged row sorts); it is unread if ANY
// row in the group is unread, so "mark all read" still clears it fully.
export function groupLikeNotifications(dbNotifications) {
  const rows = Array.isArray(dbNotifications) ? dbNotifications : [];

  const bySubject = new Map(); // subject_ref -> rows
  for (const n of rows) {
    if (n?.type !== "paw" || n.subject_ref == null) continue;
    const key = String(n.subject_ref);
    if (!bySubject.has(key)) bySubject.set(key, []);
    bySubject.get(key).push(n);
  }

  const replace = new Map(); // row to keep -> every row in its group, newest first
  const drop = new Set(); // rows a group swallows (everything but the one it keeps)
  for (const group of bySubject.values()) {
    if (group.length < 3) continue;
    const sorted = [...group].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    replace.set(sorted[0], sorted);
    for (const n of sorted.slice(1)) drop.add(n);
  }

  const out = [];
  for (const n of rows) {
    if (drop.has(n)) continue;
    const group = replace.get(n);
    if (!group) {
      out.push(n);
      continue;
    }
    out.push({
      ...n,
      _pawGroupActors: group.map((g) => g.actor_username),
      _pawGroupIds: group.map((g) => g.id),
      read_at: group.some((g) => !g.read_at) ? null : n.read_at,
    });
  }
  return out;
}
