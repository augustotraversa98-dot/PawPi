import { Clock } from "lucide-react";
import ProviderShell from "../components/ProviderShell";
import ProviderAvailability from "../components/ProviderAvailability";
import { COLORS } from "../lib/colors";
import shellCopy from "../i18n/shell";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";

// /provider/availability — "Horario de atención", its own page in the Agenda group. It used to be a collapsed box at
// the bottom of Perfil (and this route redirected there); the hours decide which times can be booked, so they sit
// with Reservas and Calendario. Old /provider/profile#hours links are sent here by the Profile page.
function Heading() {
  const { t } = useProviderCopy(shellCopy);
  return (
    <div className="mb-5 flex items-center gap-3">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl" style={{ backgroundColor: COLORS.peach }}>
        <Clock className="h-5 w-5" style={{ color: COLORS.terracotta }} />
      </div>
      <h1 className="text-2xl font-bold text-[#3B241B]">{t.nav.hours}</h1>
    </div>
  );
}

export default function ProviderAvailabilityPage() {
  return (
    <ProviderShell active="hours">
      {(providerId) => (
        <div className="max-w-3xl px-4 py-5 md:px-8 md:py-7">
          <Heading />
          <ProviderAvailability providerId={providerId} />
        </div>
      )}
    </ProviderShell>
  );
}
