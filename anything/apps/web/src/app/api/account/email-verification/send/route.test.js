import { describe, it, expect, vi, beforeEach } from "vitest";

// POST /api/account/email-verification/send — emails a 6-digit code (migration 0197).

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/app/api/utils/email", () => ({ sendEmail: vi.fn() }));

import { POST, maskEmail } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { sendEmail } from "@/app/api/utils/email";

const post = (body = {}) =>
  new Request("http://localhost/api/account/email-verification/send", { method: "POST", body: JSON.stringify(body) });

function mockDb({ status = { email: "tats@example.com", stamped: false, oauth: false }, codeId = 9 } = {}) {
  sql.mockReset();
  sql.mockImplementation((strings) => {
    const q = strings.join(" ");
    if (q.includes("FROM auth_users")) return Promise.resolve(status ? [{ profile_created: null, ...status }] : []);
    if (q.includes("app_create_email_verification_code")) return Promise.resolve([{ id: codeId }]);
    return Promise.resolve([]);
  });
}
const createCalls = () => sql.mock.calls.filter(([s]) => s.join(" ").includes("app_create_email_verification_code"));

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({ user: { id: 42 } });
  enforceRateLimit.mockResolvedValue(null);
  sendEmail.mockResolvedValue({ sent: true });
  mockDb();
});

describe("POST /api/account/email-verification/send", () => {
  it("401 when signed out", async () => {
    auth.mockResolvedValue(null);
    expect((await POST(post())).status).toBe(401);
  });

  it("sends a code to the account's own address and masks it in the answer", async () => {
    const res = await POST(post({ lang: "es" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true, email: "t***@example.com" });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toBe("tats@example.com");
    const code = mail.text.match(/\b\d{6}\b/)?.[0];
    expect(code).toBeTruthy();
    // Only the hash reaches the database, never the code itself.
    const args = createCalls()[0].slice(1);
    expect(args).not.toContain(code);
    expect(enforceRateLimit).toHaveBeenCalledWith("email_verify_send", expect.anything(), { subject: "auth:42" });
  });

  it("already confirmed: nothing sent, no throttle spent", async () => {
    mockDb({ status: { email: "tats@example.com", stamped: false, oauth: true } });
    expect(await (await POST(post())).json()).toEqual({ verified: true });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });

  it("400 no_email for an account without an address", async () => {
    mockDb({ status: { email: null, stamped: false, oauth: false } });
    const res = await POST(post());
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("no_email");
  });

  it("rate limited: returns the 429 and creates nothing", async () => {
    enforceRateLimit.mockResolvedValue(new Response("{}", { status: 429 }));
    expect((await POST(post())).status).toBe(429);
    expect(createCalls()).toHaveLength(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("database throttle (null id): still says sent, sends no email", async () => {
    mockDb({ codeId: null });
    expect((await (await POST(post())).json()).sent).toBe(true);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("maskEmail", () => {
  it("keeps the first letter and the domain", () => {
    expect(maskEmail("augusto@gmail.com")).toBe("a***@gmail.com");
    expect(maskEmail("nope")).toBe("***");
  });
});
