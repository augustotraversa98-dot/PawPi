import ProviderShell from "../components/ProviderShell";
import ProviderSite from "../components/ProviderSite";

// /provider/site — PawPi Sites: the business's own website, generated from its PawPi data.
export default function ProviderSitePage() {
  return (
    <ProviderShell active="site">
      {(providerId) => <ProviderSite providerId={providerId} />}
    </ProviderShell>
  );
}
