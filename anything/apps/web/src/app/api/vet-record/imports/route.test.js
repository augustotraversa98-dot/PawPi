import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The owner's record inbox (0220). The contract this pins down: parking a proposal WRITES NO MEDICAL RECORD, it is
// gated exactly like /extract (owner-OR-Editor, consent, caps), a file nothing came out of never reaches the inbox,
// and the row belongs to whoever has to review it. The model itself is never hit — the extractor is mocked.

import { GET, POST, countRecords } from "./route";
import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { extractPetRecordsFromDocument } from "@/app/api/utils/enrichment/petRecords";
import { safeNotifyIsolated } from "@/app/api/utils/notify";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/petLogAccess", () => ({ resolvePetLogOwner: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn(async () => null) }));
vi.mock("@/app/api/utils/notify", () => ({ safeNotifyIsolated: vi.fn(async () => 1) }));
vi.mock("@/app/api/utils/enrichment/petRecords", () => ({ extractPetRecordsFromDocument: vi.fn() }));

const post = (body) =>
  new Request("http://localhost/api/vet-record/imports", { method: "POST", body: JSON.stringify(body) });

const PARKED = {
  id: 11,
  pet_id: 3,
  source: "upload",
  filename: "card.jpg",
  document_id: null,
  doc_type: "vaccination_card",
  record_count: 1,
  status: "review",
  created_at: "2026-12-17T00:00:00.000Z",
};

/** sql`` is one mock for every statement in the route: answer by what the statement asks for. */
function sqlAnswers({ parked = PARKED, pet = { name: "Buddy", locale: "en" } } = {}) {
  sql.mockImplementation(async (strings) => {
    const text = Array.isArray(strings) ? strings.join(" ") : String(strings);
    if (text.includes("INSERT INTO pet_record_imports")) return [parked];
    if (text.includes("FROM pets p")) return [pet];
    if (text.includes("FROM pet_record_imports")) return [parked];
    return [];
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  // Each test decides whether the AI key is set; never inherit one from the machine running them.
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
  resolvePetLogOwner.mockResolvedValue({ ownerUserId: 7, isOwner: true });
  sqlAnswers();
});

describe("countRecords", () => {
  it("counts every proposed row across the groups, and nothing for an empty proposal", () => {
    expect(countRecords({ vaccinations: [1, 2], medications: [3] })).toBe(3);
    expect(countRecords({})).toBe(0);
    expect(countRecords(undefined)).toBe(0);
    expect(countRecords({ vaccinations: "not an array" })).toBe(0);
  });
});

describe("POST /api/vet-record/imports", () => {
  it("401 unauthenticated", async () => {
    auth.mockResolvedValue(undefined);
    expect((await POST(post({ petId: 3, url: "u" }))).status).toBe(401);
  });

  it("400 without petId", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    expect((await POST(post({ url: "u" }))).status).toBe(400);
  });

  it("403 for a Viewer, and the file is never read", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403 });
    const res = await POST(post({ petId: 3, url: "https://x/card.jpg" }));
    expect(res.status).toBe(403);
    expect(extractPetRecordsFromDocument).not.toHaveBeenCalled();
  });

  it("412 without consent once reading is switched on, before anything is read", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    auth.mockResolvedValue({ user: { id: "a" } });
    const res = await POST(post({ petId: 3, url: "https://x/card.jpg" }));
    expect(res.status).toBe(412);
    expect(extractPetRecordsFromDocument).not.toHaveBeenCalled();
  });

  it("parks what was read and tells the owner, writing no medical record", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    extractPetRecordsFromDocument.mockResolvedValue({
      docType: "vaccination_card",
      records: { vaccinations: [{ name: "Rabies" }] },
    });

    const res = await POST(post({ petId: 3, url: "https://x/card.jpg", filename: "card.jpg" }));
    expect(res.status).toBe(201);
    expect((await res.json()).import).toMatchObject({ id: 11, status: "review" });

    const statements = sql.mock.calls.map((c) => (Array.isArray(c[0]) ? c[0].join(" ") : String(c[0])));
    expect(statements.some((s) => s.includes("INSERT INTO pet_record_imports"))).toBe(true);
    // The only write is into the inbox: no vaccination, note or any other record is created here.
    expect(statements.some((s) => /INSERT INTO (?!pet_record_imports)/.test(s))).toBe(false);

    expect(safeNotifyIsolated).toHaveBeenCalledWith(
      expect.objectContaining({ recipient: 7, actor: null, type: "record_import_ready", subjectRef: "3" }),
    );
  });

  it("a file nothing came out of is stored as empty and never rings the bell", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    extractPetRecordsFromDocument.mockResolvedValue({ docType: "other", records: {} });
    sqlAnswers({ parked: { ...PARKED, status: "empty", record_count: 0 } });

    const res = await POST(post({ petId: 3, url: "https://x/blurry.jpg" }));
    expect(res.status).toBe(201);
    expect((await res.json()).import.status).toBe("empty");
    expect(safeNotifyIsolated).not.toHaveBeenCalled();
  });

  it("the parked row belongs to whoever has to review it, not to the pet's owner", async () => {
    // A family Editor uploads for someone else's dog: the row is theirs, so their own stack is theirs to get through.
    auth.mockResolvedValue({ user: { id: "a" } });
    resolveUserId.mockResolvedValue(42);
    resolvePetLogOwner.mockResolvedValue({ ownerUserId: 7, isOwner: false });
    extractPetRecordsFromDocument.mockResolvedValue({
      docType: "lab_report",
      records: { labResults: [{ testName: "CBC" }] },
    });

    await POST(post({ petId: 3, url: "https://x/lab.pdf" }));
    const insert = sql.mock.calls.find((c) => (Array.isArray(c[0]) ? c[0].join(" ") : "").includes("INSERT INTO pet_record_imports"));
    expect(insert.slice(1)).toContain(42);
    expect(safeNotifyIsolated).toHaveBeenCalledWith(expect.objectContaining({ recipient: 42 }));
  });
});

describe("GET /api/vet-record/imports", () => {
  it("401 unauthenticated", async () => {
    auth.mockResolvedValue(undefined);
    expect((await GET(new Request("http://localhost/api/vet-record/imports"))).status).toBe(401);
  });

  it("lists only this caller's rows still waiting, read or not", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    const res = await GET(new Request("http://localhost/api/vet-record/imports"));
    expect(res.status).toBe(200);
    expect((await res.json()).imports).toHaveLength(1);
    const statement = sql.mock.calls.map((c) => (Array.isArray(c[0]) ? c[0].join(" ") : ""))[0];
    expect(statement).toContain("i.owner_user_id =");
    expect(statement).toContain("i.status IN ('pending', 'review')");
  });
});
