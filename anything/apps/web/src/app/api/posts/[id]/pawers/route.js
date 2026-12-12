import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";

// Who pawed (liked) a post: a long press on the "patitas" count opens this list (Tats, 2026-12-12).
// post_paws stores the person, not a pet, so each row shows that person's first pet (the same pet identity a bark
// shows), and falls back to the person's own name when they have no pet. Hidden posts 404; pawers the viewer has
// blocked (or who blocked the viewer) are left out, the same rule as barks.
const MAX_PAWERS = 200;

async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const postId = params.id;
    const post = await sql`
      SELECT id FROM posts WHERE id = ${postId} AND hidden_at IS NULL LIMIT 1
    `;
    if (post.length === 0) {
      return Response.json({ error: "Post not found" }, { status: 404 });
    }

    const pawers = await sql`
      SELECT
        pp.user_id,
        pp.created_at,
        NULLIF(BTRIM(up.full_name), '') AS username,
        up.avatar_url,
        pet.id AS pet_id,
        pet.handle AS pet_handle,
        pet.name AS pet_name,
        pet.avatar_url AS pet_avatar_url,
        pet.species AS pet_species
      FROM post_paws pp
      INNER JOIN user_profiles up ON up.id = pp.user_id
      LEFT JOIN LATERAL (
        SELECT id, handle, name, avatar_url, species
        FROM pets
        WHERE owner_user_id = pp.user_id
        ORDER BY created_at ASC, id ASC
        LIMIT 1
      ) pet ON true
      WHERE pp.post_id = ${postId}
        AND NOT app_user_is_blocked(current_app_user_id(), pp.user_id)
      ORDER BY pp.created_at DESC
      LIMIT ${MAX_PAWERS}
    `;

    return Response.json({ pawers });
  } catch (error) {
    console.error("Error fetching pawers:", error);
    return Response.json({ error: "Failed to fetch pawers" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
