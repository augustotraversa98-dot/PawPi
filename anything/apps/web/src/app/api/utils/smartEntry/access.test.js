// @vitest-environment node
// canUseSmartEntry: the switch AND the allowlist (SMART_ENTRY_ALLOWED_USERS, user_profiles ids or "*"). Unset list = nobody.

import { describe, it, expect, vi, afterEach } from "vitest";
import { canUseSmartEntry, smartEntryAllowedUsers } from "./access";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const allowed = async (ids) => {
  const out = [];
  for (const id of ids) if (await canUseSmartEntry(id)) out.push(id);
  return out;
};
const PEOPLE = [1, 2, 3, 7, 42, 999];

describe("canUseSmartEntry", () => {
  it("switch off → nobody, whatever the list says", async () => {
    for (const list of [undefined, "", "1,2", "*"]) {
      vi.stubEnv("SMART_ENTRY_ENABLED", "");
      vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", list);
      expect(await allowed(PEOPLE), String(list)).toEqual([]);
    }
  });

  it.each([undefined, "", "  ", ",", " , ,", "x, y", "-1, 0, 1.5"])("switch on + list=%j → nobody (safe default)", async (list) => {
    vi.stubEnv("SMART_ENTRY_ENABLED", "1");
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", list);
    expect(await allowed(PEOPLE)).toEqual([]);
  });

  it("switch on + ids → only those ids", async () => {
    vi.stubEnv("SMART_ENTRY_ENABLED", "1");
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7");
    expect(await allowed(PEOPLE)).toEqual([7]);
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7,42");
    expect(await allowed(PEOPLE)).toEqual([7, 42]);
  });

  it('"*" → everyone signed in (never a missing profile)', async () => {
    vi.stubEnv("SMART_ENTRY_ENABLED", "true");
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", " * ");
    expect(await allowed(PEOPLE)).toEqual(PEOPLE);
    await expect(canUseSmartEntry(null)).resolves.toBe(false);
    await expect(canUseSmartEntry(undefined)).resolves.toBe(false);
  });

  it('"*" counts only on its own: inside a list it is an ignored token', async () => {
    vi.stubEnv("SMART_ENTRY_ENABLED", "1");
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "1,*");
    expect(await allowed(PEOPLE)).toEqual([1]);
  });

  it("an id given as a string still matches; a non-integer caller never does", async () => {
    vi.stubEnv("SMART_ENTRY_ENABLED", "1");
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7");
    await expect(canUseSmartEntry("7")).resolves.toBe(true);
    await expect(canUseSmartEntry("7.0x")).resolves.toBe(false);
    await expect(canUseSmartEntry(NaN)).resolves.toBe(false);
  });

  it("never logs the list or an id from it", async () => {
    const spies = ["log", "info", "warn", "error", "debug"].map((l) => vi.spyOn(console, l).mockImplementation(() => {}));
    vi.stubEnv("SMART_ENTRY_ENABLED", "1");
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "424242, junk");
    await canUseSmartEntry(424242);
    await canUseSmartEntry(5);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("smartEntryAllowedUsers (parsing)", () => {
  it('messy input "1, x,  2 ," → ids 1 and 2', () => {
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "1, x,  2 ,");
    expect([...smartEntryAllowedUsers()]).toEqual([1, 2]);
  });

  it("ignores whitespace, blanks, signs, decimals, words and ids past the integer range; keeps leading zeros as the number", () => {
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", " 3 ,,\t4\n, -5, +6, 7.0, 0, abc, 8a, 2147483648, 2147483647, 009 ");
    expect([...smartEntryAllowedUsers()]).toEqual([3, 4, 2147483647, 9]);
  });

  it('unset/empty → empty set; exactly "*" → "*"', () => {
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", undefined);
    expect(smartEntryAllowedUsers()).toEqual(new Set());
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "");
    expect(smartEntryAllowedUsers()).toEqual(new Set());
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "*");
    expect(smartEntryAllowedUsers()).toBe("*");
  });
});
