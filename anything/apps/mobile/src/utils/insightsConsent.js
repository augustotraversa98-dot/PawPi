// insightsConsent: the owner's "Help build anonymous pet insights" choice (server: /api/me/insights-consent, migration 0182).
//
// ON by default. When on, what the owner logs can be counted, together with at least 9 other owners, in anonymous monthly
// statistics (for example "how many Labradors aged 4-7 had a vomiting episode"). PawPi never sells data and never shows
// anyone an individual record. Turning it off appends an "off" row on the server and removes the owner from every later
// rebuild of those statistics. Never throws: Settings must always render.

export const INSIGHTS_CONSENT_PATH = "/api/me/insights-consent";

/** @returns {Promise<boolean>} the current choice; true (the default) when it cannot be read */
export async function getInsightsContribution() {
  try {
    const res = await fetch(INSIGHTS_CONSENT_PATH);
    if (!res.ok) return true;
    const data = await res.json();
    return data?.contributing !== false;
  } catch {
    return true;
  }
}

/** @returns {Promise<boolean>} whether the server saved the choice */
export async function setInsightsContribution(contributing, source = "settings") {
  try {
    const res = await fetch(INSIGHTS_CONSENT_PATH, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contributing: !!contributing, source }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
