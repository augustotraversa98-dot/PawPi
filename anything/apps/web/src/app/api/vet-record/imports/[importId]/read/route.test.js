import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Reading a document that ARRIVED by mail (0221). It waits as `pending` precisely because reading needs a person's
// permission, so this route goes through the same gate an upload does, claims the row so nothing is read (or paid
// for) twice, and still writes no medical record.

import { POST } from "./route";
import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { extractPetRecordsFromDocument } from "@/app/api/utils/enrichment/petRecords";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/petLogAccess", () => ({ resolvePetLogOwner: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn(async () => null) }));
vi.mock("@/app/api/utils/enrichment/petRecords", () => ({ extractPetRecordsFromDocument: vi.fn() }));
vi.mock("@/app/api/utils/mediaAccess", () => ({ createSignedMediaUrl: vi.fn(async (k) => `https://signed/${k}`) }));

const params = { params: { importId: "99" } };
const post = (body = { aiConsent: true }) =>
  new Request("http://localhost/api/vet-record/imports/99/read", { method: "POST", body: JSON.stringify(body) });
const statements = () => sql.mock.calls.map((c) => (Array.isArray(c[0]) ? c[0].join(" ") : String(c[0])));

const PENDING = { id: 99, pet_id: 3, filename: "certificate.pdf", document_id: 55, file_url: "pets/3/x.pdf" };

function sqlAnswers({ pending = PENDING, updated = { id: 99, pet_id: 3, status: "review", record_count: 2, doc_type: "vaccination_card" } } = {}) {
  sql.mockImplementation(async (strings) => {
    const text = Array.isArray(strings) ? strings.join(" ") : String(strings);
    if (text.includes("UPDATE pet_record_imports")) return updated ? [updated] : [];
    if (text.includes("FROM pet_record_imports")) return pending ? [pending] : [];
    return [];
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth.mockResolvedValue({ user: { id: "a" } });
  resolveUserId.mockResolvedValue(7);
  resolvePetLogOwner.mockResolvedValue({ ownerUserId: 7, isOwner: true });
  extractPetRecordsFromDocument.mockResolvedValue({
    docType: "vaccination_card",
    records: { vaccinations: [{ name: "Rabies" }, { name: "Parvo" }] },
  });
  sqlAnswers();
});

describe("POST /api/vet-record/imports/[importId]/read", () => {
  it("401 unauthenticated, and nothing is read", async () => {
    auth.mockResolvedValue(undefined);
    expect((await POST(post(), params)).status).toBe(401);
    expect(extractPetRecordsFromDocument).not.toHaveBeenCalled();
  });

  it("404 when there is no row of this caller's still waiting to be read", async () => {
    sqlAnswers({ pending: null });
    expect((await POST(post(), params)).status).toBe(404);
    expect(extractPetRecordsFromDocument).not.toHaveBeenCalled();
  });

  it("claims only a pending row, so one document is never read (or paid for) twice", async () => {
    await POST(post(), params);
    const claim = statements().find((s) => s.includes("FROM pet_record_imports"));
    expect(claim).toContain("i.status = 'pending'");
    expect(claim).toContain("i.owner_user_id =");
    const update = statements().find((s) => s.includes("UPDATE pet_record_imports"));
    expect(update).toContain("status = 'pending'");
  });

  it("412 without the person's permission once reading is switched on", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    const res = await POST(post({}), params);
    expect(res.status).toBe(412);
    expect(extractPetRecordsFromDocument).not.toHaveBeenCalled();
  });

  it("403 for someone who may not add records to this dog", async () => {
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403 });
    expect((await POST(post(), params)).status).toBe(403);
    expect(extractPetRecordsFromDocument).not.toHaveBeenCalled();
  });

  it("stores what was read and moves the row to review, writing no medical record", async () => {
    const res = await POST(post(), params);
    expect(res.status).toBe(200);
    expect((await res.json()).import).toMatchObject({ status: "review", record_count: 2 });
    expect(statements().some((s) => /INSERT INTO/.test(s))).toBe(false);
  });

  it("a document that said nothing usable becomes empty, not review", async () => {
    extractPetRecordsFromDocument.mockResolvedValue({ docType: "other", records: {} });
    sqlAnswers({ updated: { id: 99, pet_id: 3, status: "empty", record_count: 0, doc_type: "other" } });
    const res = await POST(post(), params);
    expect((await res.json()).import.status).toBe("empty");
  });

  it("reads the stored file through a short-lived signed URL, not a bare key", async () => {
    await POST(post(), params);
    expect(extractPetRecordsFromDocument).toHaveBeenCalledWith(
      expect.objectContaining({ url: "https://signed/pets/3/x.pdf", filename: "certificate.pdf" }),
    );
  });

  it("409 when the file behind the row is gone", async () => {
    sqlAnswers({ pending: { ...PENDING, file_url: null } });
    expect((await POST(post(), params)).status).toBe(409);
  });
});
