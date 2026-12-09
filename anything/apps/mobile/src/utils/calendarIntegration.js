import * as Calendar from "expo-calendar";
import { COLORS } from "@/constants/theme";
import { Platform, Alert, Linking } from "react-native";
import { translate } from "@/utils/appAlert";
import { translateVars } from "@/utils/translateVars";
import { gt } from "@/utils/generatedCopy";
import {
  getRecurrenceRule,
  walkStartDate,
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

// Calendar permission: "granted" | "denied" | "blocked" | "declined". "declined" = the person chose "Not now" on our own
// rationale (or dismissed it): they already said no, so callers show no second "permission needed" alert (QA night
// N-12). "blocked" = the OS will not show its dialog again
// (`canAskAgain === false`: denied twice on Android, once on iOS) — the rationale's "Allow" could do
// nothing, so it is skipped and callers offer the phone's settings instead (round-1 E-08).
export async function getCalendarPermissionState() {
  try {
    const existing = await Calendar.getCalendarPermissionsAsync();
    if (existing?.status === "granted") return "granted";
    if (existing?.canAskAgain === false) return "blocked";

    // Show rationale before requesting
    return await new Promise((resolve) => {
      Alert.alert(
        translate("permissionAlerts.calendarTitle", "Calendar access"),
        translate("permissionAlerts.calendarBody", "PawPi can add walk blocks to your calendar so your time stays protected."),
        [
          {
            text: translate("permissionAlerts.notNow", "Not now"),
            style: "cancel",
            onPress: () => resolve("declined"),
          },
          {
            text: translate("permissionAlerts.allowCalendar", "Allow calendar access"),
            onPress: async () => {
              try {
                const { status } = await Calendar.requestCalendarPermissionsAsync();
                resolve(status === "granted" ? "granted" : "denied");
              } catch (error) {
                console.error("[Calendar] Error requesting permission:", error);
                resolve("denied");
              }
            },
          },
        ],
        // Android: dismissing the dialog (Back / tap outside) must not leave the caller waiting forever.
        { cancelable: true, onDismiss: () => resolve("declined") },
      );
    });
  } catch (error) {
    console.error("[Calendar] Error requesting permission:", error);
    return "denied";
  }
}

// Request calendar permissions (with a rationale prompt before the OS dialog). Boolean form.
export async function requestCalendarPermission() {
  return (await getCalendarPermissionState()) === "granted";
}

// "Permission needed" alert; when the OS will not ask again it offers the phone's settings.
export function alertCalendarPermissionNeeded(state, body) {
  if (state === "declined") return; // they just chose "Not now": no second alert
  const blocked = state === "blocked";
  Alert.alert(
    translate("permissionAlerts.permissionNeededTitle", "Permission needed"),
    blocked
      ? translate("permissionAlerts.calendarBlockedBody", "Calendar access is off for PawPi. Turn it on in your phone's settings to add events.")
      : body || translate("permissionAlerts.calendarRequiredBody", "Calendar access is required to add walk events."),
    blocked
      ? [
          { text: translate("permissionAlerts.notNow", "Not now"), style: "cancel" },
          {
            text: translate("permissionAlerts.openSettings", "Open settings"),
            onPress: () => {
              Linking.openSettings().catch(() => {});
            },
          },
        ]
      : undefined,
  );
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
  const permission = await getCalendarPermissionState();
  if (permission !== "granted") {
    alertCalendarPermissionNeeded(permission);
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
  const startDate = walkStartDate(walk);
  const durationMinutes = walk.durationMinutes || 30;
  const endDate = new Date(startDate.getTime() + durationMinutes * 60 * 1000);

  const recurrenceRule = getRecurrenceRule(walk);

  // Round-1 E-09: "Add to calendar" tapped again used to stack a second copy of every block. The
  // PawPi - Walks calendar only holds PawPi's blocks, so a block already starting and ending at the
  // same minutes is this walk: reuse it instead of creating another.
  const existingId = await findSameWalkBlock(calendarId, startDate, endDate);
  if (existingId) {
    return { eventId: existingId, repeating: Boolean(recurrenceRule), existed: true };
  }

  const details = {
    // Privacy-first: just "Busy" as the title.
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
  return { eventId, repeating: Boolean(recurrenceRule), existed: false };
}

async function findSameWalkBlock(calendarId, startDate, endDate) {
  try {
    const events = await Calendar.getEventsAsync([calendarId], startDate, endDate);
    const minute = (d) => Math.floor(new Date(d).getTime() / 60000);
    const match = (Array.isArray(events) ? events : []).find(
      (e) =>
        e?.id &&
        e.startDate != null &&
        e.endDate != null &&
        minute(e.startDate) === minute(startDate) &&
        minute(e.endDate) === minute(endDate),
    );
    return match ? match.id : null;
  } catch (error) {
    // A failed lookup must never block adding the walk.
    console.warn("[Calendar] walk block lookup failed:", error?.message);
    return null;
  }
}

function alertAlreadyInCalendar() {
  Alert.alert(
    translate("permissionAlerts.addedTitle", "Added to calendar"),
    translate("permissionAlerts.alreadyAddedBody", "These walk blocks are already in your calendar."),
  );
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

    const { eventId, repeating, existed } = await createWalkEvent(calendarId, walk);

    if (eventId && existed) {
      alertAlreadyInCalendar();
      return true;
    }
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
    let existing = 0;
    for (const walk of list) {
      const { eventId, existed } = await createWalkEvent(calendarId, walk);
      if (eventId && existed) existing += 1;
      else if (eventId) added += 1;
    }

    if (added === 0 && existing > 0) {
      alertAlreadyInCalendar();
    } else if (added > 0) {
      Alert.alert(
        translate("permissionAlerts.addedTitle", "Added to calendar"),
        // _one / _other plural keys (R2-J-13: "1 walk blocks" / "Agregamos 1 bloques").
        translateVars(
          "permissionAlerts.addedWalksBody",
          { count: added },
          added === 1 ? "{{count}} walk block added to your calendar." : "{{count}} walk blocks added to your calendar.",
        ),
      );
    } else {
      alertWalkAddFailed();
    }
    return added + existing;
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
    const permission = await getCalendarPermissionState();
    if (permission !== "granted") {
      // `blocked`: the OS will not ask again — the caller offers the phone's settings.
      if (permission === "blocked") return { success: false, error: "permission_denied", blocked: true };
      if (permission === "declined") return { success: false, error: "permission_denied", declined: true };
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
    // `blocked`: the OS will not ask again, so the caller offers the phone's settings (R2-F-14).
    // `declined`: they chose "Not now" on our own prompt, so the caller shows no second alert (N-12).
    const permission = existingEventId
      ? ((await isCalendarAvailable()) ? "granted" : "denied")
      : await getCalendarPermissionState();
    if (permission !== "granted") {
      if (permission === "blocked") return { success: false, error: "permission_denied", blocked: true };
      if (permission === "declined") return { success: false, error: "permission_denied", declined: true };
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
