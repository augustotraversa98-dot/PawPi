import { describe, it, expect, vi, beforeEach } from 'vitest';

// Route-level contract for the social pet-profile read. Any authed user may read
// any pet's profile. Session + DB mocked at the module boundary.
//
// Query order (T3 added the moderation guard at index 1; the daily-moments gate
// adds the viewer lookup — and, for ANOTHER owner's pet, the posted-today check):
//   0 pet lookup · 1 guard (banned/blocked) · 2 owner · 3 stats ·
//   [4 follow check — only with viewerPetId] · viewer lookup ·
//   (the viewer lookup also answers posted-today in the SAME statement) · posts
//   (posts is skipped entirely when the moments are locked).

import { GET } from './route';
import { auth } from '@/auth';
import sql from '@/app/api/utils/sql';

vi.mock('@/auth', () => ({ auth: vi.fn() }));
// Private accounts (0192) are proven on real Postgres (test/integration/private-accounts.integration.test.ts); here the
// privacy helpers answer as before that migration (every account public), so the mocked query order is unchanged.
vi.mock('@/app/api/utils/petPrivacy', () => ({
  privacySchemaReady: vi.fn(async () => false),
  petPrivacyFor: vi.fn(async () => ({ ready: false, isPrivate: false, canView: true, manages: false })),
  hasPendingFollowRequest: vi.fn(async () => false),
  lockedPetCard: (p) => ({ id: p.id, name: p.name, handle: p.handle ?? null, avatar_url: p.avatar_url ?? null }),
}));
vi.mock('@/app/api/utils/sql', () => ({ default: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: '9999999999' };

// petRows includes owner_user_id (stripped from the response by the route).
const PET_ROW = {
  id: 2,
  name: 'Rex',
  handle: 'rex',
  avatar_url: 'http://img/rex.png',
  species: 'dog',
  breed: 'Lab',
  age_years: 3,
  age_months: 4,
  birthday: '2022-01-15',
  gender: 'male',
  owner_user_id: 7,
};
// T3 moderation guard: owner not banned, caller not blocked → profile visible.
const GUARD_OK = { banned: false, blocked: false };
// Daily-moments gate fixtures. SESSION is auth id 42 → user_profiles.id 7, which owns
// PET_ROW (owner_user_id 7), so the default fixtures are the viewer's OWN pet (never gated).
const VIEWER_OWNS_PET = { id: 7, local_today: '2026-06-10' };
const OTHER_VIEWER = { id: 99, local_today: '2026-06-10' };
const OWNER_ROW = {
  id: 7,
  full_name: 'Pat Owner',
  username: 'pat',
  avatar_url: 'http://img/pat.png',
};
const STAT_ROW = {
  total_posts: 2,
  total_paws: 5,
  total_barks: 1,
  followers: 3,
  following: 4,
};
const POST_ROWS = [
  {
    id: 10,
    image_url: 'http://img/10.png',
    caption: 'hi',
    post_date: '2026-06-10',
    is_daily_update: true,
    paw_count: 5,
    bark_count: 1,
  },
];

const req = (qs = '') =>
  new Request(`http://localhost/api/pets/2/profile${qs}`);

// Join the tagged-template strings of the Nth sql call back into one string so
// we can assert on the SQL the route actually issued; values are everything
// interpolated after the strings. (Same pattern as posts/route.test.js.)
const queryText = (callIndex) => sql.mock.calls[callIndex][0].join('?');
const queryValues = (callIndex) => sql.mock.calls[callIndex].slice(1);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('GET /api/pets/[id]/profile', () => {
  it('returns pet + owner + stats + posts; isFollowing false without viewerPetId', async () => {
    auth.mockResolvedValue(SESSION);
    // 0 pet, 1 guard, 2 owner, 3 stats, 4 viewer, 5 posts (no viewerPetId -> follow check skipped)
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS);

    const res = await GET(req(), { params: { id: '2' } });

    expect(res.status).toBe(200);
    const body = await res.json();
    // owner_user_id is private plumbing — not surfaced.
    expect(body.pet).not.toHaveProperty('owner_user_id');
    expect(body.pet).not.toHaveProperty('notes');
    expect(body.pet.id).toBe(2);
    // Age model (docs/roadmap.md): the Dog Social Profile calculates age live
    // from birthday, so this route must select it — a prior version of this
    // route omitted birthday entirely, leaving the social profile unable to
    // ever show a calculated age.
    expect(body.pet.birthday).toBe('2022-01-15');
    expect(queryText(0).toLowerCase()).toContain('birthday');
    // Privacy: the owner is exposed as id + display name + avatar only — never the username.
    expect(body.owner).toEqual({ id: 7, full_name: 'Pat Owner', avatar_url: 'http://img/pat.png' });
    expect(body.owner.username).toBeUndefined();
    expect(body.stats).toEqual({
      totalPosts: 2,
      totalPaws: 5,
      totalBarks: 1,
      followers: 3,
      following: 4,
    });
    expect(body.isFollowing).toBe(false);
    expect(body.posts).toEqual(POST_ROWS);
  });

  it('?postId= on the grid page: focusPost is that row, no extra read', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS);
    const res = await GET(req('?postId=10'), { params: { id: '2' } });
    const body = await res.json();
    expect(body.focusPost).toEqual(POST_ROWS[0]);
    expect(sql).toHaveBeenCalledTimes(6);
  });

  it('?postId= beyond the grid page: reads that one post of THIS pet; null when gone', async () => {
    auth.mockResolvedValue(SESSION);
    const OLD = { ...POST_ROWS[0], id: 3 };
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS)
      .mockResolvedValueOnce([OLD]);
    let body = await (await GET(req('?postId=3'), { params: { id: '2' } })).json();
    expect(body.focusPost).toEqual(OLD);
    expect(queryText(6)).toContain('p.pet_id = ');
    expect(queryText(6)).toContain('hidden_at IS NULL');
    expect(queryValues(6)).toEqual([3, 2]);

    vi.clearAllMocks();
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS)
      .mockResolvedValueOnce([]);
    body = await (await GET(req('?postId=3'), { params: { id: '2' } })).json();
    expect(body.focusPost).toBeNull();
  });

  it('no ?postId=: no focusPost key', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS);
    const body = await (await GET(req(), { params: { id: '2' } })).json();
    expect(body).not.toHaveProperty('focusPost');
  });

  it('isFollowing flips true when viewerPetId follows the pet', async () => {
    auth.mockResolvedValue(SESSION);
    // 0 pet, 1 guard, 2 owner, 3 stats, 4 follow check (non-empty), 5 viewer, 6 posts
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([{ '?column?': 1 }])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS);

    const res = await GET(req('?viewerPetId=1'), { params: { id: '2' } });

    expect(res.status).toBe(200);
    expect((await res.json()).isFollowing).toBe(true);
  });

  it('returns empty posts[] and zeroed stats when there is nothing', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([
        { total_posts: 0, total_paws: 0, total_barks: 0, followers: 0, following: 0 },
      ])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce([]);

    const res = await GET(req(), { params: { id: '2' } });

    const body = await res.json();
    expect(body.posts).toEqual([]);
    expect(body.stats.totalPosts).toBe(0);
  });

  it('404 when the pet does not exist', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([]);

    const res = await GET(req(), { params: { id: '999' } });

    expect(res.status).toBe(404);
  });

  it('404 when the owner is banned or the caller is blocked (T3)', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([{ banned: false, blocked: true }]); // blocked → hidden

    const res = await GET(req(), { params: { id: '2' } });
    expect(res.status).toBe(404);
  });

  it('401 when anonymous, and never touches the DB', async () => {
    auth.mockResolvedValue(undefined);

    const res = await GET(req(), { params: { id: '2' } });

    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it('each stat counts the right rows, scoped to the target pet', async () => {
    auth.mockResolvedValue(SESSION);
    // 0 pet, 1 guard, 2 owner, 3 stats, 4 viewer, 5 posts (no viewerPetId)
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS);

    await GET(req(), { params: { id: '2' } });

    // The single stats query (call index 3) sources each stat from the right
    // table/column, all scoped to the target pet.
    const statsSql = queryText(3).toLowerCase();
    expect(statsSql).toContain('from posts where pet_id'); // daily posts
    expect(statsSql).toContain('post_paws'); // paws
    expect(statsSql).toContain('post_barks'); // barks
    expect(statsSql).toContain('followed_pet_id'); // followers
    expect(statsSql).toContain('follower_pet_id'); // following
    // No retired mutual-friendship stat.
    expect(statsSql).not.toContain('pet_friendship');
    // The resolved pet id (PET_ROW.id) is the only id bound into the stats query.
    expect(queryValues(3)).toEqual([2, 2, 2, 2, 2]);
  });

  it('resolves a handle to the right pet, then scopes by the resolved id', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PET_ROW]) // pet looked up by handle -> id 2
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS);

    const res = await GET(req(), { params: { id: 'rex' } });

    expect(res.status).toBe(200);
    // Lookup query filters by handle, binding the raw handle string.
    expect(queryText(0).toLowerCase()).toContain('where handle =');
    expect(queryValues(0)).toEqual(['rex']);
    // Downstream stats + moments bind the RESOLVED numeric id (2), never 'rex'.
    expect(queryValues(3)).toEqual([2, 2, 2, 2, 2]);
    expect(queryValues(5)).toContain(2);
    expect(queryValues(5)).not.toContain('rex');
  });

  it('tolerates a leading @ on a handle', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS);

    await GET(req(), { params: { id: '@rex' } });

    expect(queryText(0).toLowerCase()).toContain('where handle =');
    expect(queryValues(0)).toEqual(['rex']); // '@' stripped before binding
  });

  it('isolates one pet from another: only the resolved id is ever bound', async () => {
    auth.mockResolvedValue(SESSION);
    // Target pet A is id 2; pet B (id 99) must never leak into any query.
    sql
      .mockResolvedValueOnce([PET_ROW]) // id 2
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS);

    await GET(req(), { params: { id: '2' } });

    const everyBoundValue = sql.mock.calls.flatMap((call) => call.slice(1));
    expect(everyBoundValue).not.toContain(99);
    // Stats + moments are scoped strictly to pet 2.
    expect(queryValues(3)).toEqual([2, 2, 2, 2, 2]);
    expect(queryValues(5)).toContain(2);
  });

  it('paginates daily moments with explicit limit/offset', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS);

    await GET(req('?limit=2&offset=4'), { params: { id: '2' } });

    const postsSql = queryText(5).toLowerCase();
    expect(postsSql).toContain('limit');
    expect(postsSql).toContain('offset');
    // resolved pet id + limit + offset are bound.
    expect(queryValues(5)).toEqual([2, 2, 4]);
  });

  it('defaults the moments page to a grid-sized window (limit 24, offset 0)', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS);

    await GET(req(), { params: { id: '2' } });

    expect(queryValues(5)).toEqual([2, 24, 0]);
  });

  it('each moment carries created_at, so its byline can show how long ago it was posted (QA night N-01)', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS);

    await GET(req(), { params: { id: '2' } });

    expect(queryText(5).toLowerCase()).toMatch(/p\.created_at,/);
  });

  it('each moment carries its media kind + video columns, so a video moment shows its poster and plays (Judy, 2026-12-12)', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS)
      .mockResolvedValueOnce([]);

    await GET(req('?postId=3'), { params: { id: '2' } });

    for (const i of [5, 6]) {
      const q = queryText(i).toLowerCase();
      expect(q).toMatch(/p\.media_type,/);
      expect(q).toMatch(/p\.video_url,/);
      expect(q).toMatch(/p\.video_thumbnail_url,/);
    }
  });

  it('counts paws and barks only for the posts on the page, never by grouping every paw/bark in the app (health sweep 2026-12-11)', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PET_ROW])
      .mockResolvedValueOnce([GUARD_OK])
      .mockResolvedValueOnce([OWNER_ROW])
      .mockResolvedValueOnce([STAT_ROW])
      .mockResolvedValueOnce([VIEWER_OWNS_PET])
      .mockResolvedValueOnce(POST_ROWS);

    const res = await GET(req(), { params: { id: '2' } });
    expect(res.status).toBe(200);

    const postsSql = queryText(5).toLowerCase().replace(/\s+/g, ' ');
    expect(postsSql).not.toContain('group by');
    expect(postsSql).toContain('from post_paws pp where pp.post_id = p.id');
    expect(postsSql).toContain('from post_barks pb where pb.post_id = p.id');
    expect((await res.json()).posts[0]).toMatchObject({ paw_count: 5, bark_count: 1 });
  });

  // ── Daily-moments gate (server-enforced; a client-only hide can be bypassed) ──
  describe('daily-moments gate', () => {
    const seedHead = () =>
      sql
        .mockResolvedValueOnce([PET_ROW]) // owner_user_id 7
        .mockResolvedValueOnce([GUARD_OK])
        .mockResolvedValueOnce([OWNER_ROW])
        .mockResolvedValueOnce([STAT_ROW]);

    it("another owner's pet + viewer has NOT posted today: no moments in the response", async () => {
      auth.mockResolvedValue(SESSION);
      seedHead()
        .mockResolvedValueOnce([{ ...OTHER_VIEWER, posted_today: false }]); // 4 viewer + posted-today (user_profiles.id 99 ≠ owner 7)

      const res = await GET(req(), { params: { id: '2' } });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.momentsLocked).toBe(true);
      expect(body.posts).toEqual([]);
      // Header + stats + public info still come back…
      expect(body.pet.name).toBe('Rex');
      expect(body.owner.full_name).toBe('Pat Owner');
      expect(body.stats).toEqual({ totalPosts: 2, totalPaws: 5, totalBarks: 1, followers: 3, following: 4 });
      // …but the posts query is never even issued (no moment rows are read at all).
      expect(sql).toHaveBeenCalledTimes(5);
      const allSql = sql.mock.calls.map((_, i) => queryText(i).toLowerCase());
      expect(allSql.some((q) => q.includes('order by p.created_at'))).toBe(false);
    });

    it('the posted-today check is owner-scoped on user_profiles.id, never the auth id', async () => {
      auth.mockResolvedValue(SESSION); // auth id 42
      seedHead()
        .mockResolvedValueOnce([{ ...OTHER_VIEWER, posted_today: false }]);

      await GET(req(), { params: { id: '2' } });

      // ONE statement binds only the AUTH id (42) to find the profile…
      expect(queryText(4).toLowerCase()).toContain('auth_user_id');
      expect(queryValues(4)).toEqual([42]);
      // …and the posted-today check inside it is owner-scoped on the resolved user_profiles.id (up.id), never the auth id.
      expect(queryText(4).toLowerCase()).toContain('owner_user_id = up.id');
    });

    it("another owner's pet + viewer HAS posted today: moments are returned", async () => {
      auth.mockResolvedValue(SESSION);
      seedHead()
        .mockResolvedValueOnce([{ ...OTHER_VIEWER, posted_today: true }]) // posted today
        .mockResolvedValueOnce(POST_ROWS);

      const res = await GET(req(), { params: { id: '2' } });

      const body = await res.json();
      expect(body.momentsLocked).toBe(false);
      expect(body.posts).toEqual(POST_ROWS);
    });

    it("the viewer's OWN pet is never gated (the posted-today result is ignored)", async () => {
      auth.mockResolvedValue(SESSION);
      seedHead()
        .mockResolvedValueOnce([VIEWER_OWNS_PET])
        .mockResolvedValueOnce(POST_ROWS);

      const res = await GET(req(), { params: { id: '2' } });

      const body = await res.json();
      expect(body.momentsLocked).toBe(false);
      expect(body.posts).toEqual(POST_ROWS);
      expect(sql).toHaveBeenCalledTimes(6); // pet, guard, owner, stats, viewer, posts
    });

    it('a viewer with no user_profiles row yet has not posted: locked', async () => {
      auth.mockResolvedValue(SESSION);
      seedHead().mockResolvedValueOnce([]); // viewer lookup → no profile

      const res = await GET(req(), { params: { id: '2' } });

      const body = await res.json();
      expect(body.momentsLocked).toBe(true);
      expect(body.posts).toEqual([]);
    });

    it('does not widen the numeric surface: a locked response carries no new counts', async () => {
      auth.mockResolvedValue(SESSION);
      seedHead().mockResolvedValueOnce([OTHER_VIEWER]).mockResolvedValueOnce([]);

      const body = await (await GET(req(), { params: { id: '2' } })).json();

      expect(Object.keys(body).sort()).toEqual(
        // isPrivate / privateLocked are booleans about the account (0192), not counts.
        ['isFollowing', 'isPrivate', 'momentsLocked', 'owner', 'pet', 'posts', 'privateLocked', 'stats'],
      );
      expect(Object.keys(body.stats).sort()).toEqual(
        ['followers', 'following', 'totalBarks', 'totalPaws', 'totalPosts'],
      );
    });
  });

  // SPEED (health sweep 2026-12-12): this was the slowest route because each read waited for the one before it (one
  // cross-region round trip each). The independent reads now go out together; a regression back to one-at-a-time
  // would show up here as fewer statements issued while the first one of a wave is still pending.
  describe('round trips', () => {
    const deferred = () => {
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      return { promise, resolve };
    };
    const flush = () => new Promise((r) => setTimeout(r, 0));

    it('issues owner, stats, follow check and viewer lookup together, after the gates', async () => {
      auth.mockResolvedValue(SESSION);
      const pending = [];
      sql.mockReset(); // drop any queued answers so every statement below is one we hold open
      sql.mockImplementation(() => {
        const d = deferred();
        pending.push(d);
        return d.promise;
      });

      const done = GET(req('?viewerPetId=1'), { params: { id: '2' } });
      await flush();
      expect(sql).toHaveBeenCalledTimes(1); // pet lookup alone: everything else needs its id
      pending[0].resolve([PET_ROW]);
      await flush();
      expect(sql).toHaveBeenCalledTimes(2); // wave 1: the moderation guard (privacy helper is mocked)
      pending[1].resolve([GUARD_OK]);
      await flush();
      // wave 2: owner, stats, follow check and viewer lookup, all in flight before any of them answered
      expect(sql).toHaveBeenCalledTimes(6);
      expect(queryText(2)).toMatch(/FROM user_profiles/);
      expect(queryText(3)).toMatch(/total_posts/);
      expect(queryText(4)).toMatch(/FROM pet_follows/);
      expect(queryText(5)).toMatch(/posted_today/);
      pending[2].resolve([OWNER_ROW]);
      pending[3].resolve([STAT_ROW]);
      pending[4].resolve([{ '?column?': 1 }]);
      pending[5].resolve([VIEWER_OWNS_PET]);
      await flush();
      expect(sql).toHaveBeenCalledTimes(7); // posts
      pending[6].resolve(POST_ROWS);

      const body = await (await done).json();
      expect(body.isFollowing).toBe(true);
      expect(body.stats.totalPaws).toBe(5);
      expect(body.posts).toHaveLength(1);
    });

    it('a blocked viewer gets a 404 without the stats, owner or moments ever being read', async () => {
      auth.mockResolvedValue(SESSION);
      sql.mockReset();
      sql.mockResolvedValueOnce([PET_ROW]).mockResolvedValueOnce([{ banned: false, blocked: true }]);

      const res = await GET(req(), { params: { id: '2' } });

      expect(res.status).toBe(404);
      expect(sql).toHaveBeenCalledTimes(2);
    });
  });
});
