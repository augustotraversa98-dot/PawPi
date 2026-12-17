import ProviderShell from "../components/ProviderShell";
import ProviderClinical from "../components/ProviderClinical";

// /provider/clinical — the clinical index (c3): the distinct pets the provider
// sees through bookings, each linking into its consent-gated record. Surfaces no
// medical data itself. The shell hands the resolved providerId to the screen.
export default function ProviderClinicalPage() {
  // ?q= (from the panel search), the filters and the page are read from the address by the list itself.
  return (
    <ProviderShell active="clinical">
      {(providerId) => <ProviderClinical key={providerId} providerId={providerId} />}
    </ProviderShell>
  );
}
