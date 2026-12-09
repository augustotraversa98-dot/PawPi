import useUser from "@/utils/useUser";
import { resolveHomeView } from "@/app/resolveHomeView";
import HomePage from "@/components/home/HomePage";

// The public homepage, for every visitor. A signed-in visitor (a business, an admin) gets a link to the business panel
// where a signed-out one gets the business sign-in link; nobody is redirected away (see resolveHomeView).
// The page is server-rendered (root.tsx) so crawlers read its text. While the session is still loading (always the
// case on the server) the page renders with signedIn null, which keeps the business links invisible, so the
// sign-in link never flashes before the panel link.
export default function Page() {
  const { user, loading } = useUser();
  const view = resolveHomeView({ loading, user });

  return <HomePage signedIn={view === "loading" ? null : Boolean(user)} />;
}
