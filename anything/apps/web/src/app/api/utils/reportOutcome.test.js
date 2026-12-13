import { describe, it, expect, vi, beforeEach } from "vitest";

// Report outcome (0207): reporters hear what was decided; the author of removed content hears it was removed. Nobody is
// told who reported it or who decided (system notifications, actor null).

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/notify", () => ({ safeNotifyIsolated: vi.fn(async () => 1) }));

import sql from "@/app/api/utils/sql";
import { safeNotifyIsolated } from "@/app/api/utils/notify";
import {
  cleanResolutionNote,
  cleanResolutionPreset,
  openReportIdsFor,
  notifyReportersOfOutcome,
  contentRemovedBody,
  withResolutions,
} from "./reportOutcome";

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const closed = (over = {}) => ({
  report_id: 3,
  reporter_user_id: 7,
  status: "actioned",
  target_type: "post",
  target_id: 71,
  reason: "not_a_pet",
  resolution_preset: "removed_not_a_pet",
  resolution_note: null,
  ...over,
});

describe("cleanResolutionNote / cleanResolutionPreset", () => {
  it("trims, drops empty and caps the note", () => {
    expect(cleanResolutionNote("  hi  ")).toBe("hi");
    expect(cleanResolutionNote("   ")).toBeNull();
    expect(cleanResolutionNote(5)).toBeNull();
    expect(cleanResolutionNote("x".repeat(1200))).toHaveLength(1000);
  });

  it("only accepts a preset that fits the action", () => {
    expect(cleanResolutionPreset("removed_not_a_pet", "remove")).toBe("removed_not_a_pet");
    expect(cleanResolutionPreset("removed_not_a_pet", "dismiss")).toBeNull();
    expect(cleanResolutionPreset("kept_pet_visible", "dismiss")).toBe("kept_pet_visible");
    expect(cleanResolutionPreset("kept_pet_visible", "remove")).toBeNull();
    expect(cleanResolutionPreset("made_up", "remove")).toBeNull();
  });
});

describe("openReportIdsFor", () => {
  it("returns this report plus the other open reports on the same content", async () => {
    sql.mockResolvedValueOnce([{ id: 3 }, { id: 9 }]);
    expect((await openReportIdsFor(3)).sort()).toEqual([3, 9]);
  });

  it("degrades to just this report before 0207 (42883)", async () => {
    sql.mockRejectedValueOnce(Object.assign(new Error("no fn"), { code: "42883" }));
    expect(await openReportIdsFor(3)).toEqual([3]);
  });
});

describe("notifyReportersOfOutcome", () => {
  it("notifies each reporter (system, no actor) and the author once on a removal", async () => {
    sql.mockResolvedValueOnce([closed(), closed({ report_id: 9, reporter_user_id: 8 })]);
    const n = await notifyReportersOfOutcome({
      reportIds: [3, 9],
      preset: "removed_not_a_pet",
      note: "Thanks",
      authorId: 82,
    });
    expect(n).toBe(2);
    const calls = safeNotifyIsolated.mock.calls.map((c) => c[0]);
    const toReporters = calls.filter((c) => c.type === "report_resolved");
    expect(toReporters.map((c) => c.recipient)).toEqual([7, 8]);
    expect(toReporters.every((c) => c.actor === null)).toBe(true);
    expect(JSON.parse(toReporters[0].body)).toMatchObject({
      outcome: "actioned",
      preset: "removed_not_a_pet",
      note: "Thanks",
      reason: "not_a_pet",
    });
    const toAuthor = calls.filter((c) => c.type === "content_removed");
    expect(toAuthor).toHaveLength(1);
    expect(toAuthor[0]).toMatchObject({ recipient: 82, actor: null });
    // The author's notice never carries the reporter or the moderator's note.
    const authorBody = JSON.parse(toAuthor[0].body);
    expect(authorBody).not.toHaveProperty("note");
    expect(authorBody).not.toHaveProperty("report_id");
    expect(Object.keys(authorBody).sort()).toEqual(["banned", "preset", "reason", "target_id", "target_type"]);
  });

  it("a dismissal tells the reporter and never the author", async () => {
    sql.mockResolvedValueOnce([closed({ status: "dismissed", resolution_preset: "kept_pet_visible" })]);
    await notifyReportersOfOutcome({ reportIds: [3], preset: "kept_pet_visible", authorId: 82 });
    const types = safeNotifyIsolated.mock.calls.map((c) => c[0].type);
    expect(types).toEqual(["report_resolved"]);
    expect(JSON.parse(safeNotifyIsolated.mock.calls[0][0].body).outcome).toBe("dismissed");
  });

  it("sends nothing and never throws before 0207", async () => {
    sql.mockRejectedValueOnce(Object.assign(new Error("no fn"), { code: "42883" }));
    expect(await notifyReportersOfOutcome({ reportIds: [3] })).toBe(0);
    expect(safeNotifyIsolated).not.toHaveBeenCalled();
  });
});

describe("contentRemovedBody", () => {
  it("keeps only author-safe presets", () => {
    expect(JSON.parse(contentRemovedBody(closed(), { preset: "removed_repeat" })).preset).toBeNull();
    expect(JSON.parse(contentRemovedBody(closed(), { preset: "removed_spam" })).preset).toBe("removed_spam");
  });
});

describe("withResolutions", () => {
  it("adds the outcome to closed reports and the author's history to every row", async () => {
    sql
      .mockResolvedValueOnce([{ report_id: 3, resolution_preset: "removed_spam", resolution_note: "ok", resolved_at: "t" }])
      .mockResolvedValueOnce([{ author_id: 82, reported_items: 4, reports_total: 6, removed_items: 2, last_removed_at: "t" }]);
    const rows = await withResolutions([
      { id: 3, status: "actioned", author_id: 82 },
      { id: 4, status: "open", author_id: 82 },
    ]);
    expect(rows[0]).toMatchObject({ resolution_preset: "removed_spam", resolution_note: "ok" });
    expect(rows[1].author_history).toEqual({ reported_items: 4, reports_total: 6, removed_items: 2, last_removed_at: "t" });
  });

  it("returns rows unchanged before 0207", async () => {
    sql.mockRejectedValue(Object.assign(new Error("no fn"), { code: "42883" }));
    const input = [{ id: 3, status: "actioned", author_id: 82 }];
    expect(await withResolutions(input)).toEqual(input);
    sql.mockReset();
  });
});
