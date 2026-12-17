import { useParams } from "react-router";
import ProviderShell from "../../components/ProviderShell";
import ClientProfile from "../../components/ClientProfile";

// /provider/clients/:clientId — one owner's profile, with their pets.
export default function ProviderClientPage() {
  const { clientId } = useParams();
  return (
    <ProviderShell active="clients">
      {(providerId) => <ClientProfile key={clientId} providerId={providerId} clientId={clientId} />}
    </ProviderShell>
  );
}
