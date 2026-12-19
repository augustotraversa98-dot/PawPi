import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { safeNotify } from "@/app/api/utils/notify";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";
import { isBlockedBetween } from "@/app/api/utils/moderation";
import { petPrivacyFor } from "@/app/api/utils/petPrivacy";

// PRIVATE ACCOUNTS (0192): following a private owner's pet sends a follow request instead (pet_follow_requests); the
// owner accepts or declines it from the bell (/api/follow-requests). The answer then reads
// { following: false, requested: true, followersCount: null } (a non-follower does not get the private count). A
// DELETE also withdraws a pending request, and answers followersCount: null once the caller can no longer see the dog. The database refuses a direct follow onto a private owner's pet as well.

// Resolve the caller's user_profiles.id and verify they may follow AS followerPetId: its owner, or a family member of
// it (0161). Returns { error, status, code } on failure, or { userId, dogOwnerId } on success (dogOwnerId: family only).
async function resolveFollower(authUserId, followerPetId) {
  if (!followerPetId) {
    return { error: "followerPetId is required", status: 400 };
  }

  const userProfile = await sql`
    SELECT id FROM user_profiles
    WHERE auth_user_id = ${authUserId}
    LIMIT 1
  `;

  if (userProfile.length === 0) {
    return { error: "User profile not found", status: 404 };
  }

  const userId = userProfile[0].id;

  const ownedPet = await sql`
    SELECT id FROM pets
    WHERE id = ${followerPetId} AND owner_user_id = ${userId}
    LIMIT 1
  `;

  if (ownedPet.length > 0) return { userId };

  // The policy check covers a database without 0161: there the insert would fail and the delete would quietly remove
  // nothing, so family is refused up front.
  const familyPet = await sql`
    SELECT p.owner_user_id FROM pets p
    WHERE p.id = ${followerPetId}
      AND app_user_has_pet_family(p.id)
      AND EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'pet_follows' AND policyname = 'pet_follows_family_delete'
      )
    LIMIT 1
  `;

  if (familyPet.length === 0) {
    return { error: "Not allowed to act for this pet", status: 403, code: "follow_not_allowed" };
  }

  return { userId, dogOwnerId: familyPet[0].owner_user_id };
}

const refusal = ({ error, status, code }) => Response.json(code ? { error, code } : { error }, { status });

async function followersCountOf(followedPetId) {
  const rows = await sql`
    SELECT COUNT(*)::int as count
    FROM pet_follows
    WHERE followed_pet_id = ${followedPetId}
  `;
  return rows[0].count;
}

// Follow a pet ([id] = the pet being followed)
async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const followedPetId = params.id;
    const body = await request.json().catch(() => ({}));
    const { followerPetId } = body;

    const follower = await resolveFollower(session.user.id, followerPetId);
    if (follower.error) return refusal(follower);

    // Cannot follow yourself.
    if (String(followerPetId) === String(followedPetId)) {
      return Response.json(
        { error: "A pet cannot follow itself" },
        { status: 400 },
      );
    }

    // The followed pet must exist (owner_user_id = the notification recipient).
    const followedPet = await sql`
      SELECT id, owner_user_id FROM pets WHERE id = ${followedPetId} LIMIT 1
    `;

    if (followedPet.length === 0) {
      return Response.json({ error: "Pet not found" }, { status: 404 });
    }

    // A blocked pair (either direction) cannot follow each other — enforced on the API, not just in
    // the UI (flow audit F2-05). Generic copy: never reveals who blocked whom. For family, a block of
    // the dog's owner counts too: the follow is in that dog's name.
    // Perf (health-digest p95 4.72s on this route, 2026-12-19): the two block checks and the privacy
    // lookup are independent round trips (none depends on another's result) — run them together
    // instead of one after another.
    const targetOwnerId = followedPet[0].owner_user_id;
    const blockChecks = [isBlockedBetween(follower.userId, targetOwnerId)];
    if (follower.dogOwnerId) {
      blockChecks.push(isBlockedBetween(follower.dogOwnerId, targetOwnerId));
    }
    const [blockedResults, privacy] = await Promise.all([
      Promise.all(blockChecks),
      petPrivacyFor(followedPetId),
    ]);
    if (blockedResults.some(Boolean)) {
      return Response.json({ error: "You can't interact with this user" }, { status: 403 });
    }

    // Only the dog's OWNER skips the request (their own dogs following each other). Family of a private owner's dog ask like
    // anyone else: a direct follow from a co-carer's own dog would let that co-carer's other circle see the dog (0203).
    if (privacy.isPrivate && targetOwnerId !== follower.userId) {
      const already = await sql`
        SELECT 1 FROM pet_follows
        WHERE follower_pet_id = ${followerPetId} AND followed_pet_id = ${followedPetId}
        LIMIT 1
      `;
      if (already.length > 0) {
        return Response.json({ following: true, followersCount: await followersCountOf(followedPetId) });
      }
      const asked = await sql`
        INSERT INTO pet_follow_requests (requester_pet_id, target_pet_id, requester_user_id)
        VALUES (${followerPetId}, ${followedPetId}, ${follower.userId})
        ON CONFLICT (requester_pet_id, target_pet_id) DO NOTHING
        RETURNING id
      `;
      if (asked.length > 0) {
        // In the bell of the dog's owner; the requester's dog is the subject (a tap opens its profile).
        await safeNotify({
          recipient: targetOwnerId,
          actor: follower.userId,
          type: "follow_request",
          subjectRef: String(followerPetId),
          body: "asked to follow your pet",
        });
      }
      return Response.json({ following: false, requested: true, followersCount: null });
    }

    // Idempotent: a repeat follow is a no-op, not a duplicate. RETURNING tells us
    // whether a NEW follow happened, so we only notify on a genuine new follow.
    const inserted = await sql`
      INSERT INTO pet_follows (follower_pet_id, followed_pet_id)
      VALUES (${followerPetId}, ${followedPetId})
      ON CONFLICT (follower_pet_id, followed_pet_id) DO NOTHING
      RETURNING follower_pet_id
    `;

    if (inserted.length > 0) {
      // Notify the followed pet's owner (ticket 2.26). Fire-and-don't-block.
      await safeNotify({
        recipient: followedPet[0].owner_user_id,
        actor: follower.userId,
        type: "follow",
        // The FOLLOWER's dog: tapping "Luna started following your pet" opens Luna's profile. It used to
        // carry the followed (recipient's own) pet, so the tap opened the recipient's own dog.
        subjectRef: String(followerPetId),
        body: "started following your pet",
      });
    }

    const followersCount = await followersCountOf(followedPetId);

    return Response.json({ following: true, followersCount });
  } catch (error) {
    console.error("Error following pet:", error);
    return Response.json({ error: "Failed to follow pet" }, { status: 500 });
  }
}

// Unfollow a pet ([id] = the pet being unfollowed)
async function DELETE(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const followedPetId = params.id;
    const body = await request.json().catch(() => ({}));
    const { followerPetId } = body;

    const follower = await resolveFollower(session.user.id, followerPetId);
    if (follower.error) return refusal(follower);

    // Perf: the delete and the privacy lookup are independent — run together (see the POST handler).
    const [, privacy] = await Promise.all([
      sql`
        DELETE FROM pet_follows
        WHERE follower_pet_id = ${followerPetId}
          AND followed_pet_id = ${followedPetId}
      `,
      petPrivacyFor(followedPetId),
    ]);
    if (privacy.ready) {
      // Unfollowing also withdraws a pending request ("Requested" → tap → cancel).
      await sql`
        DELETE FROM pet_follow_requests
        WHERE requester_pet_id = ${followerPetId} AND target_pet_id = ${followedPetId}
      `;
      // Once out, a private dog's count is not theirs to see.
      const followersCount = privacy.canView ? await followersCountOf(followedPetId) : null;
      return Response.json({ following: false, followersCount });
    }

    const followersCount = await followersCountOf(followedPetId);

    return Response.json({ following: false, followersCount });
  } catch (error) {
    console.error("Error unfollowing pet:", error);
    return Response.json({ error: "Failed to unfollow pet" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
// PP3: the WRITE handlers are additionally wrapped with withRateLimit (utils/rateLimit)
// — a shared, DB-backed fixed-window counter. Reads are never limited.
const wrappedPOST = withRequestContext(withRateLimit("follow_toggle", POST));
const wrappedDELETE = withRequestContext(withRateLimit("follow_toggle", DELETE));
export { wrappedPOST as POST, wrappedDELETE as DELETE };
