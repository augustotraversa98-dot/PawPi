import { useSearchParams } from "react-router";
import ProviderShell from "../components/ProviderShell";
import ProviderClinical from "../components/ProviderClinical";

// /provider/clinical — the clinical index (c3): the distinct pets the provider
// sees through bookings, each linking into its consent-gated record. Surfaces no
// medical data itself. The shell hands the resolved providerId to the screen.
export default function ProviderClinicalPage() {
  // ?q= comes from the panel search: the list opens already filtered (key: a new search remounts it).
  const [params] = useSearchParams();
  const q = params.get("q") ?? "";
  return (
    <ProviderShell active="clinical">
      {(providerId) => <ProviderClinical key={q} providerId={providerId} initialQuery={q} />}
    </ProviderShell>
  );
}
