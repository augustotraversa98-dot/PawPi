import { useSearchParams } from "react-router";
import ProviderShell from "../components/ProviderShell";
import BookingsInbox from "../components/BookingsInbox";

// /provider/bookings — the bookings inbox. The shell resolves auth + the active
// provider context and hands the resolved providerId to the screen via a
// render-prop, so the inbox never renders without a valid provider.
export default function ProviderBookingsPage() {
  // ?q= comes from the panel search: the list opens already filtered (key: a new search remounts it).
  const [params] = useSearchParams();
  const q = params.get("q") ?? "";
  return (
    <ProviderShell active="bookings">
      {(providerId) => <BookingsInbox key={q} providerId={providerId} initialQuery={q} />}
    </ProviderShell>
  );
}
