import * as Calendar from "expo-calendar";
import { COLORS } from "@/constants/theme";
import { Platform, Alert } from "react-native";
import { translate } from "@/utils/appAlert";
import { translateVars } from "@/utils/translateVars";
import { gt } from "@/utils/generatedCopy";
import {
  getRecurrenceRule,
  parseWalkTime,
  formatFrequency,
  buildEventNotes,
  yourPetLabel,
  buildBookingCalendarDetails,
  buildTelehealthCalendarDetails,
  buildTransportCalendarDetails,
  buildEventCalendarDetails,
} from "@/utils/calendarFormat";

// Calendar integration (ticket 2.79 unified layer).
//
// This file is the ONLY one that imports `expo-calendar`. The pure mapping/formatting
// logic lives in calendarFormat.js (jest-covered). Here we keep:
//   - the permission flow,
//   - ONE generic getOrCreatePawPiCalendar({ title, color, name }) that de-dupes the two
//     near-identical getters that used to exist (Walks + Vet Appointments),
//   - generic upsertCalendarEvent / deleteCalendarEvent primitives,
//   - thin walk + vet wrappers over them, with IDENTICAL exported names, signatures and
//     return shapes so every call site is unchanged.
//
// 2.80 reuses getOrCreatePawPiCalendar / upsertCalendarEvent / deleteCalendarEvent for
// the remaining scheduled surfaces (bookings / transport / telehealth / events).

// Re-export the pure display helper so existing imports
// (`import { formatFrequency } from "@/utils/calendarIntegration"`) keep working.
export { formatFrequency };

// Per-feature calendar identities (title is the lookup key; color/name set on create).
const WALK_CALENDAR = {
  title: "PawPi - Walks",
  color: COLORS.sage, // Sage green
  name: "socialPetWalks",
};
const VET_CALENDAR = {
  title: "PawPi - Vet Appointments",
  color: "#4DB8E8", // Blue
  name: "socialPetVetAppointments",
};

// Android: the app's own on-device calendar account (see getOrCreatePawPiCalendar).
const ANDROID_LOCAL_SOURCE = {
  isLocalAccount: true,
  name: "PawPi",
  type: Calendar.SourceType.LOCAL,
};

// Request calendar permissions (with a rationale prompt before the OS dialog).
export async function requestCalendarPermission() {
  try {
    const { status: existingStatus } =
      await Calendar.getCalendarPermissionsAsync();

    if (existingStatus === "granted") {
      return true;
    }

    // Show rationale before requesting
    return new Promise((resolve) => {
      Alert.alert(
        translate("permissionAlerts.calendarTitle", "Calendar access"),
        translate("permissionAlerts.calendarBody", "PawPi can add walk blocks to your calendar so your time stays protected."),
        [
          {
            text: translate("permissionAlerts.notNow", "Not now"),
            style: "cancel",
            onPress: () => resolve(false),
          },
          {
            text: translate("permissionAlerts.allowCalendar", "Allow calendar access"),
            onPress: async () => {
              const { status } =
                await Calendar.requestCalendarPermissionsAsync();
              resolve(status === "granted");
            },
          },
        ],
      );
    });
  } catch (error) {
    console.error("[Calendar] Error requesting permission:", error);
    return false;
  }
}

// Check if calendar access is currently granted.
export async function isCalendarAvailable() {
  try {
    const { status } = await Calendar.getCalendarPermissionsAsync();
    return status === "granted";
  } catch (error) {
    console.error("[Calendar] Error checking calendar availability:", error);
    return false;
  }
}

// Generic: get (by title) or create a dedicated PawPi calendar. Replaces the two
// previously-duplicated getters. Returns the calendar id, or null on failure.
export async function getOrCreatePawPiCalendar({ title, color, name }) {
  try {
    const calendars = await Calendar.getCalendarsAsync(
      Calendar.EntityTypes.EVENT,
    );

    const existingCalendar = calendars.find((cal) => cal.title === title);
    if (existingCalendar) {
      return existingCalendar.id;
    }

    // Pick a writable source for a new calendar (iCloud/Google preferred, else LOCAL).
    let defaultCalendarSource;

    if (Platform.OS === "ios") {
      defaultCalendarSource = calendars.find(
        (cal) => cal.source && cal.source.name === "iCloud",
      )?.source;

      if (!defaultCalendarSource) {
        defaultCalendarSource = calendars.find(
          (cal) => cal.source && cal.source.type === Calendar.SourceType.LOCAL,
        )?.source;
      }
    } else if (Platform.OS === "android") {
      // Android only lets an app create calendars on its own LOCAL account: a calendar
      // written into a Google account belongs to Google's sync, which removes it, and a
      // phone with no calendars at all has no source to borrow. The local account always
      // works and shows up in Google Calendar under the phone's calendars.
      defaultCalendarSource = ANDROID_LOCAL_SOURCE;
    }

    if (!defaultCalendarSource) {
      console.error("[Calendar] No calendar source found");
      return null;
    }

    const calendarId = await Calendar.createCalendarAsync({
      title,
      color,
      entityType: Calendar.EntityTypes.EVENT,
      sourceId: defaultCalendarSource.id,
      source: defaultCalendarSource,
      name,
      ownerAccount: "social-pet",
      accessLevel: Calendar.CalendarAccessLevel.OWNER,
      ...(Platform.OS === "android" ? { isVisible: true, isSynced: true } : null),
    });

    return calendarId;
  } catch (error) {
    console.error("[Calendar] Error getting/creating calendar:", error);
    return null;
  }
}

// Generic create-OR-update primitive. With `existingEventId` → update that event and
// return its id; otherwise create a new event and return the new id.
//
// On CREATE it applies the shared defaults the app has always used: BUSY availability
// and, on iOS, PRIVATE accessLevel. On UPDATE it patches only the fields the caller
// passes (matching the previous vet-update behavior, which set neither availability nor
// accessLevel). Throws on native failure so callers' try/catch report it unchanged.
export async function upsertCalendarEvent(calendarId, details, existingEventId) {
  if (existingEventId) {
    await Calendar.updateEventAsync(existingEventId, details);
    return existingEventId;
  }

  const createDetails = {
    ...details,
    availability: details.availability ?? Calendar.Availability.BUSY,
  };
  // "default" is not a time zone id: Android would store it as the event's zone (read as
  // GMT). Leaving it out makes Android use the phone's own zone. iOS is unchanged.
  if (Platform.OS === "android" && createDetails.timeZone === "default") {
    delete createDetails.timeZone;
  }
  if (Platform.OS === "ios") {
    createDetails.accessLevel = Calendar.EventAccessLevel.PRIVATE;
  }

  return await Calendar.createEventAsync(calendarId, createDetails);
}

// Generic delete primitive. No-op-safe (no eventId → success). Mirrors the previous
// deleteVetAppointmentFromCalendar return shape so callers are unchanged.
export async function deleteCalendarEvent(eventId) {
  try {
    if (!eventId) {
      return { success: true }; // Nothing to delete.
    }

    const hasPermission = await isCalendarAvailable();
    if (!hasPermission) {
      return { success: false, error: "permission_denied" };
    }

    await Calendar.deleteEventAsync(eventId);
    return { success: true };
  } catch (error) {
    console.error("[Calendar] Error deleting event from calendar:", error);
    return { success: false, error: error.message };
  }
}

// ===== WALK CALENDAR (thin wrappers — unchanged return shape: boolean) =====

// Ask for calendar access once and find (or create) the Walks calendar. Shows the matching alert and
// returns null when either fails.
async function prepareWalkCalendar() {
  const hasPermission = await requestCalendarPermission();
  if (!hasPermission) {
    Alert.alert(
      translate("permissionAlerts.permissionNeededTitle", "Permission needed"),
      translate("permissionAlerts.calendarRequiredBody", "Calendar access is required to add walk events."),
    );
    return null;
  }

  const calendarId = await getOrCreatePawPiCalendar(WALK_CALENDAR);
  if (!calendarId) {
    Alert.alert(
      translate("permissionAlerts.calendarUnavailableTitle", "Calendar unavailable"),
      translate("permissionAlerts.calendarUnavailableBody", "Could not access or create the calendar. Please try again."),
    );
    return null;
  }
  return calendarId;
}

// Create one walk block in the given calendar. Returns { eventId, repeating }.
async function createWalkEvent(calendarId, walk) {
  const startDate = parseWalkTime(walk.time);
  const durationMinutes = walk.durationMinutes || 30;
  const endDate = new Date(startDate.getTime() + durationMinutes * 60 * 1000);

  const recurrenceRule = getRecurrenceRule(walk);

  const details = {
    // Private title shown on the owner's calendar (the walk's details stay private).
    title: gt("generatedUi.calendar.busy", "Busy"),
    startDate,
    endDate,
    timeZone: "default",
    calendarId,
    notes: buildEventNotes("walk"),
    alarms: [],
    availability: Calendar.Availability.BUSY,
  };
  if (recurrenceRule) {
    details.recurrenceRule = recurrenceRule;
  }

  const eventId = await upsertCalendarEvent(calendarId, details);
  return { eventId, repeating: Boolean(recurrenceRule) };
}

function alertWalkAddFailed() {
  Alert.alert(
    translate("common.error", "Error"),
    translate("permissionAlerts.addFailedBody", "Could not add the walk to your calendar. Please try again."),
  );
}

// Add a (possibly recurring) walk block to the Walks calendar. Returns true on success.
export async function addWalkToCalendar(walk, petName = yourPetLabel()) {
  try {
    const calendarId = await prepareWalkCalendar();
    if (!calendarId) return false;

    const { eventId, repeating } = await createWalkEvent(calendarId, walk);

    if (eventId) {
      Alert.alert(
        translate("permissionAlerts.addedTitle", "Added to calendar"),
        repeating
          ? translate("permissionAlerts.addedBodyRepeating", "Walk block added to your calendar as a repeating event.")
          : translate("permissionAlerts.addedBody", "Walk block added to your calendar."),
      );
      return true;
    }

    return false;
  } catch (error) {
    console.error("[Calendar] Error adding walk to calendar:", error);
    alertWalkAddFailed();
    return false;
  }
}

// Add every walk of a routine in one go: ONE permission ask, ONE result alert. Calling
// addWalkToCalendar in a loop asked for access again for every walk after a "Not now" and stacked
// one "Added to calendar" dialog per walk. Returns the number of walk blocks added.
export async function addWalksToCalendar(walks, petName = yourPetLabel()) {
  const list = (Array.isArray(walks) ? walks : []).filter(Boolean);
  if (list.length === 0) return 0;
  if (list.length === 1) return (await addWalkToCalendar(list[0], petName)) ? 1 : 0;
  try {
    const calendarId = await prepareWalkCalendar();
    if (!calendarId) return 0;

    let added = 0;
    for (const walk of list) {
      const { eventId } = await createWalkEvent(calendarId, walk);
      if (eventId) added += 1;
    }

    if (added > 0) {
      Alert.alert(
        translate("permissionAlerts.addedTitle", "Added to calendar"),
        translateVars("permissionAlerts.addedWalksBody", { count: added }, "{{count}} walk blocks added to your calendar."),
      );
    } else {
      alertWalkAddFailed();
    }
    return added;
  } catch (error) {
    console.error("[Calendar] Error adding walks to calendar:", error);
    alertWalkAddFailed();
    return 0;
  }
}

// Read the next 30 days of events from the Walks calendar.
export async function getWalkEvents() {
  try {
    const hasPermission = await isCalendarAvailable();
    if (!hasPermission) {
      return [];
    }

    const calendarId = await getOrCreatePawPiCalendar(WALK_CALENDAR);
    if (!calendarId) {
      return [];
    }

    const startDate = new Date();
    const endDate = new Date();
    endDate.setDate(endDate.getDate() + 30);

    const events = await Calendar.getEventsAsync(
      [calendarId],
      startDate,
      endDate,
    );

    return events;
  } catch (error) {
    console.error("[Calendar] Error getting walk events:", error);
    return [];
  }
}

// ===== VET APPOINTMENT CALENDAR (thin wrappers — unchanged return shapes) =====

// Add a vet appointment to the Vet Appointments calendar.
// Returns { success, eventId } / { success: false, error }.
export async function addVetAppointmentToCalendar(
  appointment,
  petName = yourPetLabel(),
) {
  try {
    const hasPermission = await requestCalendarPermission();
    if (!hasPermission) {
      return { success: false, error: "permission_denied" };
    }

    const calendarId = await getOrCreatePawPiCalendar(VET_CALENDAR);
    if (!calendarId) {
      return { success: false, error: "calendar_unavailable" };
    }

    const appointmentDateTime = new Date(
      `${appointment.appointmentDate}T${appointment.appointmentTime}:00`,
    );
    // Default 30 min duration
    const endDate = new Date(appointmentDateTime.getTime() + 30 * 60 * 1000);

    const details = {
      title: gt("generatedUi.calendar.vetTitle", "Vet appointment for {{name}}", {
        name: petName,
      }),
      startDate: appointmentDateTime,
      endDate,
      timeZone: "default",
      calendarId,
      location: appointment.clinic || undefined,
      notes: buildEventNotes("vet", { ...appointment, petName }),
      alarms: [],
      availability: Calendar.Availability.BUSY,
    };

    const eventId = await upsertCalendarEvent(calendarId, details);

    if (eventId) {
      return { success: true, eventId };
    }

    return { success: false, error: "creation_failed" };
  } catch (error) {
    console.error(
      "[Calendar] Error adding vet appointment to calendar:",
      error,
    );
    return { success: false, error: error.message };
  }
}

// Update an existing vet-appointment calendar event. Returns { success } / { success: false, error }.
export async function updateVetAppointmentInCalendar(
  eventId,
  appointment,
  petName = yourPetLabel(),
) {
  try {
    if (!eventId) {
      return { success: false, error: "no_event_id" };
    }

    const hasPermission = await isCalendarAvailable();
    if (!hasPermission) {
      return { success: false, error: "permission_denied" };
    }

    const appointmentDateTime = new Date(
      `${appointment.appointmentDate}T${appointment.appointmentTime}:00`,
    );
    const endDate = new Date(appointmentDateTime.getTime() + 30 * 60 * 1000);

    const details = {
      title: gt("generatedUi.calendar.vetTitle", "Vet appointment for {{name}}", {
        name: petName,
      }),
      startDate: appointmentDateTime,
      endDate,
      location: appointment.clinic || undefined,
      notes: buildEventNotes("vet", { ...appointment, petName }),
    };

    await upsertCalendarEvent(null, details, eventId);

    return { success: true };
  } catch (error) {
    console.error(
      "[Calendar] Error updating vet appointment in calendar:",
      error,
    );
    return { success: false, error: error.message };
  }
}

// Delete a vet-appointment calendar event (thin wrapper over the generic primitive).
export async function deleteVetAppointmentFromCalendar(eventId) {
  return deleteCalendarEvent(eventId);
}

// ===== 2.80 SURFACES — bookings / transport / telehealth / events =====
//
// Each surface adds (or, with existingEventId, updates) a device calendar event via the
// 2.79 generics, using a per-feature calendar and the pure detail builders. All return
// { success, eventId } / { success: false, error } so callers degrade cleanly and NEVER
// block the underlying save (mirrors addVetAppointmentToCalendar). Removal reuses the
// generic deleteCalendarEvent.

const BOOKING_CALENDAR = {
  title: "PawPi - Bookings",
  color: COLORS.coral, // Coral
  name: "socialPetBookings",
};
const TRANSPORT_CALENDAR = {
  title: "PawPi - Transport",
  color: COLORS.terracotta, // Terracotta
  name: "socialPetTransport",
};
const TELEHEALTH_CALENDAR = {
  title: "PawPi - Telehealth",
  color: "#4DB8E8", // Blue
  name: "socialPetTelehealth",
};
const EVENT_CALENDAR = {
  title: "PawPi - Events",
  color: COLORS.sage, // Sage green
  name: "socialPetEvents",
};

// Generic add/update for a 2.80 surface. `details` = { summary, startDate, endDate,
// location?, notes? } (from the pure calendarFormat builders). With `existingEventId` it
// updates that event; otherwise it creates a new one and returns its id.
export async function addSurfaceEventToCalendar(calendar, details, existingEventId) {
  try {
    const hasPermission = existingEventId
      ? await isCalendarAvailable()
      : await requestCalendarPermission();
    if (!hasPermission) {
      return { success: false, error: "permission_denied" };
    }

    const calendarId = await getOrCreatePawPiCalendar(calendar);
    if (!calendarId) {
      return { success: false, error: "calendar_unavailable" };
    }

    const eventDetails = {
      title: details.summary,
      startDate: details.startDate,
      endDate: details.endDate,
      timeZone: "default",
      calendarId,
      location: details.location || undefined,
      notes: details.notes || undefined,
      alarms: [],
      availability: Calendar.Availability.BUSY,
    };

    const eventId = await upsertCalendarEvent(calendarId, eventDetails, existingEventId);
    if (eventId) {
      return { success: true, eventId };
    }
    return { success: false, error: "creation_failed" };
  } catch (error) {
    console.error("[Calendar] Error adding surface event to calendar:", error);
    return { success: false, error: error.message };
  }
}

export async function addBookingToCalendar(
  booking,
  petName = yourPetLabel(),
  existingEventId,
) {
  return addSurfaceEventToCalendar(
    BOOKING_CALENDAR,
    buildBookingCalendarDetails(booking, petName),
    existingEventId,
  );
}

export async function addTransportToCalendar(trip, existingEventId) {
  return addSurfaceEventToCalendar(
    TRANSPORT_CALENDAR,
    buildTransportCalendarDetails(trip),
    existingEventId,
  );
}

export async function addTelehealthToCalendar(
  consult,
  petName = yourPetLabel(),
  existingEventId,
) {
  return addSurfaceEventToCalendar(
    TELEHEALTH_CALENDAR,
    buildTelehealthCalendarDetails(consult, petName),
    existingEventId,
  );
}

export async function addEventToCalendar(event, existingEventId) {
  return addSurfaceEventToCalendar(
    EVENT_CALENDAR,
    buildEventCalendarDetails(event),
    existingEventId,
  );
}

// Remove any 2.80 surface calendar event (thin wrapper over the generic primitive).
export async function removeSurfaceEventFromCalendar(eventId) {
  return deleteCalendarEvent(eventId);
}
