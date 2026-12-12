import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useFocusedQuery } from "@/hooks/useFocusedPolling";

// The notification types this build renders (the server's NOTIFICATION_TYPES_VERSION, web
// utils/notificationLegacyTypes.js). Without it the server shows newer types as the closest older type, which is what
// keeps an old TestFlight / store build from printing raw JSON. Bump together with the server when a type is added.
export const NOTIFICATION_TYPES_VERSION = 2;

// Real social notifications (paw/bark/follow) for the current user (ticket 2.26).
// The bell merges these with the locally-generated reminder notifications.
export function useNotifications() {
  return useQuery({
    queryKey: ["notifications"],
    queryFn: async () => {
      const res = await fetch(`/api/notifications?types=${NOTIFICATION_TYPES_VERSION}`);
      if (!res.ok) throw new Error("Failed to load notifications");
      const data = await res.json();
      return data.notifications ?? [];
    },
    staleTime: 1000 * 30,
  });
}

// How many of the caller's DB notifications are unread (drives the Feed header bell badge). The server returns
// `unread_count` only while its NOTIF_V2_ENABLED flag is on; otherwise this is 0 and the badge is unchanged.
// Shares the ["notifications"] prefix, so marking read invalidates it too. Never throws (a failed poll = 0).
export function useUnreadNotificationCount() {
  // Polls once a minute, only while the screen showing the bell is focused (a hidden tab does not poll).
  return useFocusedQuery(
    {
      queryKey: ["notifications", "unread-count"],
      queryFn: async () => {
        try {
          const res = await fetch("/api/notifications?limit=1");
          if (!res.ok) return 0;
          const data = await res.json();
          return Number.isInteger(data?.unread_count) && data.unread_count > 0 ? data.unread_count : 0;
        } catch {
          return 0;
        }
      },
      staleTime: 1000 * 30,
      retry: false,
    },
    1000 * 60,
  );
}

// Apply a change to every cached copy of the bell list (["notifications"]) and the unread badge
// (["notifications","unread-count"]) at once, so the screen answers the tap before the server does.
// Returns a rollback that puts back exactly what was there.
async function optimisticNotificationsUpdate(queryClient, { mapList, unreadDelta }) {
  await queryClient.cancelQueries({ queryKey: ["notifications"] });
  const prevList = queryClient.getQueryData(["notifications"]);
  const prevUnread = queryClient.getQueryData(["notifications", "unread-count"]);
  if (Array.isArray(prevList)) {
    queryClient.setQueryData(["notifications"], mapList(prevList));
    if (typeof prevUnread === "number") {
      queryClient.setQueryData(["notifications", "unread-count"], Math.max(0, prevUnread + unreadDelta(prevList, prevUnread)));
    }
  }
  return () => {
    if (prevList !== undefined) queryClient.setQueryData(["notifications"], prevList);
    if (prevUnread !== undefined) queryClient.setQueryData(["notifications", "unread-count"], prevUnread);
  };
}

const unreadAmong = (list, ids) => list.filter((n) => ids.includes(n.id) && !n.read_at).length;

// Mark notifications read: { ids: [..] } or { all: true }.
// Optimistic: the rows turn read and the badge drops the moment it is tapped ("Mark all as read" used to wait for
// the round trip + a refetch, which looked like a bug). A failed request puts everything back.
export function useMarkNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => {
      const res = await fetch("/api/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("Failed to mark read");
      return res.json();
    },
    onMutate: async (payload) => {
      const ids = Array.isArray(payload?.ids) ? payload.ids : [];
      const all = payload?.all === true;
      const now = new Date().toISOString();
      const rollback = await optimisticNotificationsUpdate(queryClient, {
        mapList: (list) => list.map((n) => ((all || ids.includes(n.id)) && !n.read_at ? { ...n, read_at: now } : n)),
        unreadDelta: (list, prev) => (all ? -prev : -unreadAmong(list, ids)),
      });
      return { rollback };
    },
    onError: (_err, _payload, context) => context?.rollback?.(),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

// Delete some of the caller's own notifications (the bell's swipe-left): { ids: [..] }.
// Optimistic: the row leaves the list at once; a failed request brings it back and rethrows so the screen can say so.
export function useDeleteNotifications() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ ids }) => {
      const res = await fetch("/api/notifications/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      if (!res.ok) throw new Error("Failed to delete notifications");
      return res.json();
    },
    onMutate: async ({ ids }) => {
      const rollback = await optimisticNotificationsUpdate(queryClient, {
        mapList: (list) => list.filter((n) => !ids.includes(n.id)),
        unreadDelta: (list) => -unreadAmong(list, ids),
      });
      return { rollback };
    },
    onError: (_err, _payload, context) => context?.rollback?.(),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}
