// Ticket 2.79: smoke test for the unified calendar layer with expo-calendar MOCKED
// (the native EventKit/Calendar calls can't run in CI). This proves the de-duplicated
// wrappers still return their DOCUMENTED shapes after the refactor:
//   addWalkToCalendar               → boolean
//   addVetAppointmentToCalendar     → { success, eventId }
//   updateVetAppointmentInCalendar  → { success }
//   deleteVetAppointmentFromCalendar→ { success }
// and that the generic primitives (getOrCreatePawPiCalendar / upsertCalendarEvent /
// deleteCalendarEvent) drive the native API. The pure mapping is covered separately in
// calendarFormat.test.js.

// Inline factory (jest hoists jest.mock above imports — no external variable ref).
jest.mock("expo-calendar", () => ({
  getCalendarPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  requestCalendarPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  getCalendarsAsync: jest.fn(async () => [
    {
      id: "walk-cal",
      title: "PawPi - Walks",
      source: { id: "src", name: "iCloud", type: "local" },
    },
    {
      id: "vet-cal",
      title: "PawPi - Vet Appointments",
      source: { id: "src", name: "iCloud", type: "local" },
    },
  ]),
  createCalendarAsync: jest.fn(async () => "new-cal"),
  createEventAsync: jest.fn(async () => "evt-created"),
  updateEventAsync: jest.fn(async () => undefined),
  deleteEventAsync: jest.fn(async () => undefined),
  getEventsAsync: jest.fn(async () => [{ id: "e1" }]),
  EntityTypes: { EVENT: "event" },
  SourceType: { LOCAL: "local" },
  CalendarAccessLevel: { OWNER: "owner" },
  Availability: { BUSY: "busy" },
  EventAccessLevel: { PRIVATE: "private" },
  Frequency: { DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly" },
}));

import * as Calendar from "expo-calendar";
import { Alert } from "react-native";
import {
  addWalkToCalendar,
  addWalksToCalendar,
  getWalkEvents,
  isCalendarAvailable,
  addVetAppointmentToCalendar,
  updateVetAppointmentInCalendar,
  deleteVetAppointmentFromCalendar,
  getOrCreatePawPiCalendar,
  upsertCalendarEvent,
  deleteCalendarEvent,
  formatFrequency,
  addBookingToCalendar,
  addTransportToCalendar,
  addTelehealthToCalendar,
  addEventToCalendar,
  removeSurfaceEventFromCalendar,
} from "./calendarIntegration";
import { ROUTINE_FREQUENCY } from "@/data/routinesData";

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  // Default: permission granted, calendars present, create/update/delete succeed.
  Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "granted" });
  Calendar.requestCalendarPermissionsAsync.mockResolvedValue({ status: "granted" });
  Calendar.getCalendarsAsync.mockResolvedValue([
    { id: "walk-cal", title: "PawPi - Walks", source: { id: "src", name: "iCloud", type: "local" } },
    { id: "vet-cal", title: "PawPi - Vet Appointments", source: { id: "src", name: "iCloud", type: "local" } },
  ]);
  Calendar.createCalendarAsync.mockResolvedValue("new-cal");
  Calendar.createEventAsync.mockResolvedValue("evt-created");
  Calendar.updateEventAsync.mockResolvedValue(undefined);
  Calendar.deleteEventAsync.mockResolvedValue(undefined);
  Calendar.getEventsAsync.mockResolvedValue([{ id: "e1" }]);
});

const WALK = { time: "08:00", durationMinutes: 30, frequency: ROUTINE_FREQUENCY.DAILY };
const APPT = {
  appointmentDate: "2026-07-01",
  appointmentTime: "10:00",
  title: "Checkup",
  clinic: "PawCare",
};

describe("addWalkToCalendar", () => {
  it("creates a walk event and returns true", async () => {
    const result = await addWalkToCalendar(WALK, "Rex");
    expect(result).toBe(true);
    expect(Calendar.createEventAsync).toHaveBeenCalledWith(
      "walk-cal",
      expect.objectContaining({ title: "Busy", availability: "busy" }),
    );
  });

  it("returns false when permission is denied", async () => {
    Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    Calendar.requestCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    // Auto-accept the rationale prompt so requestCalendarPermissionsAsync is reached.
    Alert.alert.mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === "Allow calendar access")?.onPress?.();
    });
    expect(await addWalkToCalendar(WALK, "Rex")).toBe(false);
  });
});

describe("addWalksToCalendar (Add to calendar on a walk routine card)", () => {
  const WALKS = [WALK, { ...WALK, time: "13:00" }, { ...WALK, time: "19:30" }];

  it("adds every walk with ONE permission check and ONE result alert", async () => {
    expect(await addWalksToCalendar(WALKS, "Rex")).toBe(3);
    expect(Calendar.createEventAsync).toHaveBeenCalledTimes(3);
    expect(Calendar.getCalendarPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert.mock.calls[0][1]).toBe("3 walk blocks added to your calendar.");
  });

  it("says '1 walk block' (singular) when only one of the walks was added (R2-J-13)", async () => {
    Calendar.createEventAsync.mockResolvedValueOnce("evt-1").mockResolvedValue(null);
    expect(await addWalksToCalendar(WALKS, "Rex")).toBe(1);
    expect(Alert.alert.mock.calls.at(-1)[1]).toBe("1 walk block added to your calendar.");
  });

  it("asks once and shows nothing more when the owner says Not now (QA night N-12)", async () => {
    Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    Alert.alert.mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === "Not now")?.onPress?.();
    });
    expect(await addWalksToCalendar(WALKS, "Rex")).toBe(0);
    expect(Calendar.createEventAsync).not.toHaveBeenCalled();
    // Only the rationale: no "Permission needed" after they chose Not now, and never one per walk.
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert.mock.calls[0][0]).toBe("Calendar access");
  });

  it("still explains once when the system dialog itself is denied", async () => {
    Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    Calendar.requestCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    Alert.alert.mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === "Allow calendar access")?.onPress?.();
    });
    expect(await addWalksToCalendar(WALKS, "Rex")).toBe(0);
    expect(Alert.alert).toHaveBeenCalledTimes(2);
    expect(Alert.alert.mock.calls[1][0]).toBe("Permission needed");
  });

  it("shows the friendly failure alert (no raw error) when the native write throws", async () => {
    Calendar.createEventAsync.mockRejectedValue(new Error("SQLiteException: boom"));
    jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await addWalksToCalendar(WALKS, "Rex")).toBe(0);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert.mock.calls[0][1]).toBe("Could not add the walk to your calendar. Please try again.");
  });

  it("no walks → nothing asked, nothing added", async () => {
    expect(await addWalksToCalendar(undefined)).toBe(0);
    expect(await addWalksToCalendar([])).toBe(0);
    expect(Calendar.getCalendarPermissionsAsync).not.toHaveBeenCalled();
  });

  it("a single walk keeps the single-walk wording", async () => {
    expect(await addWalksToCalendar([WALK], "Rex")).toBe(1);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert.mock.calls[0][0]).toBe("Added to calendar");
  });
});

describe("getWalkEvents", () => {
  it("returns the events from the walks calendar", async () => {
    expect(await getWalkEvents()).toEqual([{ id: "e1" }]);
  });

  it("returns [] when permission is missing", async () => {
    Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    expect(await getWalkEvents()).toEqual([]);
  });
});

describe("addVetAppointmentToCalendar", () => {
  it("returns { success: true, eventId }", async () => {
    const result = await addVetAppointmentToCalendar(APPT, "Rex");
    expect(result).toEqual({ success: true, eventId: "evt-created" });
    expect(Calendar.createEventAsync).toHaveBeenCalledWith(
      "vet-cal",
      expect.objectContaining({ title: "Vet appointment for Rex" }),
    );
  });

  it("returns permission_denied without creating an event", async () => {
    Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    Calendar.requestCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    Alert.alert.mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === "Allow calendar access")?.onPress?.();
    });
    const result = await addVetAppointmentToCalendar(APPT, "Rex");
    expect(result).toEqual({ success: false, error: "permission_denied" });
    expect(Calendar.createEventAsync).not.toHaveBeenCalled();
  });
});

describe("updateVetAppointmentInCalendar", () => {
  it("updates the existing event and returns { success: true }", async () => {
    const result = await updateVetAppointmentInCalendar("evt-1", APPT, "Rex");
    expect(result).toEqual({ success: true });
    expect(Calendar.updateEventAsync).toHaveBeenCalledWith(
      "evt-1",
      expect.objectContaining({ title: "Vet appointment for Rex" }),
    );
  });

  it("returns no_event_id when called without an id", async () => {
    expect(await updateVetAppointmentInCalendar(null, APPT)).toEqual({
      success: false,
      error: "no_event_id",
    });
  });
});

describe("deleteVetAppointmentFromCalendar / deleteCalendarEvent", () => {
  it("deletes the event and returns { success: true }", async () => {
    expect(await deleteVetAppointmentFromCalendar("evt-1")).toEqual({ success: true });
    expect(Calendar.deleteEventAsync).toHaveBeenCalledWith("evt-1");
  });

  it("is a no-op success when there is no event id", async () => {
    expect(await deleteCalendarEvent(undefined)).toEqual({ success: true });
    expect(Calendar.deleteEventAsync).not.toHaveBeenCalled();
  });
});

describe("generic primitives", () => {
  it("getOrCreatePawPiCalendar returns an existing calendar id by title", async () => {
    expect(
      await getOrCreatePawPiCalendar({
        title: "PawPi - Walks",
        color: "#A7BFA3",
        name: "socialPetWalks",
      }),
    ).toBe("walk-cal");
    expect(Calendar.createCalendarAsync).not.toHaveBeenCalled();
  });

  it("getOrCreatePawPiCalendar creates one when missing", async () => {
    const id = await getOrCreatePawPiCalendar({
      title: "PawPi - Events",
      color: "#FF6F61",
      name: "socialPetEvents",
    });
    expect(id).toBe("new-cal");
    expect(Calendar.createCalendarAsync).toHaveBeenCalled();
  });

  it("upsertCalendarEvent creates when no existing id, updates when given one", async () => {
    const created = await upsertCalendarEvent("cal", { title: "X" });
    expect(created).toBe("evt-created");
    expect(Calendar.createEventAsync).toHaveBeenCalled();

    const updated = await upsertCalendarEvent("cal", { title: "Y" }, "evt-9");
    expect(updated).toBe("evt-9");
    expect(Calendar.updateEventAsync).toHaveBeenCalledWith(
      "evt-9",
      expect.objectContaining({ title: "Y" }),
    );
  });
});

describe("2.80 surface wrappers", () => {
  const BOOKING = {
    title: "Grooming",
    appointment_date: "2026-07-01",
    appointment_time: "10:00",
    provider_name: "PawCare",
  };
  const TRIP = {
    scheduled_at: "2026-07-01T08:00:00Z",
    pickup_address: "1 Main St",
    dropoff_address: "Vet",
    provider_name: "PetTaxi",
  };
  const EVENT = {
    title: "Puppy Social",
    starts_at: "2026-08-01T15:00:00Z",
    ends_at: "2026-08-01T17:00:00Z",
    location_name: "Park",
  };

  it("addBookingToCalendar creates an event in the Bookings calendar", async () => {
    const r = await addBookingToCalendar(BOOKING, "Rex");
    expect(r).toEqual({ success: true, eventId: "evt-created" });
    expect(Calendar.createEventAsync).toHaveBeenCalledWith(
      "new-cal", // Bookings calendar doesn't exist in the mock → created
      expect.objectContaining({ title: "Grooming", availability: "busy" }),
    );
  });

  it("addTransportToCalendar / addTelehealthToCalendar / addEventToCalendar return eventId", async () => {
    expect(await addTransportToCalendar(TRIP)).toEqual({ success: true, eventId: "evt-created" });
    expect(await addTelehealthToCalendar(BOOKING, "Rex")).toEqual({ success: true, eventId: "evt-created" });
    expect(await addEventToCalendar(EVENT)).toEqual({ success: true, eventId: "evt-created" });
  });

  it("with an existingEventId it UPDATES (no new create) and returns that id", async () => {
    const r = await addEventToCalendar(EVENT, "evt-7");
    expect(r).toEqual({ success: true, eventId: "evt-7" });
    expect(Calendar.updateEventAsync).toHaveBeenCalledWith(
      "evt-7",
      expect.objectContaining({ title: "Puppy Social" }),
    );
  });

  it("degrades cleanly when permission is denied (does not create an event)", async () => {
    Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    Calendar.requestCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    Alert.alert.mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === "Allow calendar access")?.onPress?.();
    });
    const r = await addBookingToCalendar(BOOKING, "Rex");
    expect(r).toEqual({ success: false, error: "permission_denied" });
    expect(Calendar.createEventAsync).not.toHaveBeenCalled();
  });

  it("Not now on the prompt: no event, and the result says the person declined (callers stay quiet)", async () => {
    Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    Alert.alert.mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === "Not now")?.onPress?.();
    });
    expect(await addEventToCalendar(EVENT)).toEqual({ success: false, error: "permission_denied", declined: true });
    expect(await addVetAppointmentToCalendar(APPT, "Rex")).toEqual({
      success: false,
      error: "permission_denied",
      declined: true,
    });
    expect(Calendar.createEventAsync).not.toHaveBeenCalled();
  });

  it("removeSurfaceEventFromCalendar deletes the device event", async () => {
    expect(await removeSurfaceEventFromCalendar("evt-1")).toEqual({ success: true });
    expect(Calendar.deleteEventAsync).toHaveBeenCalledWith("evt-1");
  });
});

describe("re-exports", () => {
  it("re-exports formatFrequency from calendarFormat", () => {
    expect(formatFrequency({ frequency: ROUTINE_FREQUENCY.DAILY })).toBe("daily");
  });

  it("isCalendarAvailable reflects permission state", async () => {
    expect(await isCalendarAvailable()).toBe(true);
    Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    expect(await isCalendarAvailable()).toBe(false);
  });
});

// First Android build (2026-12): the PawPi calendar was created inside the Google account (Google's
// sync removes calendars it doesn't own) or not at all on a phone without calendars, and events
// carried the literal time zone "default".
describe("Android", () => {
  const { Platform } = require("react-native");
  const originalOS = Platform.OS;
  beforeEach(() => {
    Platform.OS = "android";
  });
  afterEach(() => {
    Platform.OS = originalOS;
  });

  it("creates the PawPi calendar on the phone's local account, even with no calendars", async () => {
    Calendar.getCalendarsAsync.mockResolvedValue([]);
    const id = await getOrCreatePawPiCalendar({ title: "PawPi - Walks", color: "#000", name: "w" });
    expect(id).toBe("new-cal");
    expect(Calendar.createCalendarAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "PawPi - Walks",
        source: expect.objectContaining({ isLocalAccount: true, name: "PawPi" }),
        isVisible: true,
        isSynced: true,
      }),
    );
  });

  it("never borrows a Google account source", async () => {
    Calendar.getCalendarsAsync.mockResolvedValue([
      { id: "g", title: "me@gmail.com", source: { id: "gs", name: "me@gmail.com", type: "com.google" } },
    ]);
    await getOrCreatePawPiCalendar({ title: "PawPi - Walks", color: "#000", name: "w" });
    const arg = Calendar.createCalendarAsync.mock.calls[0][0];
    expect(arg.source.type).not.toBe("com.google");
    expect(arg.source.isLocalAccount).toBe(true);
  });

  it("reuses an existing PawPi calendar instead of creating another", async () => {
    expect(await getOrCreatePawPiCalendar({ title: "PawPi - Walks" })).toBe("walk-cal");
    expect(Calendar.createCalendarAsync).not.toHaveBeenCalled();
  });

  it("lets Android use the phone's time zone instead of the literal 'default'", async () => {
    await addWalkToCalendar(WALK, "Rex");
    const details = Calendar.createEventAsync.mock.calls[0][1];
    expect(details).not.toHaveProperty("timeZone");
  });
});

describe("iOS keeps its calendar source and event details", () => {
  it("still passes timeZone through on iOS", async () => {
    const { Platform } = require("react-native");
    const originalOS = Platform.OS;
    Platform.OS = "ios";
    try {
      await addWalkToCalendar(WALK, "Rex");
      expect(Calendar.createEventAsync.mock.calls[0][1]).toHaveProperty("timeZone", "default");
    } finally {
      Platform.OS = originalOS;
    }
  });
});

// Night run 2, area F (round-1 E-08 / E-09 + weekday mapping).
describe("calendar permission blocked (don't ask again) — E-08", () => {
  it("skips the useless rationale and offers Open settings", async () => {
    const { Linking } = require("react-native");
    const open = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
    Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "denied", canAskAgain: false });
    expect(await addWalksToCalendar([WALK, { ...WALK, time: "18:00" }], "Rex")).toBe(0);
    expect(Calendar.requestCalendarPermissionsAsync).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const buttons = Alert.alert.mock.calls[0][2];
    expect(buttons.map((b) => b.text)).toEqual(["Not now", "Open settings"]);
    buttons[1].onPress();
    expect(open).toHaveBeenCalled();
  });

  it("the vet flow learns it is blocked (caller offers settings) and creates nothing", async () => {
    Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "denied", canAskAgain: false });
    const res = await addVetAppointmentToCalendar(APPT, "Rex");
    expect(res).toEqual({ success: false, error: "permission_denied", blocked: true });
    expect(Calendar.createEventAsync).not.toHaveBeenCalled();
  });

  it("dismissing the rationale (Android Back / tap outside) resolves as denied instead of hanging", async () => {
    Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "denied", canAskAgain: true });
    Alert.alert.mockImplementation((_t, _m, _b, options) => options?.onDismiss?.());
    expect(await addWalkToCalendar(WALK, "Rex")).toBe(false);
  });
});

describe("repeated Add to calendar — E-09", () => {
  it("reuses a block already in the PawPi - Walks calendar at the same minutes", async () => {
    Calendar.getEventsAsync.mockImplementation(async (_ids, start, end) => [
      { id: "evt-old", startDate: new Date(start).toISOString(), endDate: new Date(end).toISOString() },
    ]);
    expect(await addWalksToCalendar([WALK, { ...WALK, time: "18:00" }], "Rex")).toBe(2);
    expect(Calendar.createEventAsync).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert.mock.calls[0][1]).toBe("These walk blocks are already in your calendar.");
  });

  it("a block at another time does not count; a failed lookup never blocks adding", async () => {
    Calendar.getEventsAsync.mockResolvedValueOnce([
      { id: "other", startDate: "2001-01-01T08:00:00Z", endDate: "2001-01-01T08:30:00Z" },
    ]);
    Calendar.getEventsAsync.mockRejectedValueOnce(new Error("boom"));
    jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(await addWalksToCalendar([WALK, { ...WALK, time: "18:00" }], "Rex")).toBe(2);
    expect(Calendar.createEventAsync).toHaveBeenCalledTimes(2);
  });
});

describe("weekly walks land on the chosen weekdays", () => {
  it("a Monday (0) walk recurs on expo Monday (2) and starts on a Monday", async () => {
    await addWalkToCalendar({ ...WALK, frequency: ROUTINE_FREQUENCY.WEEKLY, days: [0] }, "Rex");
    const details = Calendar.createEventAsync.mock.calls[0][1];
    expect(details.recurrenceRule.daysOfTheWeek).toEqual([{ dayOfTheWeek: 2 }]);
    expect(details.startDate.getDay()).toBe(1);
  });
});

describe("2.80 surfaces when calendar access is blocked — R2-F-14 (night 7)", () => {
  it("a new event / trip learns it is blocked so the caller can offer settings", async () => {
    Calendar.getCalendarPermissionsAsync.mockResolvedValue({ status: "denied", canAskAgain: false });
    const EVENT = { title: "Puppy Social", starts_at: "2026-08-01T15:00:00Z", ends_at: "2026-08-01T17:00:00Z" };
    expect(await addEventToCalendar(EVENT)).toEqual({ success: false, error: "permission_denied", blocked: true });
    expect(Calendar.requestCalendarPermissionsAsync).not.toHaveBeenCalled();
    expect(Calendar.createEventAsync).not.toHaveBeenCalled();
  });
});
