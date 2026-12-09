// @vitest-environment node
import { describe, it, expect, vi } from "vitest";

vi.mock("./sql", () => ({ default: vi.fn() }));
import { AUDIT_ACTIONS, cleanAuditMetadata, recordAdminAction, recordSignInEvent } from "./adminAudit.js";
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
    await recordSignInEvent({ type: "signin_success", authUserId: "5", profileId: 105 }, { query });
    await recordSignInEvent({ type: "signin_failure" }, { query });
    await recordSignInEvent({ type: "no_access", authUserId: "6", profileId: 106 }, { query });
    await recordSignInEvent({ type: "signin_rate_limited" }, { query });
    await recordSignInEvent({ type: "something_else" }, { query });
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
    await expect(recordSignInEvent({ type: "signin_failure" }, { query })).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
  });

  it("knows every action the database accepts", () => {
    expect(AUDIT_ACTIONS).toHaveLength(10);
  });
});
