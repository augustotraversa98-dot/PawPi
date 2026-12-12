import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { repairEpochIso } from "@/utils/epochMs";

// Reminder rows in the bell are kept on the phone (TestFlight 1.0.7, item 2.4: a med stays in the bell with its new
// status after it is given, skipped or snoozed). Only those rows are stored, the newest ones, for a few days.
const KEPT_REMINDER_ROWS = 40;
const KEPT_REMINDER_ROW_MS = 7 * 24 * 60 * 60 * 1000;
// Bell rows swiped away that only this phone can hide (vet notes, access requests): ids kept on disk, newest first.
const MAX_DISMISSED_BELL_IDS = 200;

/** Pure: the reminder rows worth keeping on disk (newest first, recent, capped). */
export function keptReminderRows(notifications, now = Date.now()) {
  return (notifications || [])
    // Rows captured on iOS before the seconds fix carry a 1970 time: put it back so they sort and age out correctly.
    .map((n) => (n && n.timestamp ? { ...n, timestamp: repairEpochIso(n.timestamp) } : n))
    .filter((n) => n && n.reminderId && now - new Date(n.timestamp).getTime() < KEPT_REMINDER_ROW_MS)
    .slice(0, KEPT_REMINDER_ROWS);
}

// ─────────────────────────────────────────────
// CENTRAL SOCIAL PET STATE STORE
// ─────────────────────────────────────────────

const useSocialPetStore = create(
  persist(
  (set, get) => ({
  // ── Current User ──
  currentUser: {
    id: "user1",
    name: "You",
    avatar: null,
  },

  // ── Has Posted Today ──
  hasPostedToday: false,
  setHasPostedToday: (status) => set({ hasPostedToday: status }),
  todayPostId: null,

  // ── Posts ──
  posts: [],
  setPosts: (posts) => set({ posts }),

  addPost: (post) => {
    const newPost = {
      ...post,
      id: post.id || Date.now().toString(),
      timestamp: post.timestamp || "Just now",
      paws: post.paws || 0,
      barks: post.barks || 0,
      comments: post.comments || [],
      isDailyUpdate: post.isDailyUpdate || false,
    };
    set((state) => ({
      posts: [newPost, ...state.posts],
      hasPostedToday: newPost.isDailyUpdate ? true : state.hasPostedToday,
      todayPostId: newPost.isDailyUpdate ? newPost.id : state.todayPostId,
    }));
    return newPost;
  },

  updatePost: (postId, updates) => {
    set((state) => ({
      posts: state.posts.map((p) =>
        p.id === postId ? { ...p, ...updates } : p,
      ),
    }));
  },

  // ── Comments (Barks) ──
  addComment: (postId, comment) => {
    const newComment = {
      ...comment,
      id: comment.id || Date.now().toString(),
      time: comment.time || "Just now",
    };
    set((state) => ({
      posts: state.posts.map((p) =>
        p.id === postId
          ? {
              ...p,
              comments: [...(p.comments || []), newComment],
              barks: (p.barks || 0) + 1,
            }
          : p,
      ),
    }));
  },

  getPostComments: (postId) => {
    const post = get().posts.find((p) => p.id === postId);
    return post?.comments || [];
  },

  // ── Likes (Paws) ──
  likedPosts: {},
  toggleLike: (postId) => {
    const { likedPosts, posts } = get();
    const isLiked = !!likedPosts[postId];
    set({
      likedPosts: { ...likedPosts, [postId]: !isLiked },
      posts: posts.map((p) =>
        p.id === postId ? { ...p, paws: isLiked ? p.paws - 1 : p.paws + 1 } : p,
      ),
    });
  },

  // ── Notifications ──
  notifications: [],
  unreadNotificationCount: 0,

  addNotification: (notification) => {
    const newNotif = {
      ...notification,
      id: notification.id || Date.now().toString(),
      timestamp: notification.timestamp || new Date().toISOString(),
      read: notification.read || false,
    };
    set((state) => ({
      notifications: [newNotif, ...state.notifications],
      unreadNotificationCount: state.unreadNotificationCount + 1,
    }));
  },

  markNotificationRead: (notificationId) => {
    set((state) => {
      // Only an UNREAD row lowers the badge: marking an already-read row (e.g. completing the
      // reminder after opening its bell row) used to decrement again and hide other unread rows.
      const target = state.notifications.find((n) => n.id === notificationId);
      const wasUnread = !!target && !target.read;
      return {
        notifications: state.notifications.map((n) =>
          n.id === notificationId ? { ...n, read: true } : n,
        ),
        unreadNotificationCount: wasUnread
          ? Math.max(0, state.unreadNotificationCount - 1)
          : state.unreadNotificationCount,
      };
    });
  },

  // Change one row in place (a reminder row's status once the dose is given, skipped or snoozed). Never touches read.
  updateNotification: (notificationId, patch) => {
    set((state) => ({
      notifications: state.notifications.map((n) =>
        n.id === notificationId ? { ...n, ...patch, id: n.id, read: n.read } : n,
      ),
    }));
  },

  // Swipe-left in the bell: a local reminder row leaves the list for good (the store is persisted).
  removeNotification: (notificationId) => {
    set((state) => {
      const target = state.notifications.find((n) => n.id === notificationId);
      if (!target) return {};
      return {
        notifications: state.notifications.filter((n) => n.id !== notificationId),
        unreadNotificationCount: target.read
          ? state.unreadNotificationCount
          : Math.max(0, state.unreadNotificationCount - 1),
      };
    });
  },

  // Bell rows the app builds from other data (a vet note, a pending access request) cannot be deleted on the
  // server: swiping one away hides it on this phone. Persisted, newest kept, bounded.
  dismissedBellIds: [],
  dismissBellRow: (rowId) => {
    set((state) => {
      const ids = state.dismissedBellIds || [];
      if (ids.includes(rowId)) return {};
      return { dismissedBellIds: [rowId, ...ids].slice(0, MAX_DISMISSED_BELL_IDS) };
    });
  },

  markAllNotificationsRead: () => {
    set((state) => ({
      notifications: state.notifications.map((n) => ({ ...n, read: true })),
      unreadNotificationCount: 0,
    }));
  },

  // ── Conversations ──
  conversations: [],

  addConversation: (conversation) => {
    set((state) => ({
      conversations: [conversation, ...state.conversations],
    }));
  },

  updateConversation: (conversationId, updates) => {
    set((state) => ({
      conversations: state.conversations.map((c) =>
        c.id === conversationId ? { ...c, ...updates } : c,
      ),
    }));
  },

  // ── Messages ──
  messages: {},

  addMessage: (conversationId, message) => {
    const newMessage = {
      ...message,
      id: message.id || Date.now().toString(),
      timestamp: message.timestamp || new Date().toISOString(),
      read: message.read || false,
    };
    set((state) => {
      const conversationMessages = state.messages[conversationId] || [];
      return {
        messages: {
          ...state.messages,
          [conversationId]: [...conversationMessages, newMessage],
        },
      };
    });
    // Update conversation last message
    get().updateConversation(conversationId, {
      lastMessage: newMessage.text || "Sent a photo",
      lastMessageTime: newMessage.timestamp,
      unread: newMessage.senderId !== get().currentUser.id,
    });
  },

  getConversationMessages: (conversationId) => {
    return get().messages[conversationId] || [];
  },

  markConversationRead: (conversationId) => {
    set((state) => ({
      messages: {
        ...state.messages,
        [conversationId]: (state.messages[conversationId] || []).map((m) => ({
          ...m,
          read: true,
        })),
      },
    }));
    get().updateConversation(conversationId, { unread: false });
  },

  // ── Popular Profiles (for discovery) ──
  popularProfiles: [],
  setPopularProfiles: (profiles) => set({ popularProfiles: profiles }),

  // ── Popular Pet Moments (for discovery) ──
  popularPetMoments: [],
  setPopularPetMoments: (moments) => set({ popularPetMoments: moments }),
  }),
  {
    name: "pawpi:reminderBellRows",
    storage: createJSONStorage(() => AsyncStorage),
    partialize: (state) => ({
      notifications: keptReminderRows(state.notifications),
      dismissedBellIds: (state.dismissedBellIds || []).slice(0, MAX_DISMISSED_BELL_IDS),
    }),
    // Rows captured before the stored ones were read win (same id); the badge counts the unread rows.
    merge: (persisted, current) => {
      const seen = new Set((current.notifications || []).map((n) => n.id));
      const stored = keptReminderRows(persisted?.notifications).filter((n) => !seen.has(n.id));
      const notifications = [...(current.notifications || []), ...stored].sort(
        (a, b) => new Date(b.timestamp) - new Date(a.timestamp),
      );
      const addedUnread = stored.filter((n) => !n.read).length;
      return {
        ...current,
        notifications,
        unreadNotificationCount: (current.unreadNotificationCount || 0) + addedUnread,
        dismissedBellIds: [
          ...new Set([
            ...(current.dismissedBellIds || []),
            ...(Array.isArray(persisted?.dismissedBellIds) ? persisted.dismissedBellIds : []),
          ]),
        ].slice(0, MAX_DISMISSED_BELL_IDS),
      };
    },
  },
  ),
);

export default useSocialPetStore;
