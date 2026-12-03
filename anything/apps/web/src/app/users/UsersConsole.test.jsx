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
  it("does not search before 2 characters", () => {
    global.fetch = vi.fn();
    render(<UsersConsole />);
    searchFor("a");
    expect(global.fetch.mock.calls.some(([url]) => url.startsWith("/api/admin/users"))).toBe(false);
    expect(screen.getByText(STRINGS.en.hint)).toBeInTheDocument();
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
