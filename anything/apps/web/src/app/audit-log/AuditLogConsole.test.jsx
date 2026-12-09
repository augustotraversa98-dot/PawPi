import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// The audit-log screen: read-only, newest first, filter by action / who, "Load more". All data and gating come from the
// admin-only /api/admin/audit-log, mocked here through global.fetch. Empty states only: no sample rows anywhere.

import AuditLogConsole, { STRINGS, AUDIT_ACTION_KEYS } from "./AuditLogConsole";

const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const entry = (id, over = {}) => ({
  id,
  created_at: "2026-12-03T01:02:03Z",
  action: "report_remove",
  target_type: "report",
  target_id: 70,
  metadata: { ban: false, decision: "remove" },
  actor: { id: 2, username: "admin" },
  ...over,
});

beforeEach(() => {
  Object.defineProperty(window.navigator, "language", { value: "en-US", configurable: true });
});
afterEach(() => vi.restoreAllMocks());

describe("AuditLogConsole", () => {
  it("a non-admin (403) sees the no-access state and no rows", async () => {
    global.fetch = vi.fn(async () => jsonRes(403, { error: "Forbidden" }));
    render(<AuditLogConsole />);
    expect(await screen.findByText(STRINGS.en.noAccess)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("signed out (401) links to the admin sign-in", async () => {
    global.fetch = vi.fn(async () => jsonRes(401, { error: "Unauthorized" }));
    render(<AuditLogConsole />);
    const link = await screen.findByRole("link", { name: STRINGS.en.goToSignIn });
    expect(link).toHaveAttribute("href", "/signin?callbackUrl=%2Faudit-log");
  });

  it("an empty log shows the empty state; before the migration, the not-set-up state", async () => {
    global.fetch = vi.fn(async () => jsonRes(200, { entries: [], next_before: null }));
    const { unmount } = render(<AuditLogConsole />);
    expect(await screen.findByText(STRINGS.en.empty)).toBeInTheDocument();
    unmount();
    global.fetch = vi.fn(async () => jsonRes(200, { entries: [], next_before: null, unavailable: true }));
    render(<AuditLogConsole />);
    expect(await screen.findByText(STRINGS.en.unavailable)).toBeInTheDocument();
  });

  it("lists entries with who, what, target and details, and loads more", async () => {
    global.fetch = vi.fn(async (url) =>
      url.includes("before=5")
        ? jsonRes(200, { entries: [entry(4, { action: "signin_failure", actor: null, target_type: null, target_id: null, metadata: {} })], next_before: null })
        : jsonRes(200, { entries: [entry(6), entry(5, { action: "report_ban", metadata: { ban: true, decision: "hide" } })], next_before: 5 }),
    );
    render(<AuditLogConsole />);
    expect(await screen.findByText("Report: content removed")).toBeInTheDocument();
    expect(screen.getAllByText("@admin")).toHaveLength(2);
    expect(screen.getAllByText("Report #70")).toHaveLength(2);
    expect(screen.getByText("ban: yes · action: hide")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: STRINGS.en.loadMore }));
    expect(await screen.findByText("Sign-in failed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: STRINGS.en.loadMore })).not.toBeInTheDocument();
  });

  it("filters by action and by who", async () => {
    global.fetch = vi.fn(async () => jsonRes(200, { entries: [], next_before: null }));
    render(<AuditLogConsole />);
    await screen.findByText(STRINGS.en.empty);
    fireEvent.change(screen.getByLabelText(STRINGS.en.filterAction), { target: { value: "claim_reject" } });
    fireEvent.change(screen.getByLabelText(STRINGS.en.filterActor), { target: { value: "@admin" } });
    fireEvent.click(screen.getByRole("button", { name: STRINGS.en.apply }));
    await waitFor(() =>
      expect(global.fetch).toHaveBeenLastCalledWith("/api/admin/audit-log?action=claim_reject&actor=admin"),
    );
    expect(await screen.findByText(STRINGS.en.emptyFiltered)).toBeInTheDocument();
  });

  it("ships every label in EN and ES", () => {
    for (const lang of ["en", "es"]) {
      for (const key of AUDIT_ACTION_KEYS) expect(STRINGS[lang].actions[key], `${lang} ${key}`).toBeTruthy();
      expect(Object.keys(STRINGS[lang]).sort()).toEqual(Object.keys(STRINGS.en).sort());
    }
  });
});
