import { publicOwnerName } from "@/app/api/utils/ownerDisplay";
import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { getViewerDailyStatus } from "@/app/api/utils/dailyMomentsGate";
import { estimateColumnsOf, presentPublicPet } from "@/app/api/utils/petAge";
import { hasPendingFollowRequest, lockedPetCard, petPrivacyFor } from "@/app/api/utils/petPrivacy";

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

    // Pet identity. notes is deliberately NOT selected (private). No bio/location
    // columns exist in the schema, so they are omitted.
    const petRows = isNumericId
      ? await sql`
          SELECT id, name, handle, avatar_url, species, breed,
                 age_years, age_months, birthday, adoption_date, gender, owner_user_id,
                 to_jsonb(pets) AS _row
          FROM pets
          WHERE id = ${idParam}
          LIMIT 1
        `
      : await sql`
          SELECT id, name, handle, avatar_url, species, breed,
                 age_years, age_months, birthday, adoption_date, gender, owner_user_id,
                 to_jsonb(pets) AS _row
          FROM pets
          WHERE handle = ${handle}
          LIMIT 1
        `;

    if (petRows.length === 0) {
      return Response.json({ error: "Pet not found" }, { status: 404 });
    }

    // `_row` only supplies the age estimate columns; it holds private columns and never leaves this function.
    const { owner_user_id, _row, ...columns } = petRows[0];
    // Everyone gets the computed age only, never the date an estimate was given.
    const pet = presentPublicPet({ ...columns, ...estimateColumnsOf(_row) });
    const petId = pet.id;

    // SPEED (health sweep 2026-12-12: this was the slowest route): the reads below are independent of each other, so
    // they go out together in two waves instead of one cross-region round trip each. Statements on the request
    // transaction are pipelined by porsager, so a wave costs about one round trip. The gates still decide before
    // anything is returned: wave 1 is only the gates (moderation + privacy), so a hidden or private profile triggers
    // no stats, owner or moments reads at all.
    //
    // Moderation (T3): a banned owner's, or a blocked user's (either direction), pet
    // profile is invisible — 404 like a missing pet (don't leak that it exists).
    const [guardRows, privacy] = await Promise.all([
      sql`
        SELECT (banned_at IS NOT NULL) AS banned,
               app_user_is_blocked(current_app_user_id(), ${owner_user_id}) AS blocked
        FROM user_profiles WHERE id = ${owner_user_id} LIMIT 1
      `,
      petPrivacyFor(pet.id),
    ]);
    if (guardRows.length === 0 || guardRows[0].banned || guardRows[0].blocked) {
      return Response.json({ error: "Pet not found" }, { status: 404 });
    }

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

    // Wave 2: owner, stats, the follow check and the daily-moments gate, all at once.
    const [ownerRows, statRows, followRows, viewer] = await Promise.all([
      // Owner (via pets.owner_user_id = user_profiles.id).
      sql`
        SELECT id, full_name, avatar_url
        FROM user_profiles
        WHERE id = ${owner_user_id}
        LIMIT 1
      `,
      // Aggregate stats. Zero when there's nothing — no fabricated counts.
      sql`
        SELECT
          (SELECT COUNT(*)::int FROM posts WHERE pet_id = ${petId}) AS total_posts,
          (SELECT COUNT(*)::int FROM post_paws pp
             JOIN posts po ON po.id = pp.post_id
            WHERE po.pet_id = ${petId}) AS total_paws,
          (SELECT COUNT(*)::int FROM post_barks pb
             JOIN posts po ON po.id = pb.post_id
            WHERE po.pet_id = ${petId}) AS total_barks,
          (SELECT COUNT(*)::int FROM pet_follows WHERE followed_pet_id = ${petId}) AS followers,
          (SELECT COUNT(*)::int FROM pet_follows WHERE follower_pet_id = ${petId}) AS following
      `,
      // Does the viewer's pet follow this pet?
      viewerPetId
        ? sql`
            SELECT 1 FROM pet_follows
            WHERE follower_pet_id = ${viewerPetId}
              AND followed_pet_id = ${petId}
            LIMIT 1
          `
        : null,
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
    // PRIVACY (QA 2026-10-16 bug 04): expose only the real display name + avatar — never the
    // username, which for older accounts was derived from the e-mail local-part.
    const owner = ownerRows[0]
      ? {
          id: ownerRows[0].id,
          full_name: publicOwnerName(ownerRows[0]),
          avatar_url: ownerRows[0].avatar_url,
        }
      : null;

    const s = statRows[0];
    const stats = {
      totalPosts: s.total_posts,
      totalPaws: s.total_paws,
      totalBarks: s.total_barks,
      followers: s.followers,
      following: s.following,
    };

    const isFollowing = (followRows?.length ?? 0) > 0;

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
        (SELECT COUNT(*) FROM post_barks pb WHERE pb.post_id = p.id)::int AS bark_count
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
            (SELECT COUNT(*) FROM post_barks pb WHERE pb.post_id = p.id)::int AS bark_count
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
const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
