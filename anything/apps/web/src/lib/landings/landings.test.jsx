import { describe, it, expect, vi } from "vitest";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/utils/useUser", () => ({ default: () => ({ user: null, loading: false }) }));

import LandingPage from "@/components/landing/LandingPage";
import PublicHead from "@/components/brand/PublicHead";
import { documentLang, isPublicPath } from "@/lib/home/meta";
import { buildLandingHead } from "@/lib/landings/meta";
import { LANDING_PAGES, landingByPath, landingBySlug } from "@/lib/landings/pages";
import { buildLlmsTxt, buildSitemap } from "@/lib/landings/seoFiles";
import {
  LANDING_GALLERIES,
  LANDING_GUIDE_SHOTS,
  landingGallery,
  landingShot,
  landingShotFiles,
} from "@/lib/landings/shots";

const root = resolve(__dirname, "../../..");
const SITE = "https://www.pawpi.info";
const LANGS = ["es", "en"];
const FIELDS = ["menu", "title", "description", "eyebrow", "h1", "intro", "what", "steps", "bullets", "faq"];

function renderAt(slug, url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <LandingPage slug={slug} />
    </MemoryRouter>,
  );
}

describe("landing page list", () => {
  it("has unique slugs and paths, and a route file for each page", () => {
    expect(new Set(LANDING_PAGES.map((p) => p.slug)).size).toBe(LANDING_PAGES.length);
    expect(new Set(LANDING_PAGES.map((p) => p.path)).size).toBe(LANDING_PAGES.length);
    for (const page of LANDING_PAGES) {
      expect(page.path).toBe(`/${page.slug}`);
      const file = resolve(root, `src/app${page.path}/page.jsx`);
      expect(existsSync(file)).toBe(true);
      expect(readFileSync(file, "utf8")).toContain(`slug="${page.slug}"`);
    }
  });

  it.each(LANDING_PAGES.map((p) => [p.slug, p]))("%s: complete in both languages", (_, page) => {
    for (const lang of LANGS) {
      for (const field of FIELDS) expect(page[lang][field], `${lang}.${field}`).toBeTruthy();
      expect(page[lang].steps.length).toBe(page[lang === "es" ? "en" : "es"].steps.length);
      expect(page[lang].faq.length).toBeGreaterThanOrEqual(2);
      expect(page[lang].description.length).toBeLessThanOrEqual(200);
    }
    expect(page.es.title).not.toBe(page.en.title);
    for (const slug of page.related) expect(landingBySlug(slug), slug).not.toBeNull();
    if (page.image) for (const lang of LANGS) expect(landingShot(page.image, lang), `${lang} ${page.image}`).toBeTruthy();
  });

  it("finds a page by path however it is slashed or cased", () => {
    expect(landingByPath("/salud/")).toBe(landingBySlug("salud"));
    expect(landingByPath("/Negocios/Veterinarias")).toBe(landingBySlug("negocios/veterinarias"));
    expect(landingByPath("/nope")).toBeNull();
  });

  it("titles are unique across the site", () => {
    const titles = LANDING_PAGES.flatMap((p) => [p.es.title, p.en.title]);
    expect(new Set(titles).size).toBe(titles.length);
  });
});

describe("landing page <head> (server-rendered)", () => {
  it.each(LANDING_PAGES.map((p) => p.path))("%s: public, Spanish by default, full head", (path) => {
    expect(isPublicPath(path)).toBe(true);
    expect(documentLang(path, "")).toBe("es-AR");
    expect(documentLang(path, "?lang=en")).toBe("en");

    const html = renderToStaticMarkup(<PublicHead pathname={path} search="?lang=en" />);
    const page = landingByPath(path);
    expect(html).toContain(`<title>${page.en.title.replace(/&/g, "&amp;").replace(/'/g, "&#x27;")}</title>`);
    expect(html).toContain(`<link rel="canonical" href="${SITE}${path}?lang=en"/>`);
    expect(html).toContain(`hrefLang="es-AR" href="${SITE}${path}"`);
    expect(html).toContain(`hrefLang="en" href="${SITE}${path}?lang=en"`);
    expect(html).toContain('type="application/ld+json"');
  });

  it("JSON-LD carries the page's own FAQ and breadcrumb", () => {
    const head = buildLandingHead("/negocios/veterinarias", "");
    const graph = JSON.parse(head.jsonLd)["@graph"];
    const faq = graph.find((n) => n["@type"] === "FAQPage");
    expect(faq.mainEntity.map((q) => q.name)).toEqual(
      landingBySlug("negocios/veterinarias").es.faq.map((f) => f.q),
    );
    const crumbs = graph.find((n) => n["@type"] === "BreadcrumbList").itemListElement;
    expect(crumbs.map((c) => c.item)).toEqual([
      `${SITE}/`,
      `${SITE}/negocios`,
      `${SITE}/negocios/veterinarias`,
    ]);
    expect(head.jsonLd).not.toMatch(/aggregateRating|review|ratingValue/i);
  });
});

describe.each(LANGS)("landing pages render (%s)", (lang) => {
  const search = lang === "en" ? "?lang=en" : "";

  it.each(LANDING_PAGES.map((p) => [p.slug, p]))("%s", (slug, page) => {
    renderAt(slug, `${page.path}${search}`);
    const t = page[lang];
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(t.h1);
    for (const { q, a } of t.faq) {
      expect(screen.getByRole("heading", { name: q })).toBeInTheDocument();
      expect(screen.getByText(a)).toBeInTheDocument();
    }
    for (const step of t.steps) expect(screen.getByRole("heading", { name: step.title })).toBeInTheDocument();
    // Business pages lead with the account, owner pages with the App Store.
    const main = within(screen.getByRole("main"));
    if (page.group === "business") {
      expect(main.getAllByRole("link", { name: lang === "en" ? "Create a business account" : "Creá tu cuenta de negocio" })[0])
        .toHaveAttribute("href", `/account/signup${search}`);
    } else {
      expect(main.getAllByRole("link", { name: lang === "en" ? "Download on the App Store" : "Descárgalo en el App Store" }).length)
        .toBeGreaterThan(0);
    }
    // Every landing page is linked from the footer, in the page's language.
    const footer = within(screen.getByRole("contentinfo"));
    for (const other of LANDING_PAGES) {
      expect(footer.getByRole("link", { name: other[lang].menu })).toHaveAttribute("href", `${other.path}${search}`);
    }
  });
});

describe("site menu", () => {
  it("opens from the header, lists every landing page, and closes with Escape", () => {
    renderAt("salud", "/salud?lang=en");
    const header = within(screen.getByRole("banner"));
    const button = header.getByRole("button", { name: "Open menu" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(header.queryByRole("link", { name: "Adoption" })).not.toBeInTheDocument();

    fireEvent.click(button);
    expect(header.getByRole("button", { name: "Close menu" })).toHaveAttribute("aria-expanded", "true");
    for (const page of LANDING_PAGES) {
      expect(header.getByRole("link", { name: page.en.menu })).toHaveAttribute("href", `${page.path}?lang=en`);
    }
    expect(header.getByRole("link", { name: page => page === "Health & reminders" })).toHaveAttribute("aria-current", "page");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(header.getByRole("button", { name: "Open menu" })).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps the business login outside the menu", () => {
    renderAt("negocios", "/negocios");
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "Ingreso negocios" })).toHaveAttribute(
      "href",
      "/account/signin",
    );
  });
});

describe("sitemap.xml and llms.txt", () => {
  it("are up to date (run: node scripts/generate-public-seo.mjs)", () => {
    expect(readFileSync(resolve(root, "public/sitemap.xml"), "utf8")).toBe(buildSitemap());
    expect(readFileSync(resolve(root, "public/llms.txt"), "utf8")).toBe(buildLlmsTxt());
  });

  it("list every landing page in both languages", () => {
    const sitemap = buildSitemap();
    const llms = buildLlmsTxt();
    for (const page of LANDING_PAGES) {
      expect(sitemap).toContain(`<loc>${SITE}${page.path}</loc>`);
      expect(sitemap).toContain(`<loc>${SITE}${page.path}?lang=en</loc>`);
      expect(llms).toContain(`(${SITE}${page.path}?lang=en)`);
    }
  });
});

describe("guides, benefits and agent formats", () => {
  it.each(LANDING_PAGES.filter((p) => p.es.guides).map((p) => [p.slug, p]))(
    "%s: every guide is an ordered list, in both languages, with matching step counts",
    (slug, page) => {
      expect(page.en.guides.length).toBe(page.es.guides.length);
      page.es.guides.forEach((g, i) => expect(page.en.guides[i].steps.length).toBe(g.steps.length));
      renderAt(slug, `${page.path}?lang=en`);
      for (const guide of page.en.guides) {
        const heading = screen.getByRole("heading", { name: guide.title });
        const list = heading.parentElement.querySelector("ol");
        expect([...list.querySelectorAll("li")].map((li) => li.textContent)).toEqual(guide.steps);
      }
    },
  );

  it("the vet record page explains sharing with a vet step by step, and its JSON-LD has the HowTo", () => {
    const page = landingBySlug("historia-clinica");
    expect(page.es.guides[0].steps.join(" ")).toMatch(/Compartir con tu veterinaria[\s\S]*Dar acceso/);
    const graph = JSON.parse(buildLandingHead("/historia-clinica", "").jsonLd)["@graph"];
    const howTos = graph.filter((n) => n["@type"] === "HowTo");
    expect(howTos.map((h) => h.name)).toEqual(page.es.guides.map((g) => g.title));
    expect(graph.find((n) => n["@type"] === "WebPage").dateModified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(graph.find((n) => n["@type"] === "Organization").legalName).toBe("Tanquetats 2022");
  });

  it("every landing page has a markdown version for agents", async () => {
    const { MARKDOWN_PATHS, markdownPage } = await import("@/lib/agent/markdown");
    for (const page of LANDING_PAGES) {
      expect(MARKDOWN_PATHS).toContain(page.path);
      const md = markdownPage(page.path, "en");
      expect(md.startsWith(`# ${page.en.h1}`)).toBe(true);
      for (const { q } of page.en.faq) expect(md).toContain(`### ${q}`);
      for (const g of page.en.guides ?? []) expect(md).toContain(`### ${g.title}`);
    }
  });

  it("home and legal pages carry their <title> in the server HTML", () => {
    expect(renderToStaticMarkup(<PublicHead pathname="/" search="?lang=en" />)).toContain(
      "<title>PawPi — Your pet&#x27;s whole life. In one place.</title>",
    );
    expect(renderToStaticMarkup(<PublicHead pathname="/privacy" search="" />)).toContain(
      "<title>Política de Privacidad | PawPi</title>",
    );
  });
});

describe("real screenshots (ES + EN)", () => {
  it("every screenshot file exists and stays small", () => {
    for (const src of landingShotFiles()) {
      const file = resolve(root, `public${src}`);
      expect(existsSync(file), src).toBe(true);
      expect(statSync(file).size, src).toBeLessThanOrEqual(120_000);
    }
  });

  it("guide and gallery entries point at real pages and screenshots", () => {
    for (const [slug, keys] of Object.entries(LANDING_GUIDE_SHOTS)) {
      const page = landingBySlug(slug);
      expect(page, slug).not.toBeNull();
      expect(keys.length).toBeLessThanOrEqual(page.es.guides.length);
      for (const key of keys) expect(landingShot(key, "es"), key).toBeTruthy();
    }
    for (const [slug, items] of Object.entries(LANDING_GALLERIES)) {
      expect(landingBySlug(slug), slug).not.toBeNull();
      for (const item of items) {
        expect(landingShot(item.key, "es"), item.key).toBeTruthy();
        expect(item.es && item.en, item.key).toBeTruthy();
      }
    }
  });

  it("the English page shows the English screen with no 'shown in Spanish' note", () => {
    renderAt("familia-y-cuidadores", "/familia-y-cuidadores?lang=en");
    const hero = screen.getByRole("img", { name: landingBySlug("familia-y-cuidadores").en.h1 });
    expect(hero).toHaveAttribute("src", "/images/landing/en/family.webp");
    expect(screen.queryByText("App screens are shown in Spanish.")).toBeNull();
  });

  it("the Spanish page shows the Spanish screen", () => {
    renderAt("familia-y-cuidadores", "/familia-y-cuidadores");
    expect(screen.getByRole("img", { name: landingBySlug("familia-y-cuidadores").es.h1 })).toHaveAttribute(
      "src",
      "/images/landing/es/family.webp",
    );
  });

  it("a guide gets its screenshot only in the page's language", () => {
    renderAt("historia-clinica", "/historia-clinica?lang=en");
    expect(document.querySelector('img[src="/images/landing/es/share-link.webp"]')).toBeNull();
    expect(document.querySelector('img[src="/images/landing/en/share-sections.webp"]')).not.toBeNull();
  });

  it("business pages show the clinic panel and a captioned gallery", () => {
    renderAt("negocios", "/negocios");
    expect(document.querySelector('img[src="/images/landing/es/biz-dashboard.webp"]')).not.toBeNull();
    for (const { caption } of landingGallery("negocios", "es")) {
      expect(screen.getByText(caption).tagName).toBe("FIGCAPTION");
    }
  });

  it("JSON-LD points at the screenshots", () => {
    const head = buildLandingHead("/historia-clinica", "?lang=en");
    const graph = JSON.parse(head.jsonLd)["@graph"];
    expect(graph[0].primaryImageOfPage.url).toBe(`${SITE}/images/landing/en/vet.webp`);
    expect(graph.find((n) => n["@type"] === "HowTo").image).toBe(`${SITE}/images/landing/en/share-sections.webp`);
  });
});
