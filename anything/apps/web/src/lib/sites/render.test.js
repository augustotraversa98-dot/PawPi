// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  buildJsonLd,
  escapeHtml,
  formatPrice,
  readHours,
  renderSiteHtml,
  renderSiteLlmsTxt,
  renderSiteMarkdown,
  safeUrl,
} from "./render.js";
import { readSitePatch } from "./patch.js";

const URL_ = "https://www.pawpi.info/sitio/northside-vet";

const model = (over = {}) => ({
  provider: {
    id: 1,
    slug: "northside-vet",
    name: "Northside Veterinary Clinic",
    provider_type: "vet",
    bio: "Clínica veterinaria de barrio.",
    logo_url: "https://cdn.example.com/logo.png",
    cover_image_url: "https://cdn.example.com/cover.jpg",
    instagram_url: "https://instagram.com/northside",
    google_maps_url: "https://maps.google.com/?q=northside",
    avg_rating: "4.7",
    review_count: 12,
    ...over.provider,
  },
  site: { status: "live", theme: "calido", tagline: "Cuidamos a tu perro", about: null, whatsapp: "+5491112345678", ...over.site },
  locations: over.locations ?? [
    {
      name: "Sede",
      address: "Av. Siempreviva 742, CABA",
      lat: "-34.58",
      lng: "-58.42",
      phone: "+54 11 4000-0000",
      hours_json: { mon: { open: "09:00", close: "18:00" }, sat: [{ open: "09:00", close: "13:00" }], sun: "closed" },
    },
  ],
  services: over.services ?? [{ id: 1, name: "Consulta", description: "Control general", duration_min: 30, price_cents: 2500000 }],
  products: over.products ?? [{ id: 2, name: "Alimento 3kg", description: null, image_url: "https://cdn.example.com/a.jpg", price_cents: 1899900, currency: "ARS" }],
  reviews: over.reviews ?? [{ rating: 5, body: "Excelente atención", created_at: "2026-11-01T10:00:00Z" }],
});

describe("helpers", () => {
  it("escapes HTML", () => {
    expect(escapeHtml(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
  });
  it("accepts only http(s) URLs", () => {
    expect(safeUrl("https://a.com")).toBe("https://a.com");
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl(null)).toBeNull();
  });
  it("formats ARS prices from cents", () => {
    expect(formatPrice(2500000, "es")).toBe("$ 25.000");
    expect(formatPrice(1999, "es")).toBe("$ 19,99");
    expect(formatPrice(null, "es")).toBeNull();
  });
  it("reads hours_json shapes", () => {
    const days = readHours({ mon: { open: "9", close: "18" }, tue: "closed", wed: "10:00-14:00", thu: { open: "00:00", close: "24:00" } });
    expect(days).toEqual([
      { day: "mon", allDay: false, ranges: [{ open: "09:00", close: "18:00" }] },
      { day: "tue", closed: true, ranges: [] },
      { day: "wed", allDay: false, ranges: [{ open: "10:00", close: "14:00" }] },
      { day: "thu", allDay: true, ranges: [{ open: "00:00", close: "24:00" }] },
    ]);
  });
});

describe("renderSiteHtml", () => {
  it("puts every fact in the server-rendered HTML", () => {
    const html = renderSiteHtml(model(), { lang: "es", url: URL_, bookUrl: "https://apps.apple.com/x" });
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<html lang="es-AR">');
    expect(html).toContain("<h1>Northside Veterinary Clinic</h1>");
    expect(html).toContain("Veterinaria");
    expect(html).toContain("Consulta");
    expect(html).toContain("$ 25.000");
    expect(html).toContain("Alimento 3kg");
    expect(html).toContain("Excelente atención");
    expect(html).toContain("Av. Siempreviva 742, CABA");
    expect(html).toContain("https://wa.me/5491112345678");
    expect(html).toContain(`<link rel="canonical" href="${URL_}">`);
    expect(html).toContain(`<link rel="alternate" hreflang="x-default" href="${URL_}">`);
    expect(html).toContain(`<meta property="og:url" content="${URL_}">`);
    expect(html).toContain('<meta property="og:locale" content="es_AR">');
    expect(html).toContain('<script type="application/ld+json">');
    expect(html).not.toContain("noindex");
    // No client JavaScript besides the JSON-LD data block.
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  it("renders English with ?lang=en canonical", () => {
    const html = renderSiteHtml(model(), { lang: "en", url: URL_ });
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("Veterinary clinic");
    expect(html).toContain(`<link rel="canonical" href="${URL_}?lang=en">`);
    expect(html).toContain(`<meta property="og:url" content="${URL_}?lang=en">`);
    expect(html).toContain('<meta property="og:locale" content="en_US">');
  });

  it("escapes business text and drops unsafe links", () => {
    const html = renderSiteHtml(
      model({ provider: { name: "<script>x</script>", logo_url: "javascript:alert(1)" }, services: [] }),
      { url: URL_ },
    );
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(html).not.toContain("javascript:");
  });

  it("shows an honest empty state with no reviews (no fake data)", () => {
    const html = renderSiteHtml(model({ provider: { review_count: 0, avg_rating: null }, reviews: [] }), { url: URL_ });
    expect(html).toContain("Todavía no hay reseñas");
    expect(html).not.toContain("aggregateRating");
  });

  it("marks the preview noindex with a banner", () => {
    const html = renderSiteHtml(model(), { url: URL_, preview: true });
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain("Vista previa");
    expect(html).not.toContain('rel="canonical"');
  });

  it("uses only brand colours", () => {
    for (const theme of ["calido", "clinico", "jugueton"]) {
      const html = renderSiteHtml(model({ site: { theme } }), { url: URL_ });
      const colours = new Set((html.match(/#[0-9A-Fa-f]{6}\b/g) ?? []).map((c) => c.toUpperCase()));
      for (const c of colours) {
        expect(["#FF6F61", "#3B241B", "#FFF7EF", "#FFFCF8", "#F8EBDD", "#FFD9B3", "#7A6254", "#F0E0D0"]).toContain(c);
      }
    }
  });
});

describe("buildJsonLd", () => {
  it("describes the business for search engines and AI agents", () => {
    const ld = buildJsonLd(model(), URL_);
    expect(ld["@type"]).toBe("VeterinaryCare");
    expect(ld.name).toBe("Northside Veterinary Clinic");
    expect(ld.address.streetAddress).toBe("Av. Siempreviva 742, CABA");
    expect(ld.geo).toEqual({ "@type": "GeoCoordinates", latitude: -34.58, longitude: -58.42 });
    // Self-serving reviews are not marked up (Google review-snippet policy); they stay visible on the page.
    expect(ld.aggregateRating).toBeUndefined();
    expect(ld.review).toBeUndefined();
    expect(ld.openingHoursSpecification).toHaveLength(2);
    expect(ld.hasOfferCatalog.itemListElement).toHaveLength(2);
    expect(ld.hasOfferCatalog.itemListElement[0]).toMatchObject({ price: "25000.00", priceCurrency: "ARS" });
    expect(ld.sameAs).toContain("https://instagram.com/northside");
  });

  it("maps a shop to PetStore and others to LocalBusiness", () => {
    expect(buildJsonLd(model({ provider: { provider_type: "shop" } }), URL_)["@type"]).toBe("PetStore");
    expect(buildJsonLd(model({ provider: { provider_type: "walker" } }), URL_)["@type"]).toBe("LocalBusiness");
  });

  it("cannot break out of its script tag", () => {
    const html = renderSiteHtml(model({ provider: { bio: "</script><img src=x>" }, site: { tagline: null } }), { url: URL_ });
    const block = html.slice(html.indexOf('<script type="application/ld+json">'));
    expect(block.indexOf("</script>")).toBe(block.lastIndexOf("</script>"));
  });
});

describe("markdown and llms.txt", () => {
  it("renders the same facts as markdown", () => {
    const md = renderSiteMarkdown(model(), { lang: "es", url: URL_ });
    expect(md).toContain("# Northside Veterinary Clinic");
    expect(md).toContain("- **Consulta** ($ 25.000, 30 min): Control general");
    expect(md).toContain("- Lunes: 09:00–18:00");
    expect(md).toContain("- Domingo: Cerrado");
  });
  it("maps the site in llms.txt", () => {
    const txt = renderSiteLlmsTxt(model(), URL_);
    expect(txt).toContain("# Northside Veterinary Clinic");
    expect(txt).toContain(`(${URL_}/index.md)`);
  });
});

describe("readSitePatch", () => {
  it("accepts valid changes and normalises WhatsApp", () => {
    expect(readSitePatch({ theme: "clinico", whatsapp: "+54 9 11 1234-5678", tagline: "  Hola  " })).toEqual({
      values: { theme: "clinico", whatsapp: "+5491112345678", tagline: "Hola" },
    });
    expect(readSitePatch({ about: "" })).toEqual({ values: { about: null } });
  });
  it("rejects bad input", () => {
    expect(readSitePatch({ theme: "neon" }).error).toBe("Unknown theme");
    expect(readSitePatch({ whatsapp: "abc" }).error).toBe("Invalid WhatsApp number");
    expect(readSitePatch({ status: "public" }).error).toBe("Unknown status");
    expect(readSitePatch({ tagline: "x".repeat(141) }).error).toMatch(/too long/);
    expect(readSitePatch({}).error).toBe("Nothing to update");
    expect(readSitePatch(null).error).toBe("Invalid body");
  });
});
