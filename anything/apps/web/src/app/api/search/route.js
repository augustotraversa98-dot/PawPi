import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { privacySchemaReady } from "@/app/api/utils/petPrivacy";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";

// GET /api/search?q=… — real Search across pets, owners, and provider businesses
// (ticket 2.25). Replaces the mobile mock discovery data.
//
// PUBLIC FIELDS ONLY, RLS-scoped:
//   • pets      — name/breed/handle/species match → public profile fields (pets are
//                 any-authed read). NEVER owner_user_id or any medical column.
//   • owners    — username/full_name match → username/full_name/avatar only (user_profiles
//                 carries no contact/auth data — that lives in auth_users), plus each owner's
//                 pets (id/name/avatar/species — the same public fields as a pet result) so the
//                 app can open the pet profile a tap on the owner is for. Any species (a cat
//                 like a dog): the pet profile screen is species-agnostic.
//   • providers — PUBLISHED only (status='published'), name match → public business fields,
//                 mirroring /providers/discover. Drafts never surface.
//
// Simple ILIKE matching with sane limits (no search engine). A short/empty query
// returns empty arrays (no "show everything" fallback). Session required.
const LIMIT = 12;
const MIN_Q = 2;

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const q = (searchParams.get("q") || "").trim();
    if (q.length < MIN_Q) {
      return Response.json({ pets: [], owners: [], providers: [] });
    }
    const pattern = `%${q}%`;

    // Pets — public profile fields only (no owner_user_id, no medical columns).
    // Moderation (T3): drop pets whose owner is blocked (either direction) or banned.
    // Private accounts (0192): a private owner's pet is still found by name or handle (so people can ask to follow it),
    // but never by breed or species, and those two are not returned unless the caller may see the dog.
    const privacyReady = await privacySchemaReady();

    // Pets, owners and providers have no data dependency on each other — run all three
    // round trips in parallel instead of one after another (this is the app's global
    // typeahead search, hit on every keystroke).
    const petsPromise = privacyReady
      ? sql`
          SELECT id, name, handle, avatar_url,
                 CASE WHEN app_can_view_pet(id) THEN species END AS species,
                 CASE WHEN app_can_view_pet(id) THEN breed END AS breed
          FROM pets
          WHERE (name ILIKE ${pattern}
             OR handle ILIKE ${pattern}
             OR ((breed ILIKE ${pattern} OR species ILIKE ${pattern}) AND app_can_view_pet(id)))
            AND NOT app_user_is_blocked(current_app_user_id(), owner_user_id)
            AND owner_user_id NOT IN (SELECT id FROM user_profiles WHERE banned_at IS NOT NULL)
            AND owner_user_id NOT IN (SELECT id FROM user_profiles WHERE is_demo)
          ORDER BY name ASC
          LIMIT ${LIMIT}
        `
      : sql`
          SELECT id, name, handle, avatar_url, species, breed
          FROM pets
          WHERE (name ILIKE ${pattern}
             OR breed ILIKE ${pattern}
             OR handle ILIKE ${pattern}
             OR species ILIKE ${pattern})
            AND NOT app_user_is_blocked(current_app_user_id(), owner_user_id)
            AND owner_user_id NOT IN (SELECT id FROM user_profiles WHERE banned_at IS NOT NULL)
            AND owner_user_id NOT IN (SELECT id FROM user_profiles WHERE is_demo)
          ORDER BY name ASC
          LIMIT ${LIMIT}
        `;

    // Owners — public identity fields only.
    // Moderation (T3): drop blocked (either direction) or banned users.
    const ownersPromise = sql`
      SELECT id, username, full_name, avatar_url
      FROM user_profiles
      WHERE (username ILIKE ${pattern}
         OR full_name ILIKE ${pattern})
        AND banned_at IS NULL
        AND is_demo IS NOT TRUE
        -- the anonymous "Former member" profiles that account deletion creates (0142) are not people to find or follow
        AND left(username, 14) <> 'former_member_'
        AND NOT app_user_is_blocked(current_app_user_id(), id)
      ORDER BY username ASC
      LIMIT ${LIMIT}
    `;

    // Providers — PUBLISHED businesses only, public fields (mirrors /discover).
    const providersPromise = sql`
      SELECT id, slug, name, provider_type, logo_url
      FROM providers
      WHERE status = 'published'
        AND name ILIKE ${pattern}
        -- Demo providers stay hidden; the owner's own testing accounts (0191 sees_test_data) also see the
        -- clearly-marked test businesses (external_source 'pawpi_test').
        AND (is_demo IS NOT TRUE OR (external_source = 'pawpi_test' AND EXISTS (SELECT 1 FROM user_profiles tv WHERE tv.id = current_app_user_id() AND tv.sees_test_data)))
      ORDER BY name ASC
      LIMIT ${LIMIT}
    `;

    const [pets, owners, providers] = await Promise.all([petsPromise, ownersPromise, providersPromise]);

    // Each owner's pets (public fields only), so tapping an owner opens their pet's profile
    // instead of a dead row. Owners above are already moderation-filtered (banned / blocked /
    // demo), so their pets are visible on the pet profile too. Oldest pet first = their "main" one.
    const ownerIds = owners.map((o) => o.id);
    const ownerPets = !ownerIds.length
      ? []
      : privacyReady
        ? await sql`
            SELECT id, name, avatar_url,
                   CASE WHEN app_can_view_pet(id) THEN species END AS species,
                   owner_user_id
            FROM pets
            WHERE owner_user_id = ANY(${ownerIds})
            ORDER BY created_at ASC, id ASC
          `
        : await sql`
            SELECT id, name, avatar_url, species, owner_user_id
            FROM pets
            WHERE owner_user_id = ANY(${ownerIds})
            ORDER BY created_at ASC, id ASC
          `;
    const ownersWithPets = owners.map((o) => ({
      ...o,
      pets: ownerPets
        .filter((p) => String(p.owner_user_id) === String(o.id))
        .slice(0, LIMIT)
        .map(({ owner_user_id: _owner, ...pet }) => pet),
    }));

    return Response.json({ pets, owners: ownersWithPets, providers });
  } catch (error) {
    console.error("[GET /api/search] Error:", error.message);
    return Response.json({ error: "Search failed" }, { status: 500 });
  }
}

// Rate limited (`search_query`) so the typeahead can't be scripted to enumerate accounts.
const wrappedGET = withRequestContext(withRateLimit("search_query", GET));
export { wrappedGET as GET };
