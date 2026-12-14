import ProviderShell from "../components/ProviderShell";
import ProviderClients from "../components/ProviderClients";

// /provider/clients — the clinic's own client file: bring it from another system, and invite each client to PawPi.
export default function ProviderClientsPage() {
  return (
    <ProviderShell active="clients">
      {(providerId) => <ProviderClients key={providerId} providerId={providerId} />}
    </ProviderShell>
  );
}
