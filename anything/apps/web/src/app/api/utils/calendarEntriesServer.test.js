import { describe, it, expect, vi, beforeEach } from "vitest";

// bookForPawpiClient (0175): the business calendar → owner's PawPi app hop. `sql`, the savepoint
// wrapper and notify are mocked; the DB function itself is proven in
// test/integration/provider-book-for-client-0175.integration.test.ts.
import sql from "@/app/api/utils/sql";
import { safeNotifyIsolated } from "@/app/api/utils/notify";
import { bookForPawpiClient } from "./calendarEntriesServer";

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/requestContext", () => ({ withSavepoint: (fn) => fn() }));
vi.mock("@/app/api/utils/notify", () => ({
  safeNotifyIsolated: vi.fn(async () => 1),
  bookingNotifyBody: (o) => JSON.stringify(o),
}));
vi.mock("@/app/api/utils/email", () => ({ sendEmail: vi.fn(), redactEmail: (a) => a }));

const ENTRY = {
  kind: "appointment",
  starts_at: "2026-06-16T13:00:00.000Z",
  ends_at: "2026-06-16T13:30:00.000Z",
  client_email: "ana@example.com",
  pet_name: "Mango",
  service_id: 9,
  notes: "n",
};
const PROVIDER = { name: "Northside Vet", time_zone: "America/Argentina/Buenos_Aires" };

beforeEach(() => vi.clearAllMocks());

describe("bookForPawpiClient", () => {
  it("skips blocks and appointments without an email (no queries)", async () => {
    expect(await bookForPawpiClient({ providerId: "1", userId: 7, entry: { ...ENTRY, kind: "block" } })).toBeNull();
    expect(await bookForPawpiClient({ providerId: "1", userId: 7, entry: { ...ENTRY, client_email: null } })).toBeNull();
    expect(sql).not.toHaveBeenCalled();
  });

  it("calls the DB match with the business-zone wall clock, then notifies the owner", async () => {
    sql
      .mockResolvedValueOnce([PROVIDER])
      .mockResolvedValueOnce([{ id: 900 }])
      .mockResolvedValueOnce([{ id: 900, owner_user_id: 55, pet_id: 3 }]);
    const b = await bookForPawpiClient({ providerId: "1", userId: 7, entry: ENTRY, serviceName: "Bath" });
    expect(b).toMatchObject({ id: 900, owner_user_id: 55 });
    const args = sql.mock.calls[1].slice(1);
    expect(args).toEqual(["1", "ana@example.com", "Mango", 9, ENTRY.starts_at, ENTRY.ends_at, "2026-06-16", "10:00:00", "Bath", "n"]);
    expect(safeNotifyIsolated).toHaveBeenCalledWith(
      expect.objectContaining({ recipient: 55, actor: 7, type: "booking_confirmed", subjectRef: "900" }),
    );
    expect(JSON.parse(safeNotifyIsolated.mock.calls[0][0].body)).toEqual({
      service: "Bath",
      provider: "Northside Vet",
      date: "2026-06-16",
      time: "10:00:00",
    });
  });

  it("no match → null, no notification", async () => {
    sql.mockResolvedValueOnce([PROVIDER]).mockResolvedValueOnce([{ id: null }]);
    expect(await bookForPawpiClient({ providerId: "1", userId: 7, entry: ENTRY })).toBeNull();
    expect(safeNotifyIsolated).not.toHaveBeenCalled();
  });

  it("before 0175 (function missing) → null, not a 500", async () => {
    sql
      .mockResolvedValueOnce([PROVIDER])
      .mockRejectedValueOnce(Object.assign(new Error("function app_provider_book_for_client does not exist"), { code: "42883" }));
    expect(await bookForPawpiClient({ providerId: "1", userId: 7, entry: ENTRY })).toBeNull();
  });

  it("other DB errors still surface", async () => {
    sql.mockResolvedValueOnce([PROVIDER]).mockRejectedValueOnce(new Error("boom"));
    await expect(bookForPawpiClient({ providerId: "1", userId: 7, entry: ENTRY })).rejects.toThrow("boom");
  });
});
