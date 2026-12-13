import { describe, it, expect, vi, beforeEach } from "vitest";

// /api/events — community events (ticket 2.74). Published public read; host-scoped create.

import { GET, POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const post = (body) =>
  new Request("http://localhost/api/events", { method: "POST", body: JSON.stringify(body) });
const good = { title: "Puppy Social", starts_at: "2026-08-01T17:00:00Z", lat: 40.7, lng: -74 };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
});

describe("GET /api/events", () => {
  it("anonymous → 401", async () => {
    auth.mockResolvedValue(undefined);
    expect((await GET(new Request("http://localhost/api/events"))).status).toBe(401);
  });

  it("lists published upcoming events → 200", async () => {
    auth.mockResolvedValue(SESSION);
    // GET composes a conditional sql`` fragment, so the tag is called more than once; a persistent
    // mock returns the events from the main (outer) call.
    sql.mockResolvedValue([{ id: 1, title: "Puppy Social", attendee_count: 3 }]);
    const res = await GET(new Request("http://localhost/api/events?lat=40.7&lng=-74"));
    expect(res.status).toBe(200);
    expect((await res.json()).events).toHaveLength(1);
    const fired = sql.mock.calls.map((c) => c[0].join(" "));
    expect(fired.some((q) => q.includes("FROM events"))).toBe(true);
    expect(fired.some((q) => q.includes("attendee_count"))).toBe(true);
  });
});

describe("POST /api/events", () => {
  it("missing title → 400", async () => {
    auth.mockResolvedValue(SESSION);
    expect((await POST(post({ starts_at: "2026-08-01" }))).status).toBe(400);
  });

  it("missing start time → 400", async () => {
    auth.mockResolvedValue(SESSION);
    expect((await POST(post({ title: "x" }))).status).toBe(400);
  });

  it("invalid coordinates → 400", async () => {
    auth.mockResolvedValue(SESSION);
    expect((await POST(post({ ...good, lat: 999 }))).status).toBe(400);
  });

  it("valid event → 201 (host = caller)", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ id: 1, title: "Puppy Social", host_user_id: 7 }]);
    const res = await POST(post(good));
    expect(res.status).toBe(201);
    expect((await res.json()).event).toMatchObject({ host_user_id: 7 });
    expect(sql.mock.calls[0][0].join(" ")).toContain("INSERT INTO events");
  });
});

// iOS build 50: numeric lat/lng arrived as strings, so the app hid the map and "Cómo llegar".
describe("events coordinates + organizer RSVP", () => {
  it("list returns coordinates as numbers", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValue([{ id: 3, title: "Juntada", lat: "-34.45", lng: "-58.91" }]);
    const res = await GET(new Request("http://localhost/api/events"));
    const [e] = (await res.json()).events;
    expect(e.lat).toBe(-34.45);
    expect(e.lng).toBe(-58.91);
  });

  it("nearby still keeps your own, going and unpinned events", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValue([]);
    await GET(new Request("http://localhost/api/events?lat=-34.4&lng=-58.9"));
    const fired = sql.mock.calls.map((c) => c[0].join(" ")).join(" ");
    expect(fired).toContain("e.lat IS NULL");
    expect(fired).toContain("e.host_user_id =");
    expect(fired).toContain("mr.status = 'going'");
  });

  it("creating an event RSVPs the organizer as going", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ id: 9, title: "Juntada", host_user_id: 7 }]).mockResolvedValueOnce([]);
    const res = await POST(post(good));
    expect(res.status).toBe(201);
    const rsvp = sql.mock.calls[1][0].join(" ");
    expect(rsvp).toContain("INSERT INTO event_rsvps");
    expect(rsvp).toContain("'going'");
  });
});
