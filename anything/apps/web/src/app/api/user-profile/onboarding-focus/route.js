import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";

// PUT /api/user-profile/onboarding-focus — save the signed-in owner's answer to onboarding's "What's your focus?"
// step (migration 0170: user_profiles.onboarding_focus). Body: { focus: ["health", "tracking", ...] }.
//
// Only the four known keys are kept (deduplicated, in a fixed order). A choice with none of them is refused (400): a
// skipped step is simply never sent, so the column stays NULL — nothing is guessed. Scoped exactly like
// /user-profile/locale: the owner's own row, WHERE auth_user_id = the session's user (user_profiles is the
// RLS-exempt identity table, 0026). Degrades cleanly before 0170 is applied: undefined_column → 200, nothing saved.

const UNDEFINED_COLUMN = "42703";
const UNDEFINED_TABLE = "42P01";
export const FOCUS_KEYS = ["health", "tracking", "social", "training"];

export function normalizeFocus(value) {
  if (!Array.isArray(value)) return [];
  const picked = new Set(value.filter((v) => typeof v === "string").map((v) => v.trim().toLowerCase()));
  return FOCUS_KEYS.filter((k) => picked.has(k));
}

async function PUT(request) {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const focus = normalizeFocus(body?.focus);
  if (focus.length === 0) {
    return Response.json({ error: "Pick at least one focus option" }, { status: 400 });
  }

  try {
    const rows = await sql`
      UPDATE user_profiles
      SET onboarding_focus = ${focus}, updated_at = NOW()
      WHERE auth_user_id = ${session.user.id}
      RETURNING onboarding_focus
    `;
    if (rows.length === 0) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }
    return Response.json({ onboarding_focus: rows[0].onboarding_focus });
  } catch (error) {
    if (error?.code === UNDEFINED_COLUMN || error?.code === UNDEFINED_TABLE) {
      return Response.json({ onboarding_focus: null, note: "onboarding_focus not applied" });
    }
    console.error("Error updating onboarding_focus:", error);
    return Response.json({ error: "Failed to save focus" }, { status: 500 });
  }
}

const wrappedPUT = withRequestContext(PUT);
export { wrappedPUT as PUT };
