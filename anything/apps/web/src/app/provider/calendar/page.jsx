import { useSearchParams } from "react-router";
import ProviderShell from "../components/ProviderShell";
import ProviderCalendar from "../components/ProviderCalendar";

// /provider/calendar — the week/day bookings calendar (ticket 2.24), the provider's
// primary daily screen. The shell resolves auth + the active provider and hands the
// providerId to the grid, so it never renders without a provider.
export default function ProviderCalendarPage() {
  // ?booking=<id>&at=<start> (from Historias clínicas): open the calendar on that day with that booking already open,
  // so it can be confirmed, moved or cancelled. A new link remounts the grid (key).
  const [params] = useSearchParams();
  const bookingId = params.get("booking");
  const at = params.get("at");
  const anchor = at && !Number.isNaN(new Date(at).getTime()) ? new Date(at) : undefined;
  return (
    <ProviderShell active="calendar">
      {(providerId) => (
        <ProviderCalendar
          key={`${bookingId ?? ""}|${at ?? ""}`}
          providerId={providerId}
          initialAnchor={anchor}
          openBookingId={bookingId}
        />
      )}
    </ProviderShell>
  );
}
