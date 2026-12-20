import { publicOwnerName } from "@/app/api/utils/ownerDisplay";
import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { getViewerDailyStatus } from "@/app/api/utils/dailyMomentsGate";
import { estimateColumnsOf, presentPublicPet } from "@/app/api/utils/petAge";
import {
  hasPendingFollowRequest,
  lockedPetCard,
  petPrivacyFor,
  privacySchemaReady,
} from "@/app/api/utils/petPrivacy";

// Public-within-the-app pet profile: any authed user may read any pet's
// profile (it's social — no owner restriction), EXCEPT the Daily moments grid:
// another owner's moments are withheld (posts: [], momentsLocked: true) until the
// viewer has posted their own daily moment today — the same unlock the Feed uses
// (utils/dailyMomentsGate.js). The viewer's own pets are never gated. The [id]
// segment is a real pet_id OR a pet handle. Optional ?viewerPetId=NN drives the isFollowing flag
// for the viewer's own pet; ?limit / ?offset paginate the daily-moments grid.
//
// PRIVATE ACCOUNTS (0192): when the pet's owner is private and the viewer may not see it (not the owner, family,
// caregiver, an accepted follower or an admin), only the name, handle and photo come back: no species, breed, age or
// dates, no counts, no followers / following and no moments (`privateLocked: true`, `followRequested` when the viewer's
// pet already asked). The database withholds the moments and follows on its own too (RLS through app_can_view_pet).
async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const viewerPetId = searchParams.get("viewerPetId");

    // Daily-moments page window. Mirrors /api/posts limit/offset; clamped so a
    // bad/absent value falls back to a grid-sized page rather than NaN.
    const limit = Math.min(
      Math.max(parseInt(searchParams.get("limit") || "24", 10) || 24, 1),
      60,
    );
    const offset = Math.max(parseInt(searchParams.get("offset") || "0", 10) || 0, 0);

    // Resolve the target pet by id OR handle. A purely-numeric segment is a
    // pet_id; anything else is a handle (a leading '@' is tolerated — clients
    // pass @rex). Every stat/moment below scopes by the RESOLVED numeric id, so
    // a handle never reaches the aggregate queries and cross-pet isolation holds.
    const idParam = String(params.id ?? "");
    const isNumericId = /^\d+$/.test(idParam);
    const handle = idParam.replace(/^@/, "");

    // SPEED (Dec 2026, "@judy took a few extra seconds"): this route is the most used slow one, at about 2 s. Database
    // time is a few ms; the rest is round trips to sa-east-1. porsager sends a parameterised statement that the
    // connection has not prepared yet as Parse+Describe, WAITS, then Bind+Execute, and such statements never overlap
    // even inside a Promise.all (docs/perf-audit-2026-10-23.md §6.1). So the fix is fewer statements, not more
    // parallelism: the pet, its owner's moderation state and (once 0192 is applied) the privacy answer are ONE
    // statement; owner, stats and the follow check are ONE statement. The order of the gates is unchanged: a hidden
    // or private profile still triggers no stats, owner or moments reads at all.
    //
    // Pet identity. notes is deliberately NOT selected (private — allergies/medical conditions the owner never
    // intends to share); description is the owner's own public "about" bio and IS selected. Moderation (T3): a
    // banned owner's, or a blocked user's (either direction), pet profile is invisible: 404 like a missing pet
    // (don't leak that it exists).
    const privacyInline = await privacySchemaReady(); // cached for the life of the process once true
    const byId = isNumericId ? idParam : null;
    const byHandle = isNumericId ? null : handle;
    const petRows = privacyInline
      ? await sql`
          SELECT p.id, p.name, p.handle, p.avatar_url, p.species, p.breed, p.description,
                 p.age_years, p.age_months, p.birthday, p.adoption_date, p.gender, p.owner_user_id,
                 to_jsonb(p) AS _row,
                 (up.id IS NOT NULL) AS _owner_exists,
                 (up.banned_at IS NOT NULL) AS _banned,
                 app_user_is_blocked(current_app_user_id(), p.owner_user_id) AS _blocked,
                 app_pet_owner_private(p.id) AS _is_private,
                 app_can_view_pet(p.id) AS _can_view
          FROM pets p
          LEFT JOIN user_profiles up ON up.id = p.owner_user_id
          WHERE p.id = ${byId} OR p.handle = ${byHandle}
          LIMIT 1
        `
      : await sql`
          SELECT p.id, p.name, p.handle, p.avatar_url, p.species, p.breed, p.description,
                 p.age_years, p.age_months, p.birthday, p.adoption_date, p.gender, p.owner_user_id,
                 to_jsonb(p) AS _row,
                 (up.id IS NOT NULL) AS _owner_exists,
                 (up.banned_at IS NOT NULL) AS _banned,
                 app_user_is_blocked(current_app_user_id(), p.owner_user_id) AS _blocked
          FROM pets p
          LEFT JOIN user_profiles up ON up.id = p.owner_user_id
          WHERE p.id = ${byId} OR p.handle = ${byHandle}
          LIMIT 1
        `;

    if (petRows.length === 0) {
      return Response.json({ error: "Pet not found" }, { status: 404 });
    }

    // `_row` only supplies the age estimate columns; it holds private columns and never leaves this function. The
    // other `_` columns are the gates' answers, never returned either.
    const {
      owner_user_id,
      _row,
      _owner_exists,
      _banned,
      _blocked,
      _is_private,
      _can_view,
      ...columns
    } = petRows[0];
    if (_owner_exists === false || _banned || _blocked) {
      return Response.json({ error: "Pet not found" }, { status: 404 });
    }
    // Everyone gets the computed age only, never the date an estimate was given.
    const pet = presentPublicPet({ ...columns, ...estimateColumnsOf(_row) });
    const petId = pet.id;

    // Before 0192 is applied the helper answers "public" without a query (utils/petPrivacy.js).
    const privacy = privacyInline
      ? { ready: true, isPrivate: _is_private === true, canView: _can_view === true }
      : await petPrivacyFor(pet.id);

    if (!privacy.canView) {
      const ownerCard = await sql`
        SELECT id, full_name, avatar_url FROM user_profiles WHERE id = ${owner_user_id} LIMIT 1
      `;
      return Response.json({
        pet: lockedPetCard(pet),
        owner: ownerCard[0]
          ? { id: ownerCard[0].id, full_name: publicOwnerName(ownerCard[0]), avatar_url: ownerCard[0].avatar_url }
          : null,
        stats: null,
        isFollowing: false,
        followRequested: await hasPendingFollowRequest(viewerPetId, pet.id),
        posts: [],
        momentsLocked: false,
        isPrivate: true,
        privateLocked: true,
      });
    }
    const isPrivate = privacy.isPrivate;

    // Owner + stats + the follow check in ONE statement, and the daily-moments gate beside it.
    const [headRows, viewer] = await Promise.all([
      sql`
        SELECT
          -- Owner (via pets.owner_user_id = user_profiles.id).
          up.id AS owner_id,
          up.full_name AS owner_full_name,
          up.avatar_url AS owner_avatar_url,
          -- Aggregate stats. Zero when there's nothing — no fabricated counts.
          (SELECT COUNT(*)::int FROM posts WHERE pet_id = ${petId}) AS total_posts,
          (SELECT COUNT(*)::int FROM post_paws pp
             JOIN posts po ON po.id = pp.post_id
            WHERE po.pet_id = ${petId}) AS total_paws,
          (SELECT COUNT(*)::int FROM post_barks pb
             JOIN posts po ON po.id = pb.post_id
            WHERE po.pet_id = ${petId}) AS total_barks,
          (SELECT COUNT(*)::int FROM pet_follows WHERE followed_pet_id = ${petId}) AS followers,
          (SELECT COUNT(*)::int FROM pet_follows WHERE follower_pet_id = ${petId}) AS following,
          -- Does the viewer's pet follow this pet? (false without ?viewerPetId)
          EXISTS (
            SELECT 1 FROM pet_follows
            WHERE follower_pet_id = ${viewerPetId || null}
              AND followed_pet_id = ${petId}
          ) AS is_following
        FROM (SELECT 1) one
        LEFT JOIN user_profiles up ON up.id = ${owner_user_id}
      `,
      // Daily-moments gate. Viewing ANOTHER owner's pet requires that the viewer has posted
      // their own daily moment today (any of their pets); the viewer's own pets are never
      // gated. Enforced here, not just in the UI, so the moments can't be fetched around the
      // lock. When locked we return no rows and no new counts — the only numbers are the
      // existing public `stats` above.
      getViewerDailyStatus(session.user.id, {
        targetOwnerId: owner_user_id,
        // A family/caregiver on THIS dog is part of its household, not a stranger: never lock them out of it.
        targetPetId: pet.id,
      }),
    ]);
    const head = headRows[0] ?? {};
    const ownerRows = head.owner_id != null
      ? [{ id: head.owner_id, full_name: head.owner_full_name, avatar_url: head.owner_avatar_url }]
      : [];
    // PRIVACY (QA 2026-10-16 bug 04): expose only the real display name + avatar — never the
    // username, which for older accounts was derived from the e-mail local-part.
    const owner = ownerRows[0]
      ? {
          id: ownerRows[0].id,
          full_name: publicOwnerName(ownerRows[0]),
          avatar_url: ownerRows[0].avatar_url,
        }
      : null;

    const stats = {
      totalPosts: head.total_posts ?? 0,
      totalPaws: head.total_paws ?? 0,
      totalBarks: head.total_barks ?? 0,
      followers: head.followers ?? 0,
      following: head.following ?? 0,
    };

    const isFollowing = head.is_following === true;

    const momentsLocked = !viewer?.isOwner && !viewer?.hasPostedToday;
    if (momentsLocked) {
      return Response.json({
        pet,
        owner,
        stats,
        isFollowing,
        posts: [],
        momentsLocked: true,
        isPrivate,
        privateLocked: false,
      });
    }

    // Daily-moments grid: this pet's posts, newest first. Empty array when none.
    const posts = await sql`
      SELECT
        p.id,
        p.image_url,
        -- A video moment has no image_url: without these the grid tile was blank and the detail had no video (Judy, 2026-12-12).
        p.media_type,
        p.video_url,
        p.video_thumbnail_url,
        p.caption,
        p.post_date,
        -- The moment's byline shows how long ago it was posted (QA night N-01: it read "by Alex Rivera ·" with no time).
        p.created_at,
        p.is_daily_update,
        -- Counted per post on the page (index lookups on post_id), never by grouping every paw/bark in the app
        -- first: that whole-table aggregate grew with all engagement and made this one of the slowest reads.
        (SELECT COUNT(*) FROM post_paws pp WHERE pp.post_id = p.id)::int AS paw_count,
        (SELECT COUNT(*) FROM post_barks pb WHERE pb.post_id = p.id)::int AS bark_count,
        EXISTS (
          SELECT 1 FROM post_paws mine
          WHERE mine.post_id = p.id AND mine.user_id = current_app_user_id()
        ) AS user_has_pawed
      FROM posts p
      WHERE p.pet_id = ${petId}
        AND p.hidden_at IS NULL
      ORDER BY p.created_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;

    // ?postId= — a notification opens this profile on one post (a paw, a bark, the welcome paw). The grid page above
    // may not reach it (an older post), so that one post comes along as `focusPost`, read under the same rules as the
    // grid (this pet's, not hidden, and only past the private-account and daily-moments gates above). null = gone.
    const focusPostId = parseInt(searchParams.get("postId") ?? "", 10);
    let focusPost;
    if (Number.isInteger(focusPostId)) {
      focusPost = posts.find((p) => Number(p.id) === focusPostId) ?? null;
      if (!focusPost) {
        const rows = await sql`
          SELECT
            p.id,
            p.image_url,
            p.media_type,
            p.video_url,
            p.video_thumbnail_url,
            p.caption,
            p.post_date,
            p.created_at,
            p.is_daily_update,
            (SELECT COUNT(*) FROM post_paws pp WHERE pp.post_id = p.id)::int AS paw_count,
            (SELECT COUNT(*) FROM post_barks pb WHERE pb.post_id = p.id)::int AS bark_count,
            EXISTS (
              SELECT 1 FROM post_paws mine
              WHERE mine.post_id = p.id AND mine.user_id = current_app_user_id()
            ) AS user_has_pawed
          FROM posts p
          WHERE p.id = ${focusPostId}
            AND p.pet_id = ${petId}
            AND p.hidden_at IS NULL
          LIMIT 1
        `;
        focusPost = rows[0] ?? null;
      }
    }

    return Response.json({
      pet,
      owner,
      stats,
      isFollowing,
      posts,
      momentsLocked: false,
      isPrivate,
      privateLocked: false,
      ...(focusPost !== undefined ? { focusPost } : {}),
    });
  } catch (error) {
    console.error("Error fetching pet profile:", error);
    return Response.json(
      { error: "Failed to fetch pet profile" },
      { status: 500 },
    );
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
// Read-only: answer without waiting for COMMIT's round trip (utils/singleFlightTx.js; skipped automatically if a write ran).
const wrappedGET = withRequestContext(GET, { deferCommit: true });
export { wrappedGET as GET };
