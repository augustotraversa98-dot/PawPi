import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Route-level contract for the Following + Suggested feed (/api/posts GET).
// Session + DB are mocked at the module boundary — no live DB. sql is a tagged
// template; each `await sql\`...\`` consumes one mockResolvedValueOnce in order.
//
// pet_follows columns are follower_pet_id / followed_pet_id (migration 0012).
// "Public" here means all pets minus followed + own — there is no visibility
// column on pets yet.

import { GET, POST, mergeFeed, mergeFollowingByRecency } from './route';
import { auth } from '@/auth';
import sql from '@/app/api/utils/sql';

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/app/api/utils/sql', () => ({ default: vi.fn(), getActiveTx: () => null }));

// Minimal enriched post rows — only the fields these tests assert on. The route
// passes whole rows through untouched, so a partial shape is enough.
// mergeFeed sorts by feed_sort_at (falling back to created_at), so a post needs
// a timestamp to take part in the recency interleave.
const post = (id, pet_id, created_at = '2026-01-01T00:00:00Z') => ({
  id,
  pet_id,
  pet_name: `pet${pet_id}`,
  created_at,
});

const feedReq = (qs = '') =>
  new Request(`http://localhost/api/posts${qs}`);

// Join the tagged-template strings of the Nth sql call back into one string so
// we can assert on the SQL the route actually issued.
const queryText = (callIndex) => sql.mock.calls[callIndex][0].join('?');
// The interpolated values of the Nth sql call (everything after the strings).
const queryValues = (callIndex) => sql.mock.calls[callIndex].slice(1);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('mergeFeed — Following leads (capped), then blends with Suggested by recency', () => {
  it('a lone Following post still leads a newer Suggested one (within the head cap)', () => {
    const following = [post(1, 10, '2026-01-01T00:00:00Z')];
    const suggested = [post(2, 20, '2026-01-02T00:00:00Z')];

    const out = mergeFeed(following, suggested, { limit: 20, offset: 0 });

    // Only 1 Following post — well under FOLLOWING_HEAD_SIZE — so it still leads
    // even though the Suggested post is newer.
    expect(out.map((p) => p.id)).toEqual([1, 2]);
  });

  it("past the head cap, a pet followed for a while no longer buries the feed under its own history (Tats, 2026-12-19)", () => {
    // Following just one pet used to show its last 20 days of posts before Suggested ever
    // appeared. Now only the newest FOLLOWING_HEAD_SIZE (4) Following posts are guaranteed
    // the top; the rest blend with Suggested by recency.
    const following = [
      post(1, 10, '2026-01-10T00:00:00Z'),
      post(2, 10, '2026-01-09T00:00:00Z'),
      post(3, 10, '2026-01-08T00:00:00Z'),
      post(4, 10, '2026-01-07T00:00:00Z'),
      post(5, 10, '2026-01-06T00:00:00Z'), // 5th Following post — past the cap
    ];
    const suggested = [post(6, 20, '2026-01-06T12:00:00Z')]; // newer than post 5, older than the capped head

    const out = mergeFeed(following, suggested, { limit: 20, offset: 0 });

    expect(out.map((p) => p.id)).toEqual([1, 2, 3, 4, 6, 5]);
  });

  it('keeps Following ahead of Suggested on a timestamp tie in the blended tail', () => {
    const following = [
      post(1, 10, '2026-01-05T00:00:00Z'),
      post(2, 10, '2026-01-04T00:00:00Z'),
      post(3, 10, '2026-01-03T00:00:00Z'),
      post(4, 10, '2026-01-02T00:00:00Z'),
      post(5, 10, '2026-01-01T00:00:00Z'), // past the head cap
    ];
    const suggested = [post(6, 20, '2026-01-01T00:00:00Z')]; // ties post 5

    const out = mergeFeed(following, suggested, { limit: 20, offset: 0 });

    expect(out.map((p) => p.id)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('tags each post with feed_group for the 2.58 divider', () => {
    const following = [post(1, 10, '2026-01-02T00:00:00Z')];
    const suggested = [post(2, 20, '2026-01-01T00:00:00Z')];

    const out = mergeFeed(following, suggested, { limit: 20, offset: 0 });

    expect(out.map((p) => p.feed_group)).toEqual(['following', 'suggested']);
  });

  it('drops a post id that appears in both groups (no duplicates)', () => {
    const following = [post(1, 10, '2026-01-01T00:00:00Z'), post(2, 10, '2026-01-01T00:00:00Z')];
    // id 1 leaks into suggested at the same timestamp — must not appear twice; Following wins the tie.
    const suggested = [post(1, 10, '2026-01-01T00:00:00Z'), post(3, 20, '2025-01-01T00:00:00Z')];

    const out = mergeFeed(following, suggested, { limit: 20, offset: 0 });

    expect(out.map((p) => p.id)).toEqual([1, 2, 3]);
    expect(new Set(out.map((p) => p.id)).size).toBe(out.length);
  });

  it('slices the requested page window across the merged, recency-sorted list', () => {
    const following = [post(1, 10, '2026-01-05T00:00:00Z'), post(2, 10, '2026-01-04T00:00:00Z')];
    const suggested = [
      post(3, 20, '2026-01-03T00:00:00Z'),
      post(4, 30, '2026-01-02T00:00:00Z'),
      post(5, 40, '2026-01-01T00:00:00Z'),
    ];

    // Merged newest-first is [1,2,3,4,5]; page 2 with limit 2 -> items at indices [2,3].
    const out = mergeFeed(following, suggested, { limit: 2, offset: 2 });

    expect(out.map((p) => p.id)).toEqual([3, 4]);
  });
});

describe('mergeFollowingByRecency — interleave business posts into Following by recency', () => {
  const petPost = (id, created_at) => ({ id, pet_name: `p${id}`, created_at });
  const bizPost = (id, created_at) => ({
    id,
    item_type: 'provider_post',
    created_at,
  });

  it('returns the pet posts unchanged when there are no business posts', () => {
    const pet = [petPost(1, '2026-08-12T10:00:00Z'), petPost(2, '2026-08-11T10:00:00Z')];
    const out = mergeFollowingByRecency(pet, [], 20);
    expect(out.map((p) => p.id)).toEqual([1, 2]);
  });

  it('interleaves pet + business posts newest-first', () => {
    const pet = [petPost(1, '2026-08-12T09:00:00Z'), petPost(2, '2026-08-10T09:00:00Z')];
    const biz = [bizPost(5, '2026-08-12T12:00:00Z'), bizPost(6, '2026-08-11T09:00:00Z')];
    const out = mergeFollowingByRecency(pet, biz, 20);
    // 5 (Aug12 12:00) > 1 (Aug12 09:00) > 6 (Aug11) > 2 (Aug10)
    expect(out.map((p) => p.id)).toEqual([5, 1, 6, 2]);
    // Business posts keep their discriminator.
    expect(out.find((p) => p.id === 5).item_type).toBe('provider_post');
  });

  it('truncates the merged following to the page cap', () => {
    const pet = [petPost(1, '2026-08-12T09:00:00Z')];
    const biz = [bizPost(5, '2026-08-12T12:00:00Z'), bizPost(6, '2026-08-11T09:00:00Z')];
    const out = mergeFollowingByRecency(pet, biz, 2);
    expect(out.map((p) => p.id)).toEqual([5, 1]);
  });
});

describe('GET /api/posts — Following + Suggested', () => {
  it('returns followed pets first, then suggested, de-duped', async () => {
    auth.mockResolvedValue(undefined); // skip paw enrichment
    // 1: following query, 2: suggested query
    sql
      .mockResolvedValueOnce([post(1, 10), post(2, 10)])
      .mockResolvedValueOnce([post(3, 20), post(4, 30)]);

    const res = await GET(feedReq('?viewerPetId=1'));

    expect(res.status).toBe(200);
    const { posts } = await res.json();
    expect(posts.map((p) => p.id)).toEqual([1, 2, 3, 4]);
  });

  it('Suggested query excludes the followed set and the viewer own pet', async () => {
    auth.mockResolvedValue(undefined);
    sql
      .mockResolvedValueOnce([post(1, 10)]) // following
      .mockResolvedValueOnce([post(3, 20)]); // suggested

    await GET(feedReq('?viewerPetId=7'));

    // Call 0 = Following, Call 1 = Suggested.
    const suggestedSql = queryText(1).toLowerCase();
    expect(suggestedSql).toContain('not in');
    expect(suggestedSql).toContain('p.pet_id <>');
    // viewerPetId (7) is bound into the Suggested query for both guards.
    expect(queryValues(1)).toContain(7);
  });

  it('with no follows, Following is empty and Suggested still carries the feed', async () => {
    auth.mockResolvedValue(undefined);
    // viewerPetId present but follows nobody -> Following query returns [].
    sql
      .mockResolvedValueOnce([]) // following: empty
      .mockResolvedValueOnce([post(3, 20), post(4, 30)]); // suggested fills

    const res = await GET(feedReq('?viewerPetId=1'));

    const { posts } = await res.json();
    expect(posts.map((p) => p.id)).toEqual([3, 4]);
    expect(posts.length).toBeGreaterThan(0);
  });

  it("includes the viewer's OWN pet in the Following group (ticket 2.36)", async () => {
    auth.mockResolvedValue(undefined);
    sql
      .mockResolvedValueOnce([post(9, 7)]) // following+own
      .mockResolvedValueOnce([post(3, 20)]); // suggested

    await GET(feedReq('?viewerPetId=7'));

    // Call 0 = Following+own. It must select the viewer's own pet's posts too.
    const followingSql = queryText(0).toLowerCase();
    expect(followingSql).toContain('p.pet_id =');
    expect(queryValues(0)).toContain(7);
  });

  it('without viewerPetId, runs only the Suggested (global) query — no following filter', async () => {
    auth.mockResolvedValue(undefined);
    sql.mockResolvedValueOnce([post(3, 20), post(4, 30)]); // suggested only

    const res = await GET(feedReq());

    expect(res.status).toBe(200);
    // Only one query ran (no Following query without an active pet).
    expect(sql).toHaveBeenCalledTimes(1);
    const { posts } = await res.json();
    expect(posts.map((p) => p.id)).toEqual([3, 4]);
  });
});

// Business "daily moments" in the feed: posts from providers the viewer FOLLOWS are merged into
// the Following stream. Only runs for a signed-in user; the whole business fetch is best-effort so
// a failure never disturbs the pet feed. sql is mocked; each `await sql\`…\`` consumes one
// mockResolvedValueOnce in order: following, suggested, [provider select - paw/comment counts are
// subselects in the same statement], daily-gate (viewer profile + posted-today in ONE statement).
// The viewer's paw flags (user_has_pawed) ride along on the feed rows - no separate lookup.
describe('GET /api/posts — followed-business posts merged into the feed', () => {
  const bizRow = {
    id: 5,
    provider_id: 100,
    body: 'Fresh grooming slots today',
    image_urls: [],
    media_type: 'video',
    video_url: 'https://cdn/moment.mp4',
    video_thumbnail_url: 'https://cdn/moment.jpg',
    created_at: '2026-08-12T12:00:00Z',
    provider_name: 'Happy Paws',
    provider_slug: 'happy-paws',
    provider_logo_url: 'https://cdn/logo.png',
    paw_count: 2,
    comment_count: 1,
  };

  it("a follower sees the followed business's VIDEO post as a distinct feed item", async () => {
    auth.mockResolvedValue({ user: { id: 'auth-9' } });
    sql
      .mockResolvedValueOnce([post(1, 10)]) // 1: pet following+own
      .mockResolvedValueOnce([post(3, 20)]) // 2: suggested
      .mockResolvedValueOnce([bizRow]) //       3: followed-provider posts (media-aware, counts included)
      .mockResolvedValueOnce([{ id: 9, local_today: '2026-08-12', posted_today: true }]); // 4: daily gate

    const res = await GET(feedReq('?viewerPetId=1'));
    expect(res.status).toBe(200);
    const { posts } = await res.json();

    const biz = posts.find((p) => p.item_type === 'provider_post');
    expect(biz).toBeTruthy();
    expect(biz).toMatchObject({
      id: 5,
      provider_id: 100,
      media_type: 'video',
      video_url: 'https://cdn/moment.mp4',
      paw_count: 2,
      comment_count: 1,
      feed_group: 'following',
    });
    expect(biz.provider).toMatchObject({ name: 'Happy Paws', slug: 'happy-paws' });
    // It's interleaved by recency ahead of the older pet post.
    expect(posts.map((p) => `${p.item_type ?? 'pet'}:${p.id}`)).toEqual([
      'provider_post:5',
      'pet:1',
      'pet:3',
    ]);
  });

  it('an anonymous viewer never runs the business query (no session)', async () => {
    auth.mockResolvedValue(undefined); // not signed in
    sql
      .mockResolvedValueOnce([post(1, 10)]) // following
      .mockResolvedValueOnce([post(3, 20)]); // suggested

    const res = await GET(feedReq('?viewerPetId=1'));
    expect(res.status).toBe(200);
    const { posts } = await res.json();
    // Only the two pet queries ran — no provider fetch, no paw enrichment.
    expect(sql).toHaveBeenCalledTimes(2);
    expect(posts.every((p) => p.item_type !== 'provider_post')).toBe(true);
  });

  it('a business-fetch failure degrades to the pet feed (never a 500)', async () => {
    auth.mockResolvedValue({ user: { id: 'auth-9' } });
    sql
      .mockResolvedValueOnce([post(1, 10)]) // following
      .mockResolvedValueOnce([post(3, 20)]) // suggested
      .mockRejectedValueOnce(Object.assign(new Error('boom'), { code: 'XX000' })) // provider select blows up
      .mockResolvedValueOnce([{ id: 9, local_today: '2026-08-12', posted_today: true }]); // daily gate

    const res = await GET(feedReq('?viewerPetId=1'));
    expect(res.status).toBe(200);
    const { posts } = await res.json();
    expect(posts.map((p) => p.id)).toEqual([1, 3]); // pet feed intact
    expect(posts.every((p) => p.item_type !== 'provider_post')).toBe(true);
  });
});

// Daily-post lock, server side: until the viewer has posted today, other owners' media must not
// be on the wire. Order of sql calls with a session and no business posts: following, suggested,
// provider select (empty), daily-gate (profile + posted-today in one statement).
describe('GET /api/posts — locked feed redacts other owners\' media', () => {
  const full = (id, pet_id, user_id) => ({
    id,
    pet_id,
    user_id,
    image_url: `https://cdn/${id}.jpg`,
    video_url: `https://cdn/${id}.mp4`,
    video_thumbnail_url: `https://cdn/${id}-thumb.jpg`,
    caption: `caption ${id}`,
    media_type: 'image',
    pet_name: `pet${pet_id}`,
  });
  const PROFILE = [{ id: 9, local_today: '2026-08-12', posted_today: false }];
  const PROFILE_POSTED = [{ id: 9, local_today: '2026-08-12', posted_today: true }];

  it('viewer has NOT posted today: others are redacted + locked, own posts are intact', async () => {
    auth.mockResolvedValue({ user: { id: 'auth-9' } });
    sql
      .mockResolvedValueOnce([full(1, 1, 9)]) //  following (the viewer's own post)
      .mockResolvedValueOnce([full(2, 20, 7)]) // suggested (someone else's)
      .mockResolvedValueOnce([]) //                provider select
      .mockResolvedValueOnce(PROFILE); //          daily gate — nothing posted today

    const res = await GET(feedReq('?viewerPetId=1'));
    expect(res.status).toBe(200);
    const { posts } = await res.json();

    const own = posts.find((p) => p.id === 1);
    expect(own.image_url).toBe('https://cdn/1.jpg');
    expect(own.caption).toBe('caption 1');
    expect(own.locked).toBeUndefined();

    const other = posts.find((p) => p.id === 2);
    expect(other).toMatchObject({
      id: 2,
      pet_name: 'pet20', // identity stays so the card can still say WHO posted
      locked: true,
      image_url: null,
      video_url: null,
      video_thumbnail_url: null,
      caption: null,
    });
    expect(JSON.stringify(other)).not.toContain('cdn/2');
  });

  it('viewer HAS posted today: everything is returned untouched', async () => {
    auth.mockResolvedValue({ user: { id: 'auth-9' } });
    sql
      .mockResolvedValueOnce([full(1, 1, 9)])
      .mockResolvedValueOnce([full(2, 20, 7)])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(PROFILE_POSTED); // posted today

    const { posts } = await (await GET(feedReq('?viewerPetId=1'))).json();
    const other = posts.find((p) => p.id === 2);
    expect(other.image_url).toBe('https://cdn/2.jpg');
    expect(other.caption).toBe('caption 2');
    expect(other.locked).toBeUndefined();
  });

  it('an anonymous viewer gets every post redacted', async () => {
    auth.mockResolvedValue(undefined);
    sql
      .mockResolvedValueOnce([full(1, 1, 9)])
      .mockResolvedValueOnce([full(2, 20, 7)]);

    const { posts } = await (await GET(feedReq('?viewerPetId=1'))).json();
    expect(posts.every((p) => p.locked === true && p.image_url === null)).toBe(true);
  });

  it('a signed-in viewer with no profile row counts as not posted (fail closed)', async () => {
    auth.mockResolvedValue({ user: { id: 'auth-9' } });
    sql
      .mockResolvedValueOnce([{ ...full(2, 20, 7), user_has_pawed: true }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]) // provider select
      .mockResolvedValueOnce([]); // daily gate — no profile

    const { posts } = await (await GET(feedReq('?viewerPetId=1'))).json();
    expect(posts[0]).toMatchObject({ id: 2, locked: true, image_url: null });
    // No resolved viewer profile => the paw flag is omitted entirely (as before the lookup was folded in).
    expect('user_has_pawed' in posts[0]).toBe(false);
  });

  it('business posts are public marketing content and are not redacted', async () => {
    auth.mockResolvedValue({ user: { id: 'auth-9' } });
    sql
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 5, provider_id: 100, body: 'Hi', image_urls: ['https://cdn/biz.jpg'],
          media_type: 'image', video_url: null, video_thumbnail_url: null,
          created_at: '2026-08-12T12:00:00Z', provider_name: 'P', provider_slug: 'p', provider_logo_url: null,
          paw_count: 0, comment_count: 0,
        },
      ])
      .mockResolvedValueOnce(PROFILE);

    const { posts } = await (await GET(feedReq('?viewerPetId=1'))).json();
    expect(posts[0].item_type).toBe('provider_post');
    expect(posts[0].image_urls).toEqual(['https://cdn/biz.jpg']);
    expect(posts[0].locked).toBeUndefined();
  });
});

// POST /api/posts — media_type + the daily-video eligibility gate. Enforcement is
// server-computed (isVideoEligible), driven here by VIDEO_ROLLOUT_PCT so 100/0 give
// deterministic eligible/ineligible. sql is mocked; each `await sql\`...\`` consumes
// one mockResolvedValueOnce in order.
const postReq = (body) =>
  new Request('http://localhost/api/posts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const ORIGINAL_PCT = process.env.VIDEO_ROLLOUT_PCT;
afterEach(() => {
  if (ORIGINAL_PCT === undefined) delete process.env.VIDEO_ROLLOUT_PCT;
  else process.env.VIDEO_ROLLOUT_PCT = ORIGINAL_PCT;
});

describe('POST /api/posts — media_type + daily-video gate', () => {
  it('eligible user creates a video post (201; media_type=video, video_url set, NOT trusting any client flag)', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '100'; // everyone eligible
    auth.mockResolvedValue({ user: { id: 'auth-1' } });
    sql
      .mockResolvedValueOnce([{ id: 50 }]) // user_profiles lookup
      .mockResolvedValueOnce([{ id: 9 }]) // pet ownership
      .mockResolvedValueOnce([{ id: 123 }]) // INSERT ... RETURNING id
      .mockResolvedValueOnce([{ id: 123, media_type: 'video' }]); // full fetch

    const res = await POST(
      postReq({
        pet_id: 9,
        media_type: 'video',
        video_url: 'https://cdn/x.mp4',
        video_thumbnail_url: 'https://cdn/x.jpg',
      }),
    );

    expect(res.status).toBe(201);
    // The INSERT is the 3rd sql call (profile, pet, INSERT).
    const insertSql = queryText(2).toLowerCase();
    expect(insertSql).toContain('media_type');
    expect(insertSql).toContain('video_url');
    const insertValues = queryValues(2);
    expect(insertValues).toContain('video');
    expect(insertValues).toContain('https://cdn/x.mp4');
  });

  it('daily carousel: ANY user may post a video now — no lottery 403, even at 0% lucky rollout', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '0'; // nobody lucky
    auth.mockResolvedValue({ user: { id: 'auth-1' } });
    sql
      .mockResolvedValueOnce([{ id: 50 }]) // user_profiles lookup
      .mockResolvedValueOnce([{ id: 9 }]) // pet ownership
      .mockResolvedValueOnce([{ id: 124 }]) // INSERT ... RETURNING id
      .mockResolvedValueOnce([{ id: 124, media_type: 'video' }]); // full fetch

    const res = await POST(
      postReq({
        pet_id: 9,
        media_type: 'video',
        video_url: 'https://cdn/x.mp4',
      }),
    );

    expect(res.status).toBe(201);
  });

  it('video post without video_url is rejected 400 before any eligibility check', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '100';
    auth.mockResolvedValue({ user: { id: 'auth-1' } });
    sql
      .mockResolvedValueOnce([{ id: 50 }]) // profile
      .mockResolvedValueOnce([{ id: 9 }]); // pet

    const res = await POST(postReq({ pet_id: 9, media_type: 'video' }));

    expect(res.status).toBe(400);
    expect(sql).toHaveBeenCalledTimes(2); // no INSERT
  });

  it('rejects an unknown media_type with 400', async () => {
    auth.mockResolvedValue({ user: { id: 'auth-1' } });
    sql.mockResolvedValueOnce([{ id: 50 }]); // profile

    const res = await POST(postReq({ pet_id: 9, media_type: 'gif' }));

    expect(res.status).toBe(400);
  });

  it('image post is unchanged — 201, media_type=image, video columns NULL (regression)', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '0'; // irrelevant for images
    auth.mockResolvedValue({ user: { id: 'auth-1' } });
    sql
      .mockResolvedValueOnce([{ id: 50 }]) // profile
      .mockResolvedValueOnce([{ id: 9 }]) // pet
      .mockResolvedValueOnce([{ id: 200 }]) // INSERT
      .mockResolvedValueOnce([{ id: 200, media_type: 'image' }]); // full fetch

    const res = await POST(
      postReq({ pet_id: 9, image_url: 'https://cdn/p.jpg', caption: 'hi' }),
    );

    expect(res.status).toBe(201);
    const insertValues = queryValues(2);
    expect(insertValues).toContain('image'); // media_type defaulted to image
    // Both video columns are bound NULL for an image post.
    const nulls = insertValues.filter((v) => v === null).length;
    expect(nulls).toBeGreaterThanOrEqual(2);
  });
});

// AUDIT_2026-09 A-10: the daily moment's calendar day is the OWNER-LOCAL day selected with the
// identity row, never the server's UTC date — both for the duplicate check and the INSERT.
describe('POST /api/posts — owner-local post_date', () => {
  it('uses local_today from the profile row for the dedup check and the INSERT when no post_date is sent', async () => {
    auth.mockResolvedValue({ user: { id: 'auth-1' } });
    sql
      .mockResolvedValueOnce([{ id: 50, local_today: '2026-09-10' }]) // profile (+ owner-local day)
      .mockResolvedValueOnce([{ id: 9 }]) // pet ownership
      .mockResolvedValueOnce([]) // no daily yet today
      .mockResolvedValueOnce([{ id: 123 }]) // INSERT ... RETURNING id
      .mockResolvedValueOnce([{ id: 123 }]); // full fetch

    const res = await POST(
      postReq({ pet_id: 9, image_url: 'https://cdn/x.jpg', is_daily_update: true }),
    );

    expect(res.status).toBe(201);
    expect(queryText(0).toLowerCase()).toContain('local_today');
    expect(queryValues(2)).toContain('2026-09-10'); // dedup keyed on the owner-local day
    expect(queryValues(3)).toContain('2026-09-10'); // stamped on the row
  });

  it('a client-sent post_date still wins over the owner-local day', async () => {
    auth.mockResolvedValue({ user: { id: 'auth-1' } });
    sql
      .mockResolvedValueOnce([{ id: 50, local_today: '2026-09-10' }])
      .mockResolvedValueOnce([{ id: 9 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 123 }])
      .mockResolvedValueOnce([{ id: 123 }]);

    await POST(postReq({ pet_id: 9, image_url: 'https://cdn/x.jpg', is_daily_update: true, post_date: '2026-09-09' }));

    expect(queryValues(2)).toContain('2026-09-09');
    expect(queryValues(3)).toContain('2026-09-09');
  });
});

// Daily carousel (migration 0181): per author per pet per owner-local day, everyone may add 1 photo +
// 1 video; the day's lucky users (deterministic draw, VIDEO_ROLLOUT_PCT/LUCKY_ROLLOUT_PCT) up to 4.
describe('POST /api/posts — daily carousel allowance', () => {
  const daily = (extra = {}) =>
    postReq({ pet_id: 9, image_url: 'https://cdn/p.jpg', is_daily_update: true, post_date: '2026-12-09', ...extra });
  const dailyVideo = () =>
    daily({ image_url: undefined, media_type: 'video', video_url: 'https://cdn/v.mp4' });
  const setup = (existing) => {
    auth.mockResolvedValue({ user: { id: 'auth-1' } });
    sql
      .mockResolvedValueOnce([{ id: 50, local_today: '2026-12-09' }]) // profile
      .mockResolvedValueOnce([{ id: 9 }]) // pet ownership
      .mockResolvedValueOnce(existing); // today's items for this author + pet
  };

  it('a photo in the morning, the video in the afternoon: 201, stored in slot 2 of the same day', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '0';
    setup([{ id: 1, media_type: 'image', daily_slot: 1 }]);
    sql
      .mockResolvedValueOnce([{ id: 2 }]) // INSERT
      .mockResolvedValueOnce([{ id: 2, media_type: 'video' }]); // full fetch

    const res = await POST(dailyVideo());

    expect(res.status).toBe(201);
    const insertSql = queryText(3).toLowerCase();
    expect(insertSql).toContain('daily_slot');
    expect(queryValues(3)).toContain(2); // slot 2
    expect(queryValues(3)).toContain('2026-12-09'); // same day → same day card
  });

  it('video first, the photo later: also allowed (either order)', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '0';
    setup([{ id: 1, media_type: 'video', daily_slot: 1 }]);
    sql.mockResolvedValueOnce([{ id: 2 }]).mockResolvedValueOnce([{ id: 2 }]);

    const res = await POST(daily());

    expect(res.status).toBe(201);
    expect(queryValues(3)).toContain(2);
  });

  it('the first item of the day never names daily_slot (works before migration 0181 too)', async () => {
    setup([]);
    sql.mockResolvedValueOnce([{ id: 1 }]).mockResolvedValueOnce([{ id: 1 }]);

    const res = await POST(daily());

    expect(res.status).toBe(201);
    expect(queryText(3).toLowerCase()).not.toContain('daily_slot');
  });

  it('a second photo on a normal day is refused (400 daily_photo_used) and nothing is inserted', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '0';
    setup([{ id: 1, media_type: 'image', daily_slot: 1 }]);

    const res = await POST(daily());
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.code).toBe('daily_photo_used');
    expect(sql).toHaveBeenCalledTimes(3); // no INSERT
  });

  it('a second video on a normal day is refused (daily_video_used)', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '0';
    setup([{ id: 1, media_type: 'video', daily_slot: 1 }]);

    const res = await POST(dailyVideo());

    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('daily_video_used');
  });

  it('photo + video already posted on a normal day: daily_limit_reached', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '0';
    setup([
      { id: 1, media_type: 'image', daily_slot: 1 },
      { id: 2, media_type: 'video', daily_slot: 2 },
    ]);

    const res = await POST(daily());

    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('daily_limit_reached');
  });

  it('a lucky user may add a 3rd item (any kind) — slot 3', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '100'; // everyone lucky
    setup([
      { id: 1, media_type: 'image', daily_slot: 1 },
      { id: 2, media_type: 'video', daily_slot: 2 },
    ]);
    sql.mockResolvedValueOnce([{ id: 3 }]).mockResolvedValueOnce([{ id: 3 }]);

    const res = await POST(daily());

    expect(res.status).toBe(201);
    expect(queryValues(3)).toContain(3);
  });

  it('a lucky user stops at 4 items', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '100';
    setup([1, 2, 3, 4].map((n) => ({ id: n, media_type: 'image', daily_slot: n })));

    const res = await POST(daily());

    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('daily_limit_reached');
  });

  it('a lost race on the slot (unique violation) is a clean 409, not a 500', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '0';
    setup([{ id: 1, media_type: 'image', daily_slot: 1 }]);
    sql.mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' }));

    const res = await POST(dailyVideo());

    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('daily_slot_taken');
  });

  it('a database without migration 0181 answers the second item with daily_carousel_unavailable', async () => {
    process.env.VIDEO_ROLLOUT_PCT = '0';
    setup([{ id: 1, media_type: 'image', daily_slot: null }]);
    sql.mockRejectedValueOnce(Object.assign(new Error('column "daily_slot" does not exist'), { code: '42703' }));

    const res = await POST(dailyVideo());

    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('daily_carousel_unavailable');
  });
});

describe('GET /api/posts — daily carousel bump', () => {
  it("sorts a pet's daily moments of one day at the NEWEST one's time (feed_sort_at)", async () => {
    auth.mockResolvedValue(undefined);
    sql.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    await GET(feedReq('?viewerPetId=1'));

    for (const i of [0, 1]) {
      const text = queryText(i).toLowerCase();
      expect(text).toContain('max(p.created_at) over (partition by p.pet_id, p.post_date, p.is_daily_update)');
      expect(text).toMatch(/order by feed_sort_at desc/);
    }
  });

  it('mergeFollowingByRecency orders by feed_sort_at when present (a bumped day card beats a newer business post)', () => {
    const pet = [{ id: 1, created_at: '2026-12-09T09:00:00Z', feed_sort_at: '2026-12-09T17:00:00Z' }];
    const biz = [{ id: 7, item_type: 'provider_post', created_at: '2026-12-09T12:00:00Z' }];

    const out = mergeFollowingByRecency(pet, biz, 10);

    expect(out.map((p) => p.id)).toEqual([1, 7]);
  });
});
