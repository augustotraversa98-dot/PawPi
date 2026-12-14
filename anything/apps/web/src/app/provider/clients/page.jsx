import { useSearchParams } from "react-router";
import ProviderShell from "../components/ProviderShell";
import ProviderClients from "../components/ProviderClients";

// /provider/clients — the clinic's own client file: bring it from another system, and invite each client to PawPi.
// ?q= opens the list already filtered (from a patient's record, to invite its owner).
export default function ProviderClientsPage() {
  const [params] = useSearchParams();
  return (
    <ProviderShell active="clients">
      {(providerId) => <ProviderClients key={providerId} providerId={providerId} initialQuery={params.get("q") ?? ""} />}
    </ProviderShell>
  );
}
