import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";

/**
 * GET /api/posts/[id]
 *
 * Where a post lives: `{ post: { id, pet_id } }`. A notification about a post (a paw, a bark, the welcome paw) carries
 * only the post id; the app uses this to open that dog's profile with the post open. What the profile then shows is
 * decided by the profile read (private account, daily-moments lock), so nothing of the post itself is returned here.
 * 404 when the post was deleted, was hidden by moderation, or its author is blocked either way.
 */
async function GET(request, { params }) {
  try {
    const postId = parseInt(params?.id ?? "", 10);
    if (!Number.isInteger(postId)) {
      return Response.json({ error: "Invalid post id" }, { status: 400 });
    }
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const rows = await sql`
      SELECT p.id, p.pet_id
      FROM posts p
      WHERE p.id = ${postId}
        AND p.hidden_at IS NULL
        AND NOT app_user_is_blocked(current_app_user_id(), p.user_id)
      LIMIT 1
    `;
    if (rows.length === 0) {
      return Response.json({ error: "Post not found" }, { status: 404 });
    }
    return Response.json({ post: { id: rows[0].id, pet_id: rows[0].pet_id } });
  } catch (error) {
    console.error("[GET /api/posts/[id]] ERROR:", error.message);
    return Response.json({ error: "Failed to load post" }, { status: 500 });
  }
}

/**
 * DELETE /api/posts/[id]
 *
 * Delete the caller's OWN post (ticket 2.36), or — for the owner of a dog — any
 * DAILY MOMENT of that dog (a household member's included). RLS enforces both at the
 * DB level: `posts_author_all` (author) and `posts_pet_owner_delete_moment` (0145;
 * until it is applied the database allows the author only and this answers 404).
 *
 * Hard delete — `posts` has no `deleted_at` column, and `post_paws` / `post_barks`
 * are `ON DELETE CASCADE`, so a delete cleans up its reactions. Deleting TODAY's
 * daily update also frees the `(pet_id, post_date) WHERE is_daily_update` unique
 * slot, so `owner-posted-today` flips back to false and the BeReal composer
 * reopens for a re-upload — no extra bookkeeping needed.
 */
async function DELETE(request, { params }) {
  try {
    const postId = parseInt(params?.id ?? "", 10);
    if (!Number.isInteger(postId)) {
      return Response.json({ error: "Invalid post id" }, { status: 400 });
    }

    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userProfile = await sql`
      SELECT id FROM user_profiles
      WHERE auth_user_id = ${session.user.id}
      LIMIT 1
    `;
    if (userProfile.length === 0) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }
    const userId = userProfile[0].id;

    // Returns the row only if it existed AND the caller may remove it: their own post, or a daily moment of a dog
    // they own.
    const deleted = await sql`
      DELETE FROM posts
      WHERE id = ${postId}
        AND (user_id = ${userId} OR (is_daily_update = true AND app_owns_pet(pet_id)))
      RETURNING id, is_daily_update, post_date
    `;

    if (deleted.length === 0) {
      // Either the post doesn't exist or it isn't the caller's — don't leak which.
      return Response.json(
        { error: "Post not found or not yours" },
        { status: 404 },
      );
    }

    return Response.json({ success: true, deleted: deleted[0] });
  } catch (error) {
    console.error("[DELETE /api/posts/[id]] ERROR:", error.message);
    return Response.json({ error: "Failed to delete post" }, { status: 500 });
  }
}

// Captions longer than this are rejected (ticket 2.65).
const MAX_CAPTION_LENGTH = 2000;

/**
 * PATCH /api/posts/[id]
 *
 * Edit the TEXT/caption of the caller's OWN post (ticket 2.65) — e.g. to fix a
 * typo. ONLY the caption is mutable here: the photo, daily-update flag, post_date
 * (the BeReal daily lock + unique daily slot) and every other field are left
 * untouched, so the daily mechanics are unaffected. Owner-only: the update is
 * matched on BOTH id and `user_id = <caller's user_profiles.id>` (RLS
 * `posts_author_all` enforces the same at the DB level as defence-in-depth), so
 * you can never edit someone else's post. Stamps `updated_at`.
 */
async function PATCH(request, { params }) {
  try {
    const postId = parseInt(params?.id ?? "", 10);
    if (!Number.isInteger(postId)) {
      return Response.json({ error: "Invalid post id" }, { status: 400 });
    }

    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    // Only the caption is editable; any other fields in the body are ignored.
    const caption = body?.caption;
    if (typeof caption !== "string") {
      return Response.json(
        { error: "caption (string) is required" },
        { status: 400 },
      );
    }
    if (caption.length > MAX_CAPTION_LENGTH) {
      return Response.json(
        { error: `caption must be ${MAX_CAPTION_LENGTH} characters or fewer` },
        { status: 400 },
      );
    }

    const userProfile = await sql`
      SELECT id FROM user_profiles
      WHERE auth_user_id = ${session.user.id}
      LIMIT 1
    `;
    if (userProfile.length === 0) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }
    const userId = userProfile[0].id;

    // Owner-scoped update: returns the row only if it existed AND belonged to me.
    // Only `caption` (+ `updated_at`) is written — never the photo or daily fields.
    const updated = await sql`
      UPDATE posts
      SET caption = ${caption}, updated_at = now()
      WHERE id = ${postId} AND user_id = ${userId}
      RETURNING id, caption, updated_at
    `;

    if (updated.length === 0) {
      // Either the post doesn't exist or it isn't the caller's — don't leak which.
      return Response.json(
        { error: "Post not found or not yours" },
        { status: 404 },
      );
    }

    return Response.json({ success: true, post: updated[0] });
  } catch (error) {
    console.error("[PATCH /api/posts/[id]] ERROR:", error.message);
    return Response.json({ error: "Failed to update post" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrapper (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedDELETE = withRequestContext(DELETE);
const wrappedPATCH = withRequestContext(PATCH);
export { wrappedGET as GET, wrappedDELETE as DELETE, wrappedPATCH as PATCH };
