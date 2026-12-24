// @vitest-environment node
import { describe, it, expect, vi } from "vitest";

vi.mock("./sql", () => ({ default: vi.fn() }));
import {
  AUDIT_ACTIONS,
  cleanAuditMetadata,
  createFailureBurstTracker,
  recordAdminAction,
  recordSignInEvent,
} from "./adminAudit.js";
import sql from "./sql";

describe("cleanAuditMetadata", () => {
  it("keeps only the allowed keys with scalar values (no personal data can be passed through)", () => {
    expect(
      cleanAuditMetadata({
        ban: true,
        decision: "remove",
        provider_id: 7,
        with_note: false,
        email: "x@example.com",
        note: "called them",
        reason: { nested: 1 },
        content_type: "a".repeat(100),
      }),
    ).toEqual({ ban: true, decision: "remove", provider_id: 7, with_note: false, content_type: "a".repeat(64) });
  });
});

describe("recordAdminAction", () => {
  it("does nothing outside a request transaction (route unit tests keep their queued mocks)", async () => {
    await recordAdminAction("report_remove", { targetType: "report", targetId: 1 });
    expect(sql).not.toHaveBeenCalled();
  });
});

describe("recordSignInEvent", () => {
  it("maps the sign-in events to audit actions and never passes the email", async () => {
    const query = vi.fn(async () => []);
    const tracker = createFailureBurstTracker();
    await recordSignInEvent({ type: "signin_success", authUserId: "5", profileId: 105 }, { query, tracker });
    await recordSignInEvent({ type: "signin_failure" }, { query, tracker });
    await recordSignInEvent({ type: "no_access", authUserId: "6", profileId: 106 }, { query, tracker });
    await recordSignInEvent({ type: "signin_rate_limited" }, { query, tracker });
    await recordSignInEvent({ type: "something_else" }, { query, tracker });
    const values = query.mock.calls.map((call) => call.slice(1));
    expect(values).toEqual([
      ["signin_success", "account", 105, 105],
      ["signin_failure", null, null, null],
      ["signin_no_access", "account", 106, 106],
      ["signin_rate_limited", null, null, null],
    ]);
  });

  it("never throws (a missing migration is logged, the sign-in goes on)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const query = vi.fn(async () => {
      throw new Error('function app_admin_audit_record does not exist');
    });
    const tracker = createFailureBurstTracker();
    await expect(recordSignInEvent({ type: "signin_failure" }, { query, tracker })).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
  });

  it("knows every action the database accepts", () => {
    expect(AUDIT_ACTIONS).toHaveLength(10);
  });

  it("alerts admins only once a burst of failed/rate-limited attempts crosses the threshold", async () => {
    const query = vi.fn(async () => []);
    const tracker = createFailureBurstTracker();
    const notifyAdmins = vi.fn(async () => {});
    for (let i = 0; i < 4; i++) {
      await recordSignInEvent({ type: "signin_failure" }, { query, tracker, notifyAdmins });
    }
    expect(notifyAdmins).not.toHaveBeenCalled();
    await recordSignInEvent({ type: "signin_rate_limited" }, { query, tracker, notifyAdmins });
    expect(notifyAdmins).toHaveBeenCalledTimes(1);
    expect(notifyAdmins).toHaveBeenCalledWith(5);
  });

  it("does not alert again until the cooldown passes", async () => {
    const query = vi.fn(async () => []);
    const tracker = createFailureBurstTracker();
    const notifyAdmins = vi.fn(async () => {});
    for (let i = 0; i < 5; i++) {
      await recordSignInEvent({ type: "signin_failure" }, { query, tracker, notifyAdmins });
    }
    expect(notifyAdmins).toHaveBeenCalledTimes(1);
    await recordSignInEvent({ type: "signin_failure" }, { query, tracker, notifyAdmins });
    expect(notifyAdmins).toHaveBeenCalledTimes(1);
  });

  it("never lets a failed admin alert break the sign-in flow", async () => {
    const query = vi.fn(async () => []);
    const tracker = createFailureBurstTracker();
    const notifyAdmins = vi.fn(async () => {
      throw new Error("email provider down");
    });
    for (let i = 0; i < 4; i++) {
      await recordSignInEvent({ type: "signin_failure" }, { query, tracker, notifyAdmins });
    }
    await expect(
      recordSignInEvent({ type: "signin_failure" }, { query, tracker, notifyAdmins }),
    ).resolves.toBeUndefined();
  });
});
