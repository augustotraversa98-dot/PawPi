import useUser from "@/utils/useUser";
import { resolveHomeView } from "@/app/resolveHomeView";
import HomePage from "@/components/home/HomePage";

// The public homepage, for every visitor. A signed-in visitor (a business, an admin) gets a link to the business panel
// where a signed-out one gets the business sign-in link; nobody is redirected away (see resolveHomeView).
export default function Page() {
  const { user, loading } = useUser();
  const view = resolveHomeView({ loading, user });

  // While the session is still loading render nothing, so the sign-in link never flashes before the panel link.
  if (view !== "landing") return null;

  return <HomePage signedIn={Boolean(user)} />;
}
