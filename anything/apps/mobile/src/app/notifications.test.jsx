// Notifications on real data (ticket 2.26): merges real social notifications (API) with
// local reminder notifications (store), filters, empty state, tap-through, mark-all. The
// data hooks + store + router are mocked — no mock notification data is used.

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

let mockStoreState;
let mockDbNotifications;
let mockCareGrants;
let mockVetNotes;
let mockCurrentPet;
const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack;
const mockMarkRead = jest.fn();
const mockDeleteNotifications = jest.fn();
const mockHandleTap = jest.fn();
const mockSetActiveProvider = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack, push: mockPush, replace: mockReplace, canGoBack: mockCanGoBack }),
}));
// Resolve t() against the real English catalog (with {{var}} interpolation) so
// assertions stay in English AND a typo'd key surfaces as a failing test.
jest.mock("react-i18next", () => {
  const en = require("@/i18n/locales/en.json");
  const resolve = (k) =>
    k.split(".").reduce((o, part) => (o == null ? o : o[part]), en);
  return {
    useTranslation: () => ({
      t: (key, vars) => {
        let s = resolve(key);
        if (typeof s !== "string") return key;
        if (vars)
          for (const [name, val] of Object.entries(vars))
            s = s.replace(new RegExp(`{{${name}}}`, "g"), String(val));
        return s;
      },
    }),
  };
});
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/store/activeProviderStore", () => ({
  __esModule: true,
  default: (selector) => selector({ setActiveProviderId: mockSetActiveProvider }),
}));
jest.mock("@/store/socialPetStore", () => ({
  __esModule: true,
  default: (selector) => selector(mockStoreState),
}));
let mockDbLoading = false;
let mockDbError = false;
const mockRefetchDb = jest.fn();
// The swipe gesture itself is react-native-gesture-handler's; here a "swipe" is a press on a stand-in handle.
jest.mock("@/components/Notifications/SwipeToDelete", () => {
  const { View, Pressable } = require("react-native");
  return {
    __esModule: true,
    default: ({ children, onDelete, testID }) => (
      <View testID={testID}>
        {children}
        <Pressable testID={`${testID}-swipe`} onPress={onDelete} />
      </View>
    ),
  };
});
jest.mock("@/hooks/useNotifications", () => ({
  useNotifications: () => ({
    data: mockDbNotifications,
    isLoading: mockDbLoading,
    isError: mockDbError,
    refetch: mockRefetchDb,
  }),
  useMarkNotificationsRead: () => ({ mutate: mockMarkRead }),
  useDeleteNotifications: () => ({ mutate: mockDeleteNotifications }),
}));
// Follow requests (private accounts) are covered in notifications.followRequests.test.jsx.
jest.mock("@/hooks/useFollowRequests", () => ({
  useFollowRequests: () => ({ data: [] }),
  useAnswerFollowRequest: () => ({ mutate: jest.fn() }),
}));
jest.mock("@/hooks/useCareAccessGrants", () => ({
  useAllCareAccessGrants: () => ({ data: mockCareGrants }),
}));
jest.mock("@/hooks/useRecentVetNotes", () => ({
  useRecentVetNotes: () => ({ data: mockVetNotes }),
}));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: mockCurrentPet }),
}));
jest.mock("@/utils/handleNotificationTap", () => ({
  handleNotificationTap: (...args) => mockHandleTap(...args),
  getNotificationDisplayInfo: () => ({ icon: "🔔", color: "#000000" }),
}));

import NotificationsScreen from "./notifications";

const reminderNotif = {
  id: "rem1",
  reminderId: "r-1",
  type: "walk",
  title: "Walk time",
  message: "Time for a walk",
  timestamp: "2026-06-17T08:00:00.000Z",
  read: false,
  actionLabel: "Log walk",
};

const dbPaw = {
  id: 1,
  type: "paw",
  subject_ref: "5",
  body: "pawed your post",
  read_at: null,
  created_at: "2026-06-17T09:00:00.000Z",
  actor_username: "jane",
  actor_avatar: null,
};
const dbFollow = {
  id: 2,
  type: "follow",
  subject_ref: "42",
  body: "started following your pet",
  read_at: null,
  created_at: "2026-06-17T10:00:00.000Z",
  actor_username: "mike",
  actor_avatar: null,
};

beforeEach(() => {
  mockSetActiveProvider.mockReset();
  mockPush.mockReset();
  mockBack.mockReset();
  mockMarkRead.mockReset();
  mockDeleteNotifications.mockReset();
  mockHandleTap.mockReset();
  mockStoreState = {
    notifications: [reminderNotif],
    markNotificationRead: jest.fn(),
    markAllNotificationsRead: jest.fn(),
  };
  mockDbNotifications = [dbPaw, dbFollow];
  mockCareGrants = [];
  mockVetNotes = [];
  mockCurrentPet = { id: 1, name: "Mango" };
});

// A vet-authored note (has vet_name) created "just now" so it's inside the window.
const recentVetNote = {
  id: 9,
  vet_name: "Dr. Vet",
  note: "All good",
  created_at: new Date(Date.now() - 60000).toISOString(),
};

const pendingGrant = {
  id: 77,
  status: "pending",
  provider_name: "Dr. Vet",
  pet_name: "Mango",
  created_at: "2026-06-17T11:00:00.000Z",
};

test("merges real social notifications with local reminder notifications", () => {
  const { getByText } = render(<NotificationsScreen />);
  expect(getByText("Walk time")).toBeTruthy(); // reminder (store)
  expect(getByText("pawed your post")).toBeTruthy(); // social (API)
  expect(getByText("started following your pet")).toBeTruthy();
});

test("the header has a visible BACK button (card, not a modal) that pops to where the user came from", () => {
  mockBack.mockClear();
  const { getByTestId, getByLabelText } = render(<NotificationsScreen />);
  expect(getByLabelText("Back")).toBeTruthy();
  fireEvent.press(getByTestId("notifications-back"));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("opened from a push with nothing underneath, BACK opens the feed instead of doing nothing", () => {
  mockBack.mockClear();
  mockReplace.mockClear();
  mockCanGoBack = () => false;
  try {
    const { getByTestId } = render(<NotificationsScreen />);
    fireEvent.press(getByTestId("notifications-back"));
    expect(mockBack).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
  } finally {
    mockCanGoBack = undefined;
  }
});

test("filtering by Paws shows only paw notifications", () => {
  const { getByText, queryByText } = render(<NotificationsScreen />);
  fireEvent.press(getByText("Paws"));
  expect(getByText("pawed your post")).toBeTruthy();
  expect(queryByText("Walk time")).toBeNull();
  expect(queryByText("started following your pet")).toBeNull();
});

test("tapping a follow notification opens the pet profile and marks it read", () => {
  const { getByText } = render(<NotificationsScreen />);
  fireEvent.press(getByText("started following your pet"));
  expect(mockMarkRead).toHaveBeenCalledWith({ ids: [2] });
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/pet-profile",
    params: { petId: "42" },
  });
});

test("Mark all read marks both store reminders and API notifications", () => {
  const { getByText } = render(<NotificationsScreen />);
  fireEvent.press(getByText("Mark all read"));
  expect(mockStoreState.markAllNotificationsRead).toHaveBeenCalled();
  expect(mockMarkRead).toHaveBeenCalledWith({ all: true });
});

test("a pending care-access request appears in the bell and routes to Data Access", () => {
  mockCareGrants = [pendingGrant];
  const { getByText } = render(<NotificationsScreen />);
  // Surfaced with provider name + which pet's records are requested.
  expect(getByText("Dr. Vet")).toBeTruthy();
  expect(getByText("wants access to Mango's records")).toBeTruthy();
  // Tapping takes the owner to the trust screen to approve/deny.
  fireEvent.press(getByText("wants access to Mango's records"));
  expect(mockPush).toHaveBeenCalledWith("/(tabs)/more/data-access");
});

test("a recent vet note surfaces in the bell and opens the Health tab", () => {
  mockVetNotes = [recentVetNote];
  const { getByText } = render(<NotificationsScreen />);
  expect(getByText("Dr. Vet")).toBeTruthy();
  expect(getByText("added a note to Mango")).toBeTruthy();
  fireEvent.press(getByText("added a note to Mango"));
  expect(mockPush).toHaveBeenCalledWith("/(tabs)/health");
});

test("an owner-authored note (no vet_name) does NOT surface in the bell", () => {
  mockVetNotes = [{ id: 10, vet_name: null, created_at: new Date().toISOString() }];
  const { queryByText } = render(<NotificationsScreen />);
  expect(queryByText("added a note to Mango")).toBeNull();
});

test("a stale vet note (older than the window) does NOT surface", () => {
  mockVetNotes = [
    {
      id: 11,
      vet_name: "Dr. Old",
      created_at: new Date(Date.now() - 1000 * 60 * 60 * 24 * 30).toISOString(),
    },
  ];
  const { queryByText } = render(<NotificationsScreen />);
  expect(queryByText("Dr. Old")).toBeNull();
});

test("only pending grants surface (active/revoked are excluded)", () => {
  mockCareGrants = [
    pendingGrant,
    { ...pendingGrant, id: 78, status: "active", provider_name: "Old Vet" },
  ];
  const { queryByText } = render(<NotificationsScreen />);
  expect(queryByText("Dr. Vet")).toBeTruthy();
  expect(queryByText("Old Vet")).toBeNull();
});

test("a pending request about a non-active dog opens Data access FOR THAT DOG", () => {
  mockCareGrants = [{ ...pendingGrant, pet_id: 12 }];
  const { getByText } = render(<NotificationsScreen />);
  fireEvent.press(getByText("wants access to Mango's records"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/(tabs)/more/data-access", params: { petId: "12" } });
});

test("Requests filter shows only care-access requests", () => {
  mockCareGrants = [pendingGrant];
  const { getByText, queryByText } = render(<NotificationsScreen />);
  fireEvent.press(getByText("Requests"));
  expect(getByText("Dr. Vet")).toBeTruthy();
  expect(queryByText("Walk time")).toBeNull();
  expect(queryByText("pawed your post")).toBeNull();
});

test("all filter chips render in the row (2.33 layout fix)", () => {
  const { getByText, UNSAFE_getAllByType } = render(<NotificationsScreen />);
  // All options render (Requests + Bookings are localized labels)...
  for (const label of [
    "All",
    "Requests",
    "Bookings",
    "Walks",
    "Feeding",
    "Paws",
    "Barks",
    "Training",
  ]) {
    expect(getByText(label)).toBeTruthy();
  }
  // ...inside a horizontal ScrollView whose content centers items so each chip
  // sizes to its content (the fix: no vertical stretch into tall rectangles).
  const { ScrollView } = require("react-native");
  const chipRow = UNSAFE_getAllByType(ScrollView).find((sv) => {
    const cc = sv.props.contentContainerStyle;
    const flat = Array.isArray(cc) ? Object.assign({}, ...cc) : cc;
    return flat && flat.alignItems === "center";
  });
  expect(chipRow).toBeTruthy();
});

// ── Booking-lifecycle notifications (0080) ───────────────────────────────────
const dbBooking = {
  id: 55,
  type: "booking_confirmed",
  subject_ref: "55", // = appointment id
  body: JSON.stringify({
    service: "Grooming",
    provider: "Pet Spa",
    date: "2026-07-01",
    time: "09:00",
  }),
  read_at: null,
  created_at: "2026-06-17T12:00:00.000Z",
  actor_username: null,
  actor_avatar: null,
};

test("a booking notification renders the localized title from the JSON payload", () => {
  mockDbNotifications = [dbBooking];
  const { getByText, queryByText } = render(<NotificationsScreen />);
  // Interpolated template: "Confirmed — {{service}} · {{date}} · {{time}} at {{provider}}".
  // F2: the time is pinned to 24h ("09:00"), never the device-clock 12h form ("9:00 AM").
  expect(getByText(/Confirmed — Grooming · 1 July 2026 · 09:00 at Pet Spa/)).toBeTruthy();
  expect(queryByText(/9:00 AM/)).toBeNull();
});

test("a booking notification falls back to a generic per-type title when the payload is absent", () => {
  mockDbNotifications = [{ ...dbBooking, body: null }];
  const { getByText } = render(<NotificationsScreen />);
  expect(getByText("Booking confirmed")).toBeTruthy();
});

test("tapping a booking notification opens the booking summary and marks it read", () => {
  mockDbNotifications = [dbBooking];
  const { getByText } = render(<NotificationsScreen />);
  fireEvent.press(getByText(/Confirmed — Grooming/));
  expect(mockMarkRead).toHaveBeenCalledWith({ ids: [55] });
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/service/booking-summary",
    params: { id: "55" },
  });
});

test("the Bookings filter shows only booking notifications", () => {
  mockDbNotifications = [dbBooking, dbPaw];
  const { getByText, queryByText } = render(<NotificationsScreen />);
  fireEvent.press(getByText("Bookings"));
  expect(getByText(/Confirmed — Grooming/)).toBeTruthy();
  expect(queryByText("pawed your post")).toBeNull();
  expect(queryByText("Walk time")).toBeNull();
});

// ── Adoption-application notifications (0086) ────────────────────────────────
const dbAdoption = {
  id: 77,
  type: "adoption_approved",
  subject_ref: "500", // = application id
  body: JSON.stringify({ dog: "Rex" }),
  read_at: null,
  created_at: "2026-08-12T12:00:00.000Z",
  actor_username: null,
  actor_avatar: null,
};

test("an adoption notification renders the localized title with the dog name", () => {
  mockDbNotifications = [dbAdoption];
  const { getByText } = render(<NotificationsScreen />);
  expect(getByText(/your application for Rex was approved/)).toBeTruthy();
});

test("an adoption notification falls back to a generic dog name when the payload is absent", () => {
  mockDbNotifications = [{ ...dbAdoption, type: "adoption_under_review", body: null }];
  const { getByText } = render(<NotificationsScreen />);
  expect(getByText(/application for a pet is under review/)).toBeTruthy();
});

test("tapping an adoption notification opens the Applications tab and marks it read", () => {
  mockDbNotifications = [dbAdoption];
  const { getByText } = render(<NotificationsScreen />);
  fireEvent.press(getByText(/your application for Rex was approved/));
  expect(mockMarkRead).toHaveBeenCalledWith({ ids: [77] });
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/service/adoption",
    params: { tab: "applications" },
  });
});

// ── Walk-request notifications (C1/0092) ─────────────────────────────────────
test("an accepted walk-request notification opens the created booking", () => {
  mockDbNotifications = [
    {
      id: 88,
      type: "walk_request_accepted",
      subject_ref: "900", // = booking id
      body: JSON.stringify({ service: "Walk", provider: "Paw Walks", date: null, time: null }),
      read_at: null,
      created_at: "2026-08-13T12:00:00.000Z",
      actor_username: null,
      actor_avatar: null,
    },
  ];
  const { getByText } = render(<NotificationsScreen />);
  fireEvent.press(getByText(/Paw Walks will walk your dog/));
  expect(mockMarkRead).toHaveBeenCalledWith({ ids: [88] });
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/service/booking-summary",
    params: { id: "900" },
  });
});

test("a targeted walk-request notification opens the walker workspace", () => {
  mockDbNotifications = [
    {
      id: 89,
      type: "walk_request_targeted",
      subject_ref: "42", // = request id
      body: JSON.stringify({ when_type: "now", note: null }),
      read_at: null,
      created_at: "2026-08-13T12:05:00.000Z",
      actor_username: null,
      actor_avatar: null,
    },
  ];
  const { getByText } = render(<NotificationsScreen />);
  fireEvent.press(getByText("New walk request"));
  expect(mockMarkRead).toHaveBeenCalledWith({ ids: [89] });
  expect(mockPush).toHaveBeenCalledWith("/walker-walks");
});

// R3-5-08: the Walks chip hid every walk request (only reminder type "walk" matched).
test("walk-request notifications are listed under the Walks filter", () => {
  mockDbNotifications = [
    {
      id: 89,
      type: "walk_request_targeted",
      subject_ref: "42",
      body: JSON.stringify({ when_type: "now", note: null }),
      read_at: null,
      created_at: "2026-08-13T12:05:00.000Z",
      actor_username: null,
      actor_avatar: null,
    },
  ];
  const { getByText, getByTestId, queryByText } = render(<NotificationsScreen />);
  fireEvent.press(getByTestId("notifications-filter-Walks"));
  expect(getByText("New walk request")).toBeTruthy();
  fireEvent.press(getByTestId("notifications-filter-Paws"));
  expect(queryByText("New walk request")).toBeNull();
});

test("empty state when there are no notifications", () => {
  mockStoreState = {
    notifications: [],
    markNotificationRead: jest.fn(),
    markAllNotificationsRead: jest.fn(),
  };
  mockDbNotifications = [];
  const { getByText } = render(<NotificationsScreen />);
  expect(getByText("No new notifications yet")).toBeTruthy();
});

// AUDIT_2026-09 A-09: the list must not claim "all caught up" while loading or after a failure.
describe("loading / error gates", () => {
  afterEach(() => {
    mockDbLoading = false;
    mockDbError = false;
    mockRefetchDb.mockClear();
  });

  test("shows a spinner while the API list is loading and nothing is merged yet", () => {
    mockDbNotifications = undefined;
    mockStoreState = { ...mockStoreState, notifications: [] };
    mockDbLoading = true;
    const { getByTestId, queryByText } = render(<NotificationsScreen />);
    expect(getByTestId("notifications-loading")).toBeTruthy();
    expect(queryByText("No new notifications yet")).toBeNull();
  });

  test("shows an error with Retry when the API list failed and nothing is merged", () => {
    mockDbNotifications = undefined;
    mockStoreState = { ...mockStoreState, notifications: [] };
    mockDbError = true;
    const { getByTestId, getByText, queryByText } = render(<NotificationsScreen />);
    expect(getByTestId("notifications-error")).toBeTruthy();
    expect(queryByText("No new notifications yet")).toBeNull();
    fireEvent.press(getByText("Try again"));
    expect(mockRefetchDb).toHaveBeenCalled();
    // Android pass E-12: the retry is a >=44dp target.
    const { StyleSheet } = require("react-native");
    expect(StyleSheet.flatten(getByTestId("notifications-retry").props.style).minHeight).toBeGreaterThanOrEqual(44);
  });
});

test("an actor without a display name shows the neutral fallback, never an @username", () => {
  mockDbNotifications = [{ ...dbPaw, actor_username: null }];
  const { queryByText } = render(<NotificationsScreen />);
  expect(queryByText(/^@/)).toBeNull();
  expect(queryByText("Pet parent")).toBeTruthy();
});

// ── Vet-record access notifications (care_access_*) ──────────────────────────
describe("record access notifications", () => {
  const dbAccess = (type, body) => ({
    id: 90,
    type,
    subject_ref: "42", // = pet id
    body,
    read_at: null,
    created_at: "2026-11-26T12:00:00.000Z",
    actor_username: "Ana",
    actor_avatar: null,
  });

  test.each([
    ["care_access_granted", "Record access given", "Ana gave your team access to Rex's records until 03/12/2026."],
    ["care_access_revoked", "Record access ended", "Ana ended your team's access to Rex's records."],
  ])("%s shows its title and the server's sentence", (type, title, body) => {
    mockDbNotifications = [dbAccess(type, body)];
    const { getByText } = render(<NotificationsScreen />);
    expect(getByText(title)).toBeTruthy();
    expect(getByText(body)).toBeTruthy();
  });

  test.each(["care_access_granted", "care_access_revoked"])(
    "tapping %s marks it read and stays: subject_ref is not a post or a screen to open",
    (type) => {
      mockDbNotifications = [dbAccess(type, "A sentence from the server")];
      const { getByText } = render(<NotificationsScreen />);
      fireEvent.press(getByText("A sentence from the server"));
      expect(mockMarkRead).toHaveBeenCalledWith({ ids: [90] });
      expect(mockPush).not.toHaveBeenCalled();
      expect(mockBack).not.toHaveBeenCalled();
    },
  );

  test.each([
    ["care_access_granted", "A pet owner gave your team access to a pet's records."],
    ["care_access_revoked", "A pet owner ended your team's access to a pet's records."],
  ])("%s without a body shows the localized fallback", (type, fallback) => {
    mockDbNotifications = [dbAccess(type, null)];
    const { getByText } = render(<NotificationsScreen />);
    expect(getByText(fallback)).toBeTruthy();
  });
});

// ── A vet asks for access (care_access_requested, after an invite by link) ───
describe("record access request notification", () => {
  const asked = (body) => ({
    id: 91,
    type: "care_access_requested",
    subject_ref: null,
    body,
    read_at: null,
    created_at: "2026-11-26T12:00:00.000Z",
    actor_username: "Ana",
    actor_avatar: null,
  });
  const sentence =
    "North Clinic asks to see Rex's vet record. Nothing is shared unless you approve it in Data access.";

  test("shows a proper title and the server's sentence, never the actor as the title", () => {
    mockDbNotifications = [asked(sentence)];
    const { getByText, queryByText } = render(<NotificationsScreen />);
    expect(getByText("A vet asks for access")).toBeTruthy();
    expect(getByText(sentence)).toBeTruthy();
    expect(queryByText(/Ana|Pet parent/)).toBeNull();
  });

  test("tapping marks it read and opens Data access", () => {
    mockDbNotifications = [asked(sentence)];
    const { getByText } = render(<NotificationsScreen />);
    fireEvent.press(getByText(sentence));
    expect(mockMarkRead).toHaveBeenCalledWith({ ids: [91] });
    expect(mockPush).toHaveBeenCalledWith("/(tabs)/more/data-access");
    expect(mockBack).not.toHaveBeenCalled();
  });

  test("without a body it shows the localized fallback", () => {
    mockDbNotifications = [asked(null)];
    const { getByText } = render(<NotificationsScreen />);
    expect(
      getByText("A vet asks to see your pet's record. Nothing is shared unless you approve it in Data access."),
    ).toBeTruthy();
  });

  test("is listed under the Requests filter", () => {
    mockDbNotifications = [asked(sentence)];
    const { getByText, getByTestId } = render(<NotificationsScreen />);
    fireEvent.press(getByTestId("notifications-filter-Requests"));
    expect(getByText(sentence)).toBeTruthy();
  });

  test("the title and fallback exist in Spanish", () => {
    const es = require("@/i18n/locales/es.json").notifications;
    expect(es.care_access_requestedTitle).toBe("Una veterinaria pide acceso");
    expect(es.care_access_requestedFallback).toContain("No se comparte nada si no lo aprobás");
  });
});

// ── Invitations to a vet on PawPi (care_share_*) ─────────────────────────────
describe("record invitation notifications", () => {
  const notif = (type, body) => ({
    id: 92,
    type,
    subject_ref: "3",
    body,
    read_at: null,
    created_at: "2026-11-26T12:00:00.000Z",
    actor_username: "Ana",
    actor_avatar: null,
  });

  test("an invitation to my business: a proper title, and a tap opens that business's invitations", () => {
    const sentence = "Olivia wants to share Rex's vet record with your team.";
    mockDbNotifications = [notif("care_share_offered", sentence)];
    const { getByText, queryByText } = render(<NotificationsScreen />);
    expect(getByText("A record to share with your business")).toBeTruthy();
    expect(queryByText(/Ana|Pet parent/)).toBeNull();
    fireEvent.press(getByText(sentence));
    expect(mockMarkRead).toHaveBeenCalledWith({ ids: [92] });
    expect(mockSetActiveProvider).toHaveBeenCalledWith("3");
    expect(mockPush).toHaveBeenCalledWith("/business/share-offers");
  });

  test.each([
    ["care_share_accepted", "Your invitation was accepted"],
    ["care_share_declined", "Your invitation was declined"],
  ])("%s: a tap opens Data access", (type, title) => {
    const sentence = "North Clinic answered about Rex.";
    mockDbNotifications = [notif(type, sentence)];
    const { getByText } = render(<NotificationsScreen />);
    expect(getByText(title)).toBeTruthy();
    fireEvent.press(getByText(sentence));
    expect(mockPush).toHaveBeenCalledWith("/(tabs)/more/data-access");
    expect(mockSetActiveProvider).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
  });
});


// R4-2: rows whose only action used to be "go back to the feed" open the screen where they are answered.
describe("R4-2 rows that open their own screen", () => {
  const row = (id, type, subject_ref, body) => ({
    id,
    type,
    subject_ref,
    body,
    read_at: null,
    created_at: "2026-06-17T12:00:00.000Z",
    actor_username: "ana",
    actor_avatar: null,
  });

  test("a family-sharing invite opens Shared with me (where it is accepted) and marks it read", () => {
    mockDbNotifications = [row(31, "pet_share_invite", "12", "Ana invited you to help care for Rex.")];
    const { getByText } = render(<NotificationsScreen />);
    fireEvent.press(getByText("Ana invited you to help care for Rex."));
    expect(mockMarkRead).toHaveBeenCalledWith({ ids: [31] });
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/pet-sharing", params: { tab: "shared" } });
  });

  test("an accepted invite opens that dog's sharing; a lost alert opens the lost & found board", () => {
    mockDbNotifications = [
      row(32, "pet_share_accepted", "12", "Ana accepted your invitation to care for Rex."),
      row(33, "lost_alert", "7", "Luna is missing. Keep an eye out!"),
    ];
    const { getByText } = render(<NotificationsScreen />);
    fireEvent.press(getByText("Ana accepted your invitation to care for Rex."));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/pet-sharing", params: { petId: "12" } });
    fireEvent.press(getByText("Luna is missing. Keep an eye out!"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/lost-found" });
  });

  test("a business booking row opens the business Bookings tab", () => {
    mockDbNotifications = [row(34, "biz_booking", "88", null)];
    const { getAllByText } = render(<NotificationsScreen />);
    const en = require("@/i18n/locales/en.json");
    fireEvent.press(getAllByText(en.bizNotifBell.biz_booking)[0]);
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/business/bookings", params: { bookingId: "88" } });
  });

  test("a paw row opens THAT post: on its dog's profile when the bell knows the dog, else via /post", () => {
    mockDbNotifications = [{ ...dbPaw, subject_pet_id: 9 }];
    const first = render(<NotificationsScreen />);
    fireEvent.press(first.getByText(/pawed your post/));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/pet-profile", params: { petId: "9", postId: "5" } });
    first.unmount();

    mockPush.mockClear();
    mockDbNotifications = [dbPaw];
    const { getByText } = render(<NotificationsScreen />);
    fireEvent.press(getByText(/pawed your post/));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/post", params: { postId: "5" } });
  });
});

// ── Swipe left to delete (Tats, 2026-12-12) ─────────────────────────────────
describe("swipe left to delete", () => {
  test("a server notification is deleted by its id, and the swipe never opens the row", () => {
    const { getByTestId } = render(<NotificationsScreen />);
    fireEvent.press(getByTestId(`notification-row-db-${dbFollow.id}-swipe`));
    expect(mockDeleteNotifications).toHaveBeenCalledWith({ ids: [dbFollow.id] }, expect.any(Object));
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockMarkRead).not.toHaveBeenCalled();
  });

  test("a failed delete tells the person (the hook has already put the row back)", () => {
    const { Alert } = require("react-native");
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    mockDeleteNotifications.mockImplementation((_vars, opts) => opts.onError(new Error("offline")));
    const { getByTestId } = render(<NotificationsScreen />);
    fireEvent.press(getByTestId(`notification-row-db-${dbPaw.id}-swipe`));
    expect(alert).toHaveBeenCalledWith("Error", "Couldn't delete it. Check your connection and try again.");
    alert.mockRestore();
  });

  test("a local reminder row is removed from the phone's list", () => {
    const removeNotification = jest.fn();
    mockStoreState = { ...mockStoreState, removeNotification };
    const { getByTestId } = render(<NotificationsScreen />);
    fireEvent.press(getByTestId(`notification-row-${reminderNotif.id}-swipe`));
    expect(removeNotification).toHaveBeenCalledWith(reminderNotif.id);
    expect(mockDeleteNotifications).not.toHaveBeenCalled();
  });

  test("a vet-note row is hidden on this phone, and a hidden row stays hidden", () => {
    const dismissBellRow = jest.fn();
    mockVetNotes = [recentVetNote];
    mockStoreState = { ...mockStoreState, dismissBellRow };
    const first = render(<NotificationsScreen />);
    fireEvent.press(first.getByTestId(`notification-row-vetnote-${recentVetNote.id}-swipe`));
    expect(dismissBellRow).toHaveBeenCalledWith(`vetnote-${recentVetNote.id}`);
    first.unmount();

    mockStoreState = { ...mockStoreState, dismissedBellIds: [`vetnote-${recentVetNote.id}`] };
    const { queryByTestId } = render(<NotificationsScreen />);
    expect(queryByTestId(`notification-row-vetnote-${recentVetNote.id}`)).toBeNull();
  });

  test("screen readers get the same delete as an action on the row", () => {
    const { getByTestId } = render(<NotificationsScreen />);
    const row = getByTestId(`notification-row-db-${dbFollow.id}`).props.children[0];
    expect(row.props.accessibilityActions).toEqual([{ name: "delete", label: "Delete" }]);
    row.props.onAccessibilityAction({ nativeEvent: { actionName: "delete" } });
    expect(mockDeleteNotifications).toHaveBeenCalledWith({ ids: [dbFollow.id] }, expect.any(Object));
  });
});
