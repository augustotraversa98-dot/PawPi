import { describe, it, expect } from "vitest";
import { buildPageGraph, renderSiteHtml, renderSiteMarkdown, renderSiteLlmsTxt } from "./render.js";
import { normalizeAnswer, SYSTEM_PROMPT } from "./assistant.js";
import { buildSiteSitemap } from "@/app/api/utils/siteSitemap";
import { nextSteps } from "@/app/provider/components/ProviderSiteAssistant";

const URL_ = "https://www.pawpi.info/sitio/hogar";
const model = (extra = {}) => ({
  provider: { id: 1, slug: "hogar", name: "Hogar Patitas", provider_type: "shelter", avg_rating: null, review_count: 0 },
  site: { status: "live", theme: "calido", whatsapp: "+5491112345678" },
  locations: [{ address: "Av. Siempreviva 742, Quilmes", hours_json: null }],
  services: [{ id: 5, name: "Visita", price_cents: 100000, duration_min: 30 }],
  products: [],
  reviews: [],
  pets: [{ id: 7, name: "Toto", gender: "male", size: "medium", age_years: 2, photo_urls: ["https://cdn.example.com/t.jpg"], story: "Ama correr." }],
  photos: ["https://cdn.example.com/a.jpg"],
  ...extra,
});
const ldOf = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);

describe("agent-ready business sites", () => {
  it("puts the business, its booking action, FAQ and adoptable pets in one schema.org graph", () => {
    const ld = ldOf(renderSiteHtml(model(), { url: URL_, bookUrl: "https://apps.apple.com/app/pawpi" }));
    const types = ld["@graph"].map((n) => n["@type"]);
    expect(types).toEqual(expect.arrayContaining(["AnimalShelter", "FAQPage", "ItemList"]));
    const business = ld["@graph"][0];
    expect(business.potentialAction["@type"]).toBe("ReserveAction");
    expect([business.image].flat()).toContain("https://cdn.example.com/a.jpg");
    const list = ld["@graph"].find((n) => n["@type"] === "ItemList");
    expect(list.itemListElement[0].url).toBe(`${URL_}/adoptar/7`);
    // The FAQ is only what the page shows.
    const faq = ld["@graph"].find((n) => n["@type"] === "FAQPage");
    expect(faq.mainEntity.length).toBeGreaterThanOrEqual(2);
  });

  it("gives a pet's page its own page record and breadcrumb", () => {
    const ld = ldOf(renderSiteHtml(model(), { url: URL_, petId: 7 }));
    const page = ld["@graph"].find((n) => n["@type"] === "WebPage");
    expect(page.url).toBe(`${URL_}/adoptar/7`);
    expect(page.primaryImageOfPage.url).toBe("https://cdn.example.com/t.jpg");
    expect(ld["@graph"].some((n) => n["@type"] === "BreadcrumbList")).toBe(true);
    expect(ld["@graph"].some((n) => n["@type"] === "FAQPage")).toBe(false);
  });

  it("lists the pets in index.md and llms.txt, with Spanish in llms.txt", () => {
    expect(renderSiteMarkdown(model(), { url: URL_ })).toContain(`${URL_}/adoptar/7`);
    const llms = renderSiteLlmsTxt(model(), URL_);
    expect(llms).toContain(`[Toto](${URL_}/adoptar/7)`);
    expect(llms).toContain("Español:");
  });

  it("puts each adoptable pet's page in the sites sitemap", () => {
    const xml = buildSiteSitemap([{ slug: "hogar", updated_at: "2026-12-01", pet_ids: [7, "x"] }], "https://www.pawpi.info");
    expect(xml).toContain("<loc>https://www.pawpi.info/sitio/hogar/adoptar/7</loc>");
    expect(xml).not.toContain("adoptar/x");
  });

  it("has no booking action when the business can't take bookings", () => {
    const g = buildPageGraph(model({ services: [] }), URL_, {});
    expect(g["@graph"][0].potentialAction).toBeUndefined();
  });
});

describe("site assistant: style", () => {
  it("can change fonts and the second colour, and only to known values", () => {
    const out = normalizeAnswer(
      { reply: "ok", changes: [{ kind: "set_font_pair", text: "elegante" }, { kind: "set_accent_color", text: "#1E7E86" }, { kind: "set_font_pair", text: "comic" }] },
      { site: {}, services: [] },
    );
    expect(out.changes.map((c) => [c.field, c.after])).toEqual([
      ["font_pair", "elegante"],
      ["accent_color", "#1e7e86"],
    ]);
    expect(SYSTEM_PROMPT).toContain("set_font_pair");
  });

  it("suggests next steps from what the site is missing", () => {
    const a = { next: { tagline: "T", about: "A", look: "L", services: "S", aboutBetter: "B" } };
    expect(nextSteps({}, { services: 2 }, a)).toEqual(["T", "A", "L"]);
    expect(nextSteps({ tagline: "x", about: "y", font_pair: "clasica" }, { services: 2 }, a)).toEqual(["S", "B"]);
  });
});

import { agentPet, siteToAgentJson, agentProduct } from "./agentData.js";
describe("granular data for agents", () => {
  it("gives every pet's full details in the business record, and a short pet in search", () => {
    const full = siteToAgentJson(model({ pets: [{ id: 7, name: "Toto", gender: "male", age_years: 2, size: "medium", story: "Ama correr.", good_with_kids: true, vaccination_status: "up_to_date", adoption_fee_cents: 0, photo_urls: ["https://cdn.example.com/t.jpg"], placement_type: "both" }] }), URL_);
    expect(full.pets_for_adoption[0]).toMatchObject({ name: "Toto", age_months: 24, looking_for: "adoption_or_foster", story: "Ama correr.", vaccinations: "up_to_date", adoption_fee: 0, url: `${URL_}/adoptar/7` });
    expect(full.pets_for_adoption[0].good_with.kids).toBe(true);
    const short = agentPet({ id: 7, name: "Toto", is_urgent: true }, URL_);
    expect(short.story).toBeUndefined();
    expect(short.urgent).toBe(true);
  });

  it("says when the stock was last confirmed", () => {
    expect(agentProduct({ name: "x", price_cents: 100, in_stock: true, stock_updated_at: "2026-12-10T10:00:00Z" }).stock_checked_at).toBe("2026-12-10T10:00:00Z");
  });
});
