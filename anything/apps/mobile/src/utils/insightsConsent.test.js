import { getInsightsContribution, setInsightsContribution, INSIGHTS_CONSENT_PATH } from "./insightsConsent";

const ok = (body) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

describe("insightsConsent", () => {
  beforeEach(() => {
    global.fetch = jest.fn();
  });

  it("reads the server choice; on by default when unknown or unreachable", async () => {
    fetch.mockReturnValueOnce(ok({ contributing: false }));
    expect(await getInsightsContribution()).toBe(false);
    fetch.mockReturnValueOnce(Promise.resolve({ ok: false }));
    expect(await getInsightsContribution()).toBe(true);
    fetch.mockReturnValueOnce(Promise.reject(new Error("offline")));
    expect(await getInsightsContribution()).toBe(true);
  });

  it("saves with PUT and reports failure without throwing", async () => {
    fetch.mockReturnValueOnce(ok({}));
    expect(await setInsightsContribution(false)).toBe(true);
    expect(fetch).toHaveBeenCalledWith(INSIGHTS_CONSENT_PATH, expect.objectContaining({ method: "PUT" }));
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ contributing: false, source: "settings" });
    fetch.mockReturnValueOnce(Promise.reject(new Error("offline")));
    expect(await setInsightsContribution(true)).toBe(false);
  });
});
