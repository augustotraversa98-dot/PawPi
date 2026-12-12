import { Navigate } from "react-router";

// /provider/calendar-import — connecting Google Calendar / Outlook now lives inside Calendario (a box under the
// grid), not as its own sidebar item. Old links and bookmarks land on that box, open.
export default function ProviderCalendarImportPage() {
  return <Navigate to="/provider/calendar#conectar" replace />;
}
