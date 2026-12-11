import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Confirmed email before the paid features (migration 0197). The date gate decides who is asked;
// Google/Apple and stamped addresses never are; the check fails open when it can't run.

const state = vi.hoisted(() => ({ inTx: false }));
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

import sql from "@/app/api/utils/sql";
import {
  verificationRequiredSince,
  newVerificationCode,
  hashVerificationCode,
  emailVerificationStatus,
  refuseUnverifiedEmail,
  REQUIRED_HEADER,
  REQUIRED_VALUE,
} from "./emailVerification";

const SINCE = new Date("2026-12-12T00:00:00Z");
const SAVED = process.env.EMAIL_VERIFICATION_REQUIRED_SINCE;

const row = (over = {}) => ({
  email: "new@example.com",
  stamped: false,
  oauth: false,
  profile_created: "2026-12-20T10:00:00Z",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  state.inTx = false;
  sql.mockResolvedValue([row()]);
});

afterEach(() => {
  if (SAVED === undefined) delete process.env.EMAIL_VERIFICATION_REQUIRED_SINCE;
  else process.env.EMAIL_VERIFICATION_REQUIRED_SINCE = SAVED;
});

describe("verificationRequiredSince", () => {
  it("is off when unset, empty or not a date", () => {
    expect(verificationRequiredSince({})).toBeNull();
    expect(verificationRequiredSince({ EMAIL_VERIFICATION_REQUIRED_SINCE: "" })).toBeNull();
    expect(verificationRequiredSince({ EMAIL_VERIFICATION_REQUIRED_SINCE: "soon" })).toBeNull();
  });
  it("reads an ISO date", () => {
    expect(verificationRequiredSince({ EMAIL_VERIFICATION_REQUIRED_SINCE: " 2026-12-12 " })?.toISOString()).toBe(
      SINCE.toISOString(),
    );
  });
});

describe("codes", () => {
  it("are always 6 digits", () => {
    for (let i = 0; i < 200; i++) expect(newVerificationCode()).toMatch(/^\d{6}$/);
  });
  it("hash per account, so the same code differs between people", () => {
    expect(hashVerificationCode(1, "123456")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashVerificationCode(1, "123456")).not.toBe(hashVerificationCode(2, "123456"));
    expect(hashVerificationCode(1, " 123456 ")).toBe(hashVerificationCode(1, "123456"));
  });
});

describe("emailVerificationStatus", () => {
  it("a new email account must confirm", async () => {
    expect(await emailVerificationStatus(5, { since: SINCE })).toEqual({
      email: "new@example.com",
      verified: false,
      required: true,
    });
  });
  it("an account from before the cut-off is never asked", async () => {
    sql.mockResolvedValue([row({ profile_created: "2026-11-01T00:00:00Z" })]);
    expect((await emailVerificationStatus(5, { since: SINCE })).required).toBe(false);
  });
  it("no profile yet counts as new", async () => {
    sql.mockResolvedValue([row({ profile_created: null })]);
    expect((await emailVerificationStatus(5, { since: SINCE })).required).toBe(true);
  });
  it("Google/Apple and stamped addresses are confirmed", async () => {
    sql.mockResolvedValue([row({ oauth: true })]);
    expect(await emailVerificationStatus(5, { since: SINCE })).toMatchObject({ verified: true, required: false });
    sql.mockResolvedValue([row({ stamped: true })]);
    expect(await emailVerificationStatus(5, { since: SINCE })).toMatchObject({ verified: true, required: false });
  });
  it("nobody is required when the flag is off", async () => {
    expect((await emailVerificationStatus(5, { since: null })).required).toBe(false);
  });
});

describe("refuseUnverifiedEmail", () => {
  it("does nothing (and no query) when the flag is off", async () => {
    delete process.env.EMAIL_VERIFICATION_REQUIRED_SINCE;
    state.inTx = true;
    expect(await refuseUnverifiedEmail(5)).toBeNull();
    expect(sql).not.toHaveBeenCalled();
  });
  it("does nothing outside a request transaction", async () => {
    process.env.EMAIL_VERIFICATION_REQUIRED_SINCE = "2026-12-12";
    expect(await refuseUnverifiedEmail(5)).toBeNull();
    expect(sql).not.toHaveBeenCalled();
  });
  it("answers 403 with the sheet header for a new unconfirmed account", async () => {
    process.env.EMAIL_VERIFICATION_REQUIRED_SINCE = "2026-12-12";
    state.inTx = true;
    const res = await refuseUnverifiedEmail(5);
    expect(res.status).toBe(403);
    expect(res.headers.get(REQUIRED_HEADER)).toBe(REQUIRED_VALUE);
    const body = await res.json();
    expect(body.code).toBe("email_unverified");
    expect(body.message_es).toBeTruthy();
  });
  it("lets a confirmed account through", async () => {
    process.env.EMAIL_VERIFICATION_REQUIRED_SINCE = "2026-12-12";
    state.inTx = true;
    sql.mockResolvedValue([row({ stamped: true })]);
    expect(await refuseUnverifiedEmail(5)).toBeNull();
  });
  it("fails open when the check errors (e.g. before 0197)", async () => {
    process.env.EMAIL_VERIFICATION_REQUIRED_SINCE = "2026-12-12";
    state.inTx = true;
    sql.mockRejectedValue(new Error("relation does not exist"));
    expect(await refuseUnverifiedEmail(5)).toBeNull();
  });
});
