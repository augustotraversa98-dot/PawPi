import { Alert, Share } from "react-native";
import { useTranslation } from "react-i18next";
import { useRsvpEvent, useCancelEvent } from "@/hooks/useEvents";
import {
  addEventToCalendar,
  alertCalendarPermissionNeeded,
  removeSurfaceEventFromCalendar,
} from "@/utils/calendarIntegration";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { eventDirectionsUrl, eventInviteMessage } from "@/utils/eventLinks";
import { openUrlOrAlert } from "@/utils/openExternalUrl";

// What you can do with a juntada, shared by the events list and the event page: RSVP, add to the
// phone calendar (with the place), directions, invite (share sheet) and, for the organizer, cancel.
export default function useEventActions() {
  const { t } = useTranslation();
  const rsvp = useRsvpEvent();
  const cancel = useCancelEvent();

  const rsvpError = (err) => Alert.alert(t("events.couldNotRsvp"), friendlyErrorMessage(err));

  const toggleRsvp = async (e) => {
    const next = e.my_rsvp === "going" ? "not_going" : "going";
    // Un-RSVP: remove any device calendar event and clear the stored id (2.80).
    if (next === "not_going" && e.my_calendar_event_id) {
      try {
        await removeSurfaceEventFromCalendar(e.my_calendar_event_id);
      } catch {
        /* calendar removal is best-effort — never block the RSVP change */
      }
      rsvp.mutate({ eventId: e.id, status: next, calendar_event_id: null }, { onError: rsvpError });
      return;
    }
    rsvp.mutate({ eventId: e.id, status: next }, { onError: rsvpError });
  };

  // Adding a juntada to your calendar means you're going: one tap does both (it used to say
  // "RSVP first" and the button only showed after RSVPing, so the organizer never saw it).
  // Calendar is optional: a denied permission shows a clean message and never blocks.
  const addToCalendar = async (e) => {
    let result;
    try {
      result = await addEventToCalendar(e, e.my_calendar_event_id);
    } catch {
      result = { success: false };
    }
    if (result?.success) {
      // If PawPi cannot remember the calendar entry, a later tap would add a second copy: say so (R2-G-20).
      rsvp.mutate(
        { eventId: e.id, status: "going", calendar_event_id: result.eventId },
        {
          onError: () =>
            e.my_rsvp === "going"
              ? Alert.alert(t("calendar.permissionTitle"), t("calendar.linkNotSaved"))
              : rsvpError(),
        },
      );
      Alert.alert(e.my_calendar_event_id ? t("calendar.updated") : t("calendar.added"), e.title);
    } else if (result?.declined) {
      // "Not now" on the calendar prompt: nothing more to say (QA night N-12).
    } else if (result?.error === "permission_denied") {
      // Refused for good → offer the phone's settings (R2-F-14). Event copy speaks of the RSVP, not a booking (R2-G-21).
      if (result.blocked) alertCalendarPermissionNeeded("blocked");
      else Alert.alert(t("calendar.permissionTitle"), t("calendar.permissionBodyEvent"));
    } else {
      Alert.alert(t("calendar.permissionTitle"), t("calendar.couldNotAddEvent"));
    }
  };

  const openDirections = (e) => {
    const url = eventDirectionsUrl(e);
    if (url) openUrlOrAlert(url);
  };

  // The phone's share sheet: WhatsApp, Messages, mail… with what, when, where and a maps link.
  const invite = (e) => {
    Promise.resolve(Share.share({ message: eventInviteMessage(e, t) })).catch(() => {});
  };

  const confirmCancel = (e, { onCancelled } = {}) => {
    Alert.alert(t("events.cancelTitle"), e.title, [
      { text: t("events.keep"), style: "cancel" },
      {
        text: t("events.cancelEvent"),
        style: "destructive",
        onPress: () =>
          cancel.mutate(e.id, {
            // The host's own phone-calendar entry for a cancelled event must not stay behind.
            onSuccess: () => {
              if (e.my_calendar_event_id) {
                Promise.resolve()
                  .then(() => removeSurfaceEventFromCalendar(e.my_calendar_event_id))
                  .catch(() => {});
              }
              onCancelled?.();
            },
            // useCancelEvent has no error handler: a failed cancel used to do nothing at all.
            onError: (err) => Alert.alert(t("events.couldNotCancel"), friendlyErrorMessage(err)),
          }),
      },
    ]);
  };

  return { rsvp, cancel, toggleRsvp, addToCalendar, openDirections, invite, confirmCancel };
}
