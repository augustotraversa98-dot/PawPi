import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import UsersConsole, { STRINGS } from "./UsersConsole";

const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

beforeEach(() => Object.defineProperty(window.navigator, "language", { value: "en-US", configurable: true }));
afterEach(() => vi.restoreAllMocks());

function searchFor(text) {
  fireEvent.change(screen.getByRole("textbox", { name: STRINGS.en.search }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: STRINGS.en.search }));
}

describe("UsersConsole", () => {
  it("does not search before 2 characters", async () => {
    global.fetch = vi.fn(async () => jsonRes(200, { users: [], total: 0 }));
    render(<UsersConsole />);
    await screen.findByText(STRINGS.en.count(0, 0));
    searchFor("a");
    expect(global.fetch.mock.calls.some(([url]) => url.includes("q="))).toBe(false);
    expect(screen.getByText(STRINGS.en.hint)).toBeInTheDocument();
  });

  it("shows the newest accounts on arrival, with pets and posts, and switches lists", async () => {
    global.fetch = vi.fn(async () =>
      jsonRes(200, {
        view: "newest",
        total: 1,
        users: [
          { id: 8, username: "fresh", created_at: "2026-12-10T00:00:00Z", last_seen_at: null, role: "vet", is_admin: false, banned_at: null, reports_against: 0, pets: 3, posts: 11 },
        ],
      }),
    );
    render(<UsersConsole />);
    expect(await screen.findByText("@fresh")).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith("/api/admin/users?view=newest&page=0");
    expect(screen.getByText("11")).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.count("1-1", 1))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: STRINGS.en.views.reported }));
    await screen.findByText("@fresh");
    expect(global.fetch).toHaveBeenCalledWith("/api/admin/users?view=reported&page=0");
  });

  it("before the list is set up, the screen is search-only (no list tabs)", async () => {
    global.fetch = vi.fn(async () => jsonRes(200, { unavailable: true, list: true }));
    render(<UsersConsole />);
    expect(await screen.findByText(STRINGS.en.hint)).toBeInTheDocument();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("shows account metadata rows", async () => {
    global.fetch = vi.fn(async () =>
      jsonRes(200, {
        users: [
          { id: 4, username: "oldie", created_at: "2026-10-01T00:00:00Z", last_seen_at: null, role: "pet_owner", is_admin: false, banned_at: "2026-12-01T00:00:00Z", reports_against: 2 },
        ],
      }),
    );
    render(<UsersConsole />);
    searchFor("oldie@example.com");
    expect(await screen.findByText("@oldie")).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith("/api/admin/users?q=oldie%40example.com");
    expect(screen.getByText("#4")).toBeInTheDocument();
    expect(screen.getByText("Pet owner")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
  });

  it("no match → empty state; 403 → no access", async () => {
    global.fetch = vi.fn(async () => jsonRes(200, { users: [] }));
    const { unmount } = render(<UsersConsole />);
    searchFor("nobody");
    expect(await screen.findByText(STRINGS.en.none)).toBeInTheDocument();
    unmount();
    global.fetch = vi.fn(async () => jsonRes(403, {}));
    render(<UsersConsole />);
    searchFor("nobody");
    expect(await screen.findByText(STRINGS.en.noAccess)).toBeInTheDocument();
  });

  it("EN and ES carry the same keys", () => {
    expect(Object.keys(STRINGS.es).sort()).toEqual(Object.keys(STRINGS.en).sort());
  });
});
