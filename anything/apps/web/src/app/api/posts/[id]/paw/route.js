import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { safeNotify } from "@/app/api/utils/notify";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";
import { profileRowsFor } from "@/app/api/utils/currentUser";

// Add a paw to a post
async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const authUserId = session.user.id;
    const postId = params.id;

    // Get user profile (already resolved by withRequestContext: no extra round trip)
    const userProfile = await profileRowsFor(authUserId);

    if (userProfile.length === 0) {
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }

    const userId = userProfile[0].id;

    // One round trip for: the post (user_id = the owner, the notification recipient), whether the pair is
    // blocked in either direction (flow audit F2-05; same rule as isBlockedBetween: never for yourself),
    // and whether the caller already pawed it. These were three sequential cross-region round trips
    // (~170 ms each) on every paw tap (health sweep 2026-12-12).
    const post = await sql`
      SELECT p.id, p.user_id,
             (p.user_id <> ${userId} AND app_user_is_blocked(${userId}, p.user_id)) AS blocked,
             EXISTS (
               SELECT 1 FROM post_paws pp
               WHERE pp.post_id = p.id AND pp.user_id = ${userId}
             ) AS already_pawed
      FROM posts p
      WHERE p.id = ${postId} AND p.hidden_at IS NULL
      LIMIT 1
    `;

    if (post.length === 0) {
      return Response.json({ error: "Post not found" }, { status: 404 });
    }

    if (post[0].blocked === true) {
      return Response.json({ error: "You can't interact with this user" }, { status: 403 });
    }

    if (post[0].already_pawed === true) {
      return Response.json({ message: "Already pawed" }, { status: 200 });
    }

    // Add paw. (AUDIT A-26) ON CONFLICT DO NOTHING on the (post_id, user_id)
    // unique (0004) makes a double-tap idempotent — two concurrent taps both
    // passed the existence check above and the second INSERT raised 23505 → 500
    // + a UI flicker. The count read below reflects the single row either way.
    const inserted = await sql`
      INSERT INTO post_paws (post_id, user_id)
      VALUES (${postId}, ${userId})
      ON CONFLICT (post_id, user_id) DO NOTHING
      RETURNING id
    `;

    // Get new paw count
    const pawCount = await sql`
      SELECT COUNT(*)::int as count
      FROM post_paws
      WHERE post_id = ${postId}
    `;

    // Notify the post's owner (ticket 2.26) ONLY when this request actually created the paw: two
    // concurrent taps both pass the existence check, one inserts and the other no-ops, and both used to
    // notify (flow audit F2-08). Fire-and-don't-block; never self-notify.
    if (inserted.length > 0) {
      await safeNotify({
        recipient: post[0].user_id,
        actor: userId,
        type: "paw",
        subjectRef: String(postId),
        body: "pawed your post",
      });
    }

    return Response.json({
      success: true,
      paw_count: pawCount[0].count,
    });
  } catch (error) {
    console.error("Error adding paw:", error);
    return Response.json({ error: "Failed to add paw" }, { status: 500 });
  }
}

// Remove a paw from a post
async function DELETE(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const authUserId = session.user.id;
    const postId = params.id;

    // Get user profile (already resolved by withRequestContext: no extra round trip)
    const userProfile = await profileRowsFor(authUserId);

    if (userProfile.length === 0) {
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }

    const userId = userProfile[0].id;

    // Remove paw
    await sql`
      DELETE FROM post_paws 
      WHERE post_id = ${postId} AND user_id = ${userId}
    `;

    // Get new paw count
    const pawCount = await sql`
      SELECT COUNT(*)::int as count 
      FROM post_paws 
      WHERE post_id = ${postId}
    `;

    return Response.json({
      success: true,
      paw_count: pawCount[0].count,
    });
  } catch (error) {
    console.error("Error removing paw:", error);
    return Response.json({ error: "Failed to remove paw" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
// PP3: the WRITE handlers are additionally wrapped with withRateLimit (utils/rateLimit)
// — a shared, DB-backed fixed-window counter. Reads are never limited.
const wrappedPOST = withRequestContext(withRateLimit("paw_toggle", POST));
const wrappedDELETE = withRequestContext(withRateLimit("paw_toggle", DELETE));
export { wrappedPOST as POST, wrappedDELETE as DELETE };
