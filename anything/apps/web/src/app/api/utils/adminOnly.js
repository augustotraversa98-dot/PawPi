import sql from "./sql";
import { auth } from "@/auth";
import { resolveUserId } from "./currentUser";

// The admin check every read-only console endpoint starts with: 401 without a session, 403 for anyone app_is_admin()
// does not accept. Returns that Response, or null when the caller is an admin. Run inside withRequestContext (the
// identity GUC app_is_admin() reads is set there).
export async function adminOnly() {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = await resolveUserId(session.user.id);
  if (!userId) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  const [{ is_admin }] = await sql`SELECT app_is_admin() AS is_admin`;
  if (!is_admin) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  return null;
}

// True when a function from a hand-applied migration is in this database yet (`signature` like 'public.f(text)').
export async function functionExists(signature) {
  const [{ ready }] = await sql`SELECT to_regprocedure(${signature}) IS NOT NULL AS ready`;
  return ready === true;
}
