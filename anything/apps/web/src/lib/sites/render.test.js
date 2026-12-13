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
  SITE_THEMES,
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

  it("uses the business's own colour for its buttons and hero, with PawPi text on it and a PawPi footer", () => {
    const html = renderSiteHtml(model({ site: { theme: "calido", brand_color: "#0b2e59" } }), { url: URL_ });
    expect(html).toContain(".btn.primary{background:#0b2e59;color:#FFF7EF}");
    expect(html).not.toContain("background:#FF6F61");
    expect(html).toContain("footer a{font-weight:800;color:#3B241B}");
    const light = renderSiteHtml(model({ site: { brand_color: "#ffe066" } }), { url: URL_ });
    expect(light).toContain(".btn.primary{background:#ffe066;color:#3B241B}");
  });

  it("ignores a stored colour that is not a hex colour", () => {
    const html = renderSiteHtml(model({ site: { brand_color: "red}body{display:none" } }), { url: URL_ });
    expect(html).not.toContain("red}body{display:none");
    expect(html).not.toContain("body{display:none");
    expect(html).toContain(".btn.primary{background:#FF6F61");
  });
});

describe("landing-page layout", () => {
  it("has a sticky nav, section anchors, a phone action bar and motion only behind reduced-motion", () => {
    const html = renderSiteHtml(model(), { lang: "es", url: URL_, bookUrl: "https://apps.apple.com/x" });
    expect(html).toContain('<nav class="nav"');
    expect(html).toContain('href="#servicios"');
    expect(html).toContain('<div class="mbar">');
    expect(html).toContain("@media (prefers-reduced-motion:no-preference)");
    expect(html).toContain("@supports (animation-timeline:view())");
    // Every keyframe animation is declared inside the no-preference block.
    const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
    const before = css.slice(0, css.indexOf("@media (prefers-reduced-motion:no-preference)"));
    expect(before).not.toMatch(/animation:/);
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  it("leaves out what the business has not filled in (no empty sections)", () => {
    const html = renderSiteHtml(model({ services: [], products: [], site: { whatsapp: null, about: null }, provider: { bio: null } }), {
      lang: "en",
      url: URL_,
    });
    expect(html).not.toContain('id="servicios"');
    expect(html).not.toContain('id="productos"');
    expect(html).not.toContain('id="nosotros"');
    expect(html).not.toContain('class="marquee"');
    expect(html).not.toContain("wa.me");
  });
});

describe("templates", () => {
  it("renders each look as its own layout from the same facts", () => {
    const html = (theme) => renderSiteHtml(model({ site: { theme } }), { lang: "es", url: URL_, bookUrl: "https://apps.apple.com/x" });
    const modern = html("calido");
    const editorial = html("clinico");
    const shop = html("jugueton");
    expect(modern).toContain('<body class="l-calido');
    expect(modern).toContain('class="big ');
    expect(editorial).toContain('<body class="l-clinico');
    expect(editorial).toContain('class="ed-row');
    expect(editorial).toContain('class="ed-quote');
    expect(shop).toContain('<body class="l-jugueton');
    // The shop is a catalogue: search, category tabs, a product grid.
    expect(shop).toContain('class="sh-search"');
    expect(shop).toContain('class="pc-grid"');
    // Products come before services in the shop layout.
    expect(shop.indexOf('id="productos"')).toBeLessThan(shop.indexOf('id="servicios"'));
    for (const page of [modern, editorial, shop]) {
      expect(page).toContain("<h1>Northside Veterinary Clinic</h1>");
      expect(page).toContain("$ 25.000");
      expect(page).toContain("Excelente atención");
      expect(page).toContain("Av. Siempreviva 742, CABA");
      expect(page.match(/<script/g)).toHaveLength(1);
    }
  });

  it("shows only real numbers in the stats rows", () => {
    const html = renderSiteHtml(model({ site: { theme: "jugueton" }, provider: { review_count: 0, avg_rating: null }, products: [] }), { url: URL_ });
    expect(html).not.toContain("Puntaje promedio");
    // A lone "1 Servicios" is not a number worth a headline: thin counts are left out.
    expect(html).not.toContain("<span>Servicios</span></div>");
  });
});

describe("sparse listings (one service, no photo, no reviews)", () => {
  const sparse = (theme) =>
    model({ site: { theme, tagline: null, about: null }, provider: { cover_image_url: null, bio: null, review_count: 0, avg_rating: null }, products: [], reviews: [] });
  const openSlots = {
    time_zone: "America/Argentina/Buenos_Aires",
    slots: [
      { start: "2026-12-14T12:00:00.000Z" },
      { start: "2026-12-14T12:30:00.000Z" },
      { start: "2026-12-15T13:00:00.000Z" },
    ],
  };
  const now = new Date("2026-12-13T13:00:00Z");

  it("fills the hero with a visit card: real free times, where, and the starting price", () => {
    for (const theme of SITE_THEMES) {
      const html = renderSiteHtml(sparse(theme), { url: URL_, bookUrl: "https://apps.apple.com/app/pawpi", openSlots, now });
      expect(html).toContain('<aside class="visit"');
      expect(html).toContain("Próximos turnos libres");
      expect(html).toContain("<b>Mañana</b>");
      expect(html).toContain(">09:00</a>");
      expect(html).toContain("<b>Mar 15</b>");
      expect(html).toContain(">10:00</a>");
      expect(html).not.toContain('class="bd-mono"');
    }
  });

  it("leaves the free times out when there are none, and never invents them", () => {
    const html = renderSiteHtml(sparse("calido"), { url: URL_, bookUrl: "https://apps.apple.com/app/pawpi", now });
    expect(html).not.toContain("Próximos turnos libres");
  });

  it("writes a plain first line, the booking steps and questions answered from the listing", () => {
    const html = renderSiteHtml(sparse("calido"), { url: URL_, bookUrl: "https://apps.apple.com/app/pawpi", openSlots, now });
    expect(html).toContain('class="lede in3"');
    expect(html).toContain("Reservá en <span");
    expect(html).toContain("<summary>¿Dónde están?</summary>");
    expect(html).toContain("¿cuánto cuesta?</summary>");
    expect(html).toContain("<summary>¿Cómo reservo un turno?</summary>");
    const en = renderSiteHtml(sparse("calido"), { lang: "en", url: URL_, bookUrl: "https://apps.apple.com/app/pawpi", openSlots, now });
    expect(en).toContain("Next free appointments");
    expect(en).toContain("<summary>Where are you?</summary>");
  });

  it("uses the self-hosted title and body fonts", () => {
    const html = renderSiteHtml(sparse("clinico"), { url: URL_ });
    expect(html).toContain("/fonts/yeseva-one-latin-400-normal.woff2");
    expect(html).toContain("/fonts/lato-latin-400-normal.woff2");
    expect(html).not.toContain("fonts.googleapis.com");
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
    expect(readSitePatch({ brand_color: "#0B2E59" })).toEqual({ values: { brand_color: "#0b2e59" } });
    expect(readSitePatch({ brand_color: null })).toEqual({ values: { brand_color: null } });
  });
  it("rejects bad input", () => {
    expect(readSitePatch({ theme: "neon" }).error).toBe("Unknown theme");
    expect(readSitePatch({ whatsapp: "abc" }).error).toBe("Invalid WhatsApp number");
    expect(readSitePatch({ status: "public" }).error).toBe("Unknown status");
    expect(readSitePatch({ brand_color: "blue" }).error).toBe("Invalid colour");
    expect(readSitePatch({ tagline: "x".repeat(141) }).error).toMatch(/too long/);
    expect(readSitePatch({}).error).toBe("Nothing to update");
    expect(readSitePatch(null).error).toBe("Invalid body");
  });
});

describe("agent-ready structured data", () => {
  const shop = (over = {}) =>
    model({
      provider: { provider_type: "shop", name: "Pet Shop Palermo" },
      products: [
        { id: 1, name: "Alimento perro 15kg", brand: "Royal Canin", category: "food", price_cents: 4500000, currency: "ARS", in_stock: true },
        { id: 2, name: "Collar", brand: null, category: null, price_cents: 500000, currency: "ARS", in_stock: false },
      ],
      locations: [
        { name: "Palermo", address: "Thames 1000", lat: "-34.59", lng: "-58.43", phone: "+54 11 1", hours_json: { mon: "09:00-18:00" } },
        { name: "Belgrano", address: "Cabildo 2000", lat: "-34.56", lng: "-58.46", phone: "+54 11 2", hours_json: { sat: "10:00-14:00" } },
      ],
      ...over,
    });

  it("states InStock only when PawPi knows it, with brand and category", () => {
    const offers = buildJsonLd(shop(), URL_).hasOfferCatalog.itemListElement.filter((o) => o.itemOffered["@type"] === "Product");
    expect(offers[0]).toMatchObject({
      availability: "https://schema.org/InStock",
      itemOffered: { brand: { "@type": "Brand", name: "Royal Canin" }, category: "food" },
    });
    expect(offers[1].availability).toBeUndefined();
    expect(offers[1].itemOffered.brand).toBeUndefined();
  });

  it("describes every branch with its own address and hours", () => {
    const data = buildJsonLd(shop(), URL_);
    expect(data["@type"]).toBe("PetStore");
    expect(data.address.streetAddress).toBe("Thames 1000");
    expect(data.department).toHaveLength(1);
    expect(data.department[0]).toMatchObject({
      "@type": "PetStore",
      "@id": `${URL_}#location-2`,
      name: "Pet Shop Palermo · Belgrano",
      telephone: "+54 11 2",
      address: { streetAddress: "Cabildo 2000" },
      openingHoursSpecification: [{ dayOfWeek: "https://schema.org/Saturday", opens: "10:00", closes: "14:00" }],
    });
  });

  it("shows brand, stock and every branch on the page and in markdown", () => {
    const html = renderSiteHtml(shop(), { lang: "es", url: URL_ });
    expect(html).toContain("Royal Canin");
    expect(html).toContain("En stock");
    expect(html).toContain("Cabildo 2000");
    expect(html).toContain("<h3>Belgrano</h3>");
    const md = renderSiteMarkdown(shop(), { lang: "en", url: URL_ });
    expect(md).toContain("Royal Canin, In stock");
    expect(md).toContain("### Belgrano");
    expect(md).not.toMatch(/Collar[^\n]*In stock/);
  });

  it("points agents from llms.txt to the JSON record and the directory", () => {
    const txt = renderSiteLlmsTxt(shop(), URL_);
    expect(txt).toContain(`${URL_}/data.json`);
    expect(txt).toContain("https://www.pawpi.info/sitios.json");
    expect(txt).toContain("https://www.pawpi.info/mcp");
  });
});

describe("storefronts", () => {
  const pets = [
    { id: 11, name: "Toto", breed: "Mestizo", age_years: 2, gender: "male", size: "medium", photo_urls: ["https://cdn.example.com/t1.jpg", "https://cdn.example.com/t2.jpg"], story: "Llegó en invierno.\n\nAma correr.", good_with_kids: true, vaccination_status: "up_to_date", adoption_fee_cents: 0, placement_type: "adopt", is_urgent: false },
    { id: 12, name: "Mora", age_months: 8, gender: "female", size: "small", photo_urls: [], good_with_kids: false, placement_type: "foster", is_urgent: true, adoption_fee_cents: 0 },
  ];
  const shelter = (over = {}) => ({ ...model({ provider: { provider_type: "shelter" }, ...over }), pets });

  it("shows adoptable pets as cards with filters as plain links", () => {
    const html = renderSiteHtml(shelter(), { url: URL_, bookUrl: "https://apps.apple.com/x" });
    expect(html).toContain('id="adoptar"');
    expect(html).toContain('href="/sitio/northside-vet/adoptar/11"');
    expect(html).toContain("Macho · 2 años · Mediano");
    expect(html).toContain('href="/sitio/northside-vet?f=urgent#adoptar"');
    const urgent = renderSiteHtml(shelter(), { url: URL_, petFilter: "urgent" });
    expect(urgent).toContain("/adoptar/12");
    expect(urgent).not.toContain('href="/sitio/northside-vet/adoptar/11"');
    expect(urgent.match(/<script/g)).toHaveLength(1);
  });

  it("renders one pet's page with a photo board, facts, the shelter and the story", () => {
    const html = renderSiteHtml(shelter(), { url: URL_, bookUrl: "https://apps.apple.com/x", petId: 11 });
    expect(html).toContain("<h1>Toto</h1>");
    expect(html).toContain('class="board n2"');
    expect(html).toContain("Vacunas al día");
    expect(html).toContain("Ama correr.");
    expect(html).toContain(`<link rel="canonical" href="${URL_}/adoptar/11">`);
    expect(html).toContain("Quiero adoptar");
    expect(renderSiteHtml(shelter(), { url: URL_, petId: 12 })).toContain("Quiero ser tránsito");
    expect(renderSiteHtml(shelter(), { url: URL_, petId: 99 })).toBeNull();
  });

  it("searches the shop catalogue on the server", () => {
    const shop = (q) =>
      renderSiteHtml(
        model({
          site: { theme: "jugueton" },
          products: [
            { id: 1, name: "Alimento 3kg", category: "food", price_cents: 1899900, in_stock: true },
            { id: 2, name: "Pelota", category: "toys", price_cents: 500000, in_stock: false },
          ],
        }),
        { url: URL_, bookUrl: "https://apps.apple.com/x", query: q },
      );
    const all = shop("");
    expect(all).toContain('href="/sitio/northside-vet?c=alimento#productos"');
    expect(all).toContain('href="/sitio/northside-vet?c=juguetes#productos"');
    expect(all).toContain("Sin stock");
    const found = shop("pelo");
    expect(found).toContain("Resultados para “pelo”");
    expect(found).toContain("Pelota");
    expect(found).not.toContain("Alimento 3kg</h3>");
    expect(shop("zzz")).toContain("No encontramos productos");
  });
});
