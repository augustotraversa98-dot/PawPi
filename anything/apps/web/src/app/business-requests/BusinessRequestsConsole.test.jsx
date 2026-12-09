import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

// The business-requests screen: pending "this is my business" claims, approve / reject with an optional note. All data and
// gating come from the admin-only /api/admin/provider-claims, mocked here through global.fetch.

import BusinessRequestsConsole from "./BusinessRequestsConsole";

const FILED = new Date().toISOString();

const PENDING = [
  {
    id: 11,
    provider_id: 300,
    claimant_user_profile_id: 71,
    status: "pending",
    method: "phone",
    note: "I am the owner, call me",
    evidence: { website: "https://clinicasur.example", phone: "+54 11 5555 0000" },
    decision_note: null,
    created_at: FILED,
    decided_at: null,
    decided_by: null,
    provider_name: "Clínica Sur",
    provider_slug: "clinica-sur",
    provider_type: "vet",
    provider_claim_status: "unclaimed",
    claimant_username: "ana_vet",
    claimant_full_name: "Ana Pérez",
  },
];

const DECIDED = [
  {
    ...PENDING[0],
    id: 12,
    status: "rejected",
    decision_note: "Could not verify",
    decided_at: FILED,
    evidence: { website: "https://clinicasur.example", decision_note: "Could not verify" },
  },
];

function jsonRes(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

let fetchMock;
function mockFetch(handler) {
  fetchMock = vi.fn(handler);
  global.fetch = fetchMock;
}

beforeEach(() => {
  Object.defineProperty(window.navigator, "language", { value: "en-US", configurable: true });
});
afterEach(() => vi.restoreAllMocks());

describe("BusinessRequestsConsole — access", () => {
  it("a non-admin (403) sees a no-access state and NO claim data", async () => {
    mockFetch(async () => jsonRes(403, { error: "Forbidden" }));
    render(<BusinessRequestsConsole />);
    expect(await screen.findByText(/don't have access/i)).toBeInTheDocument();
    expect(screen.queryByTestId("claim-card")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /approve/i })).not.toBeInTheDocument();
  });

  it("an unauthenticated caller (401) is sent to sign in and back here", async () => {
    mockFetch(async () => jsonRes(401, { error: "Unauthorized" }));
    render(<BusinessRequestsConsole />);
    expect(await screen.findByText(/please sign in/i)).toBeInTheDocument();
    expect(screen.getByText(/go to sign in/i).closest("a")).toHaveAttribute(
      "href",
      "/signin?callbackUrl=%2Fbusiness-requests",
    );
  });

  it("a server error shows a retry, not a blank page", async () => {
    mockFetch(async () => jsonRes(500, { error: "x" }));
    render(<BusinessRequestsConsole />);
    expect(await screen.findByText(/couldn't load/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});

describe("BusinessRequestsConsole — the queue", () => {
  it("asks for the pending claims first and shows an empty state, with no fake rows", async () => {
    mockFetch(async () => jsonRes(200, { claims: [] }));
    render(<BusinessRequestsConsole />);
    expect(await screen.findByText(/nothing here/i)).toBeInTheDocument();
    // (the nav also asks /api/admin/me for the sections to show; the queue's own first read is the pending tab)
    expect(fetchMock.mock.calls.map(([url]) => url).find((url) => url.startsWith("/api/admin/provider-claims"))).toBe(
      "/api/admin/provider-claims?status=pending",
    );
    expect(screen.queryByTestId("claim-card")).not.toBeInTheDocument();
  });

  it("shows the business, the requester, the method, their note and the evidence they sent", async () => {
    mockFetch(async () => jsonRes(200, { claims: PENDING }));
    render(<BusinessRequestsConsole />);
    const card = await screen.findByTestId("claim-card");
    const c = within(card);
    expect(c.getByText("Clínica Sur")).toBeInTheDocument();
    expect(c.getByText("vet")).toBeInTheDocument();
    expect(c.getByText(/@ana_vet/)).toBeInTheDocument();
    expect(c.getByText(/Ana Pérez/)).toBeInTheDocument();
    expect(c.getByText(/Verification method:/).closest("p")).toHaveTextContent("Verification method: phone");
    expect(c.getByText(/I am the owner, call me/)).toBeInTheDocument();
    expect(c.getByText(/clinicasur\.example/)).toBeInTheDocument();
    expect(c.getByText(/\+54 11 5555 0000/)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /pending \(1\)/i })).toBeInTheDocument();
  });

  it("shows the reviewer's earlier note on a decided claim, once, and no action buttons", async () => {
    mockFetch(async () => jsonRes(200, { claims: DECIDED }));
    render(<BusinessRequestsConsole />);
    fireEvent.click(await screen.findByRole("tab", { name: /rejected/i }));
    const card = await screen.findByTestId("claim-card");
    expect(within(card).getAllByText(/Could not verify/)).toHaveLength(1);
    expect(within(card).queryByRole("button", { name: /approve|reject/i })).not.toBeInTheDocument();
  });

  it("switching tabs refetches with that status", async () => {
    mockFetch(async () => jsonRes(200, { claims: [] }));
    render(<BusinessRequestsConsole />);
    await screen.findByText(/nothing here/i);
    fireEvent.click(screen.getByRole("tab", { name: /approved/i }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some((c) => c[0] === "/api/admin/provider-claims?status=approved")).toBe(true),
    );
  });

  it("defaults to English and toggles to Spanish", async () => {
    mockFetch(async () => jsonRes(200, { claims: PENDING }));
    render(<BusinessRequestsConsole />);
    expect(await screen.findByRole("heading", { name: /business requests/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /toggle language/i }));
    expect(await screen.findByRole("heading", { name: /solicitudes de negocios/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /aprobar/i })).toBeInTheDocument();
  });
});

describe("BusinessRequestsConsole — deciding", () => {
  const decisionCall = () => fetchMock.mock.calls.find((c) => c[1]?.method === "POST");

  function handler(extra) {
    return async (url, init) => {
      if (init?.method === "POST") return extra ? extra(url, init) : jsonRes(200, { claim: { id: 11 } });
      return jsonRes(200, { claims: PENDING });
    };
  }

  it("approving asks for a confirmation first (it hands the business over), then POSTs the decision and refreshes", async () => {
    mockFetch(handler());
    render(<BusinessRequestsConsole />);
    fireEvent.click(await screen.findByRole("button", { name: /^approve$/i }));
    expect(decisionCall()).toBeUndefined(); // nothing sent yet
    expect(screen.getByText(/become the owner/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/note/i), { target: { value: "Verified by phone" } });
    fireEvent.click(screen.getByRole("button", { name: /confirm approval/i }));

    await waitFor(() => expect(decisionCall()).toBeDefined());
    const [url, init] = decisionCall();
    expect(url).toBe("/api/admin/provider-claims/11/decision");
    expect(JSON.parse(init.body)).toEqual({ decision: "approve", note: "Verified by phone" });
    // refreshed afterwards
    await waitFor(() => expect(fetchMock.mock.calls.filter((c) => !c[1]?.method).length).toBeGreaterThanOrEqual(2));
  });

  it("rejecting sends the optional note, or none", async () => {
    mockFetch(handler());
    render(<BusinessRequestsConsole />);
    fireEvent.click(await screen.findByRole("button", { name: /^reject$/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm rejection/i }));
    await waitFor(() => expect(decisionCall()).toBeDefined());
    expect(JSON.parse(decisionCall()[1].body)).toEqual({ decision: "reject" });
  });

  it("cancel backs out without sending anything", async () => {
    mockFetch(handler());
    render(<BusinessRequestsConsole />);
    fireEvent.click(await screen.findByRole("button", { name: /^approve$/i }));
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(decisionCall()).toBeUndefined();
    expect(screen.getByRole("button", { name: /^approve$/i })).toBeInTheDocument();
  });

  it("shows the server's message when the claim was already decided (409)", async () => {
    mockFetch(handler(async () => jsonRes(409, { error: "Claim is approved; only pending claims can be decided." })));
    render(<BusinessRequestsConsole />);
    fireEvent.click(await screen.findByRole("button", { name: /^reject$/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm rejection/i }));
    expect(await screen.findByText(/only pending claims can be decided/i)).toBeInTheDocument();
  });

  it("surfaces a network failure without crashing", async () => {
    mockFetch(async (url, init) => {
      if (init?.method === "POST") throw new Error("offline");
      return jsonRes(200, { claims: PENDING });
    });
    render(<BusinessRequestsConsole />);
    fireEvent.click(await screen.findByRole("button", { name: /^reject$/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm rejection/i }));
    expect(await screen.findByText(/network error/i)).toBeInTheDocument();
  });
});
