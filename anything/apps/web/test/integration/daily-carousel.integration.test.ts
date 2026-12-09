// Daily carousel (migration 0181) — 1 photo + 1 video per author per pet per day, up to 4 items for the day's
// "lucky" users — proven through the REAL Hono router (api.request) on real Postgres as pawpi_app.
//
// Proves: a photo and a video can be posted at different times of the same day (either order) and land in slots
// 1 and 2; a second photo / a third item is refused with a stable code; a lucky user gets 4 items; the database
// itself refuses a duplicate slot and a 5th slot; the feed sorts a day's moments together at the NEWEST one's
// time (the afternoon video bumps the morning photo back to the top with it); the day card lists newest first;
// /posts/video-eligibility?pet_id= tells the app what is left.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inject } from "vitest";
import type { Sql } from "postgres";
import { makeTestSql, resetDb, seedOwnerWithPet } from "./db";

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/auth", () => ({ auth: async () => authState.session }));

const OWNER = { authUserId: 1, profileId: 1, username: "owner", fullName: "Olivia", petId: 1, petName: "Rex" };
const OTHER = { authUserId: 2, profileId: 2, username: "other", fullName: "Otto", petId: 2, petName: "Duke" };
const VIEWER = { authUserId: 3, profileId: 3, username: "viewer", fullName: "Vera", petId: 3, petName: "Luna" };

let raw: Sql;
let api: any;
let TODAY = "";

const as = (u: { authUserId: number }) => { authState.session = { user: { id: u.authUserId } }; };
const req = (path: string, method = "GET", body?: unknown) =>
  api.request(path, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
const postPhoto = (caption: string, petId = OWNER.petId) =>
  req("/posts", "POST", { pet_id: petId, image_url: `${caption}.jpg`, caption, is_daily_update: true });
const postVideo = (caption: string, petId = OWNER.petId) =>
  req("/posts", "POST", {
    pet_id: petId, media_type: "video", video_url: `${caption}.mp4`, video_thumbnail_url: `${caption}.jpg`, caption, is_daily_update: true,
  });
const slotsOf = async (userId: number) =>
  (await raw`select daily_slot, media_type from posts where user_id = ${userId} and is_daily_update and post_date = ${TODAY} order by daily_slot`)
    .map((r: any) => `${r.daily_slot}:${r.media_type}`);

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject("TEST_DATABASE_URL"));
  url.username = "pawpi_app";
  url.password = "pawpi_app";
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = "disable";
  ({ api } = (await import("../../__create/route-builder")) as any);
});
afterAll(async () => { await raw.end(); });
afterEach(async () => {
  await resetDb(raw);
  authState.session = null;
  process.env.LUCKY_ROLLOUT_PCT = "0";
});

beforeEach(async () => {
  for (const u of [OWNER, OTHER, VIEWER]) await seedOwnerWithPet(raw, u);
  TODAY = (await raw`select (now() at time zone 'America/Buenos_Aires')::date::text as d`)[0].d;
});

describe("daily carousel — 1 photo + 1 video a day", () => {
  it("photo now, video later: both post, slots 1 and 2 of the same day", async () => {
    as(OWNER);
    expect((await postPhoto("morning")).status).toBe(201);
    expect((await postVideo("afternoon")).status).toBe(201);
    expect(await slotsOf(OWNER.profileId)).toEqual(["1:image", "2:video"]);
  });

  it("video first, photo later: also fine", async () => {
    as(OWNER);
    expect((await postVideo("v")).status).toBe(201);
    expect((await postPhoto("p")).status).toBe(201);
    expect(await slotsOf(OWNER.profileId)).toEqual(["1:video", "2:image"]);
  });

  it("a second photo, and anything after photo + video, is refused with a stable code", async () => {
    as(OWNER);
    await postPhoto("p1");
    const second = await postPhoto("p2");
    expect(second.status).toBe(400);
    expect((await second.json()).code).toBe("daily_photo_used");

    await postVideo("v1");
    const third = await postVideo("v2");
    expect(third.status).toBe(400);
    expect((await third.json()).code).toBe("daily_limit_reached");
    expect(await slotsOf(OWNER.profileId)).toEqual(["1:image", "2:video"]);
  });

  it("deleting today's photo frees it: a new photo takes the free slot", async () => {
    as(OWNER);
    const photo = await (await postPhoto("p1")).json();
    await postVideo("v1");
    expect((await req(`/posts/${photo.post.id}`, "DELETE")).status).toBe(200);
    expect((await postPhoto("p2")).status).toBe(201);
    expect(await slotsOf(OWNER.profileId)).toEqual(["1:image", "2:video"]);
  });
});

describe("daily carousel — lucky users get up to 4 items", () => {
  it("4 items of any kind, the 5th is refused", async () => {
    process.env.LUCKY_ROLLOUT_PCT = "100";
    as(OWNER);
    for (const r of [await postPhoto("a"), await postPhoto("b"), await postVideo("c"), await postVideo("d")]) {
      expect(r.status).toBe(201);
    }
    const fifth = await postPhoto("e");
    expect(fifth.status).toBe(400);
    expect((await fifth.json()).code).toBe("daily_limit_reached");
    expect((await slotsOf(OWNER.profileId)).length).toBe(4);
  });

  it("/posts/video-eligibility?pet_id= reports lucky + what is left", async () => {
    process.env.LUCKY_ROLLOUT_PCT = "100";
    as(OWNER);
    await postPhoto("a");
    const b = await (await req(`/posts/video-eligibility?pet_id=${OWNER.petId}`)).json();
    expect(b).toMatchObject({ eligible: true, lucky: true, video_allowed: true });
    expect(b.allowance).toMatchObject({ limit: 4, used: 1, remaining: 3, can_post_photo: true, can_post_video: true, next_slot: 2 });
  });

  it("not lucky: the allowance shows only the video is left after the photo", async () => {
    as(OWNER);
    await postPhoto("a");
    const b = await (await req(`/posts/video-eligibility?pet_id=${OWNER.petId}`)).json();
    expect(b).toMatchObject({ eligible: false, lucky: false, video_allowed: true });
    expect(b.allowance).toMatchObject({ limit: 2, remaining: 1, can_post_photo: false, can_post_video: true });
  });

  it("another person's dog: no allowance (never an error)", async () => {
    as(VIEWER);
    const res = await req(`/posts/video-eligibility?pet_id=${OWNER.petId}`);
    expect(res.status).toBe(200);
    expect((await res.json()).allowance).toBeNull();
  });
});

describe("daily carousel — the database backs the ceiling", () => {
  it("a duplicate slot and a 5th slot are refused by Postgres itself", async () => {
    await raw`insert into posts (user_id, pet_id, image_url, is_daily_update, post_date, daily_slot) values (1, 1, 'a.jpg', true, ${TODAY}, 1)`;
    await expect(
      raw`insert into posts (user_id, pet_id, image_url, is_daily_update, post_date, daily_slot) values (1, 1, 'b.jpg', true, ${TODAY}, 1)`,
    ).rejects.toMatchObject({ code: "23505" });
    await expect(
      raw`insert into posts (user_id, pet_id, image_url, is_daily_update, post_date, daily_slot) values (1, 1, 'c.jpg', true, ${TODAY}, 5)`,
    ).rejects.toMatchObject({ code: "23514" });
  });
});

describe("daily carousel — the feed bump and the day card order", () => {
  it("the afternoon video lifts the whole day (photo included) above a post made in between; the day card is newest first", async () => {
    // Morning photo (Rex), then Duke posts, then Rex's afternoon video.
    await raw`insert into posts (id, user_id, pet_id, image_url, caption, is_daily_update, post_date, daily_slot, created_at)
              values (101, 1, 1, 'rex-am.jpg', 'rex-am', true, ${TODAY}, 1, now() - interval '6 hours')`;
    await raw`insert into posts (id, user_id, pet_id, image_url, caption, is_daily_update, post_date, created_at)
              values (102, 2, 2, 'duke.jpg', 'duke', true, ${TODAY}, now() - interval '3 hours')`;
    await raw`insert into posts (id, user_id, pet_id, image_url, caption, is_daily_update, post_date, media_type, video_url, daily_slot, created_at)
              values (103, 1, 1, null, 'rex-pm', true, ${TODAY}, 'video', 'rex-pm.mp4', 2, now() - interval '1 hour')`;
    // The viewer has posted today (feed unlocked).
    await raw`insert into posts (id, user_id, pet_id, image_url, caption, is_daily_update, post_date, created_at)
              values (104, 3, 3, 'luna.jpg', 'luna', true, ${TODAY}, now() - interval '10 hours')`;

    as(VIEWER);
    const feed = await (await req(`/posts?viewerPetId=${VIEWER.petId}&limit=20&offset=0`)).json();
    const others = feed.posts.filter((p: any) => p.pet_id !== VIEWER.petId).map((p: any) => p.caption);
    expect(others).toEqual(["rex-pm", "rex-am", "duke"]);

    // The day card (owner view): newest first, the earlier photo is the second slide.
    as(OWNER);
    const card = await (await req(`/pets/${OWNER.petId}/day-card?day=${TODAY}`)).json();
    expect(card.slides.map((s: any) => s.caption)).toEqual(["rex-pm", "rex-am"]);
    expect(card.latest_contribution_at).toBe(card.slides[0].created_at);
  });
});
