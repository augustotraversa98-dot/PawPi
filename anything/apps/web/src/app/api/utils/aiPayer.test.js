import { describe, it, expect, vi, beforeEach } from "vitest";

// Whose shared owner allowance a paid AI call counts against (utils/aiPayer.js).

const state = vi.hoisted(() => ({ inTx: true }));
vi.mock("@/app/api/utils/sql", () => {
  const fn = vi.fn();
  return {
    default: new Proxy(fn, {
      get(target, prop) {
        if (prop === "savepoint") return state.inTx ? () => {} : undefined;
        return target[prop];
      },
    }),
  };
});
vi.mock("@/app/api/utils/requestContext", () => ({ withSavepoint: (fn) => fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({
  enforceRateLimit: vi.fn(async () => null),
  RATE_LIMITS: {
    smart_entry_parse_owner_daily: { limit: 120, windowSeconds: 86400 },
    smart_entry_parse_owner_monthly: { limit: 600, windowSeconds: 2592000 },
    smart_entry_answer_owner_daily: { limit: 180, windowSeconds: 86400 },
  },
}));

import sql from "@/app/api/utils/sql";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { aiPayers, enforceAiOwnerLimit, petIdsFrom, petIdsFromQuery } from "./aiPayer";

// pets: id → owner; grants: [petId, grantee]; owners of something
let pets;
let grants;
function db() {
  sql.mockImplementation((strings, ...values) => {
    const q = strings.join("?");
    if (q.includes("FROM pets p")) {
      const [petId, caller] = values;
      const owner = pets[petId];
      if (owner == null) return Promise.resolve([]);
      const reach = owner === caller || grants.some(([p, g]) => p === petId && g === caller);
      return Promise.resolve(reach ? [{ owner_user_id: owner }] : []);
    }
    if (q.includes("AS payer")) {
      const caller = values[0];
      const ownsPet = Object.values(pets).includes(caller);
      if (ownsPet) return Promise.resolve([{ payer: caller }]);
      const owners = grants.filter(([, g]) => g === caller).map(([p]) => pets[p]);
      return Promise.resolve([{ payer: owners.length ? Math.min(...owners) : null }]);
    }
    return Promise.resolve([]);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  state.inTx = true;
  pets = { 1: 10, 2: 10, 3: 20 };
  grants = [[1, 11], [1, 12], [3, 12]];
  db();
});

describe("aiPayers", () => {
  it("a call about a pet is paid by its owner, whoever makes it", async () => {
    expect(await aiPayers(10, [1])).toEqual([10]);
    expect(await aiPayers(11, [1])).toEqual([10]);
    expect(await aiPayers(12, [1])).toEqual([10]);
  });

  it("several pets of different owners: each owner pays once", async () => {
    expect((await aiPayers(12, [1, 3, 1])).sort()).toEqual([10, 20]);
    expect(await aiPayers(10, [1, 2])).toEqual([10]);
  });

  it("a pet the caller cannot reach is ignored: the call counts as one without a pet", async () => {
    expect(await aiPayers(11, [3])).toEqual([10]); // 11 owns nothing; shared with by 10
    expect(await aiPayers(99, [1])).toEqual([99]); // a stranger pays for themselves
  });

  it("no pet: the caller if they own one, else the owner who shared with them, else the caller", async () => {
    expect(await aiPayers(10)).toEqual([10]);
    expect(await aiPayers(11)).toEqual([10]);
    expect(await aiPayers(12)).toEqual([10]);
    expect(await aiPayers(99)).toEqual([99]);
  });

  it("a lookup failure counts the caller (never throws)", async () => {
    sql.mockRejectedValue(new Error("boom"));
    expect(await aiPayers(11, [1])).toEqual([11]);
  });
});

describe("enforceAiOwnerLimit", () => {
  const req = new Request("http://localhost/api/x");

  it("counts the owner's daily and monthly allowance with subject owner:<id>", async () => {
    expect(await enforceAiOwnerLimit("smart_entry_parse", req, 11, [1])).toBeNull();
    expect(enforceRateLimit.mock.calls.map(([b, , o]) => [b, o.subject])).toEqual([
      ["smart_entry_parse_owner_daily", "owner:10"],
      ["smart_entry_parse_owner_monthly", "owner:10"],
    ]);
  });

  it("a family with only a daily owner bucket counts just that", async () => {
    await enforceAiOwnerLimit("smart_entry_answer", req, 12);
    expect(enforceRateLimit.mock.calls.map(([b]) => b)).toEqual(["smart_entry_answer_owner_daily"]);
  });

  it("returns the 429 when the owner's allowance is used up", async () => {
    const r429 = new Response("{}", { status: 429 });
    enforceRateLimit.mockResolvedValueOnce(r429);
    expect(await enforceAiOwnerLimit("smart_entry_parse", req, 11, [1])).toBe(r429);
  });

  it("outside a request transaction (route unit tests) it does nothing, not even a query", async () => {
    state.inTx = false;
    expect(await enforceAiOwnerLimit("smart_entry_parse", req, 11, [1])).toBeNull();
    expect(sql).not.toHaveBeenCalled();
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });
});

describe("reading the pets a call names", () => {
  it("from a JSON body (petId or petIds) and from a query", () => {
    expect(petIdsFrom({ petId: 4 })).toEqual([4]);
    expect(petIdsFrom({ petIds: [1, 2] })).toEqual([1, 2]);
    expect(petIdsFrom({})).toEqual([]);
    expect(petIdsFromQuery(new Request("http://x/api/t?petId=3&petId=5"))).toEqual(["3", "5"]);
    expect(petIdsFromQuery(new Request("http://x/api/t"))).toEqual([]);
  });
});
