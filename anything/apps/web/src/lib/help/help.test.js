import { describe, expect, it } from "vitest";
import {
  HELP_ARTICLES,
  HELP_CATEGORIES,
  HELP_INDEX,
  HELP_PATH,
  HELP_PATHS,
  helpArticleBySlug,
  helpArticlesInCategory,
  helpBreadcrumb,
  helpByPath,
} from "./articles";
import { buildHelpHead } from "./meta";
import { isPublicPath } from "@/lib/home/meta";
import { MARKDOWN_PATHS, markdownPage } from "@/lib/agent/markdown";
import { buildLlmsTxt, sitemapPaths } from "@/lib/landings/seoFiles";
import { landingByPath } from "@/lib/landings/pages";

const LANGS = ["es", "en"];

describe("business help center content", () => {
  it("has unique slugs, each in a known category", () => {
    const slugs = HELP_ARTICLES.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    const keys = HELP_CATEGORIES.map((c) => c.key);
    for (const a of HELP_ARTICLES) expect(keys).toContain(a.category);
    for (const c of HELP_CATEGORIES) expect(helpArticlesInCategory(c.key).length).toBeGreaterThan(0);
  });

  it("covers the topics businesses ask about", () => {
    for (const slug of [
      "primeros-pasos",
      "mi-tienda",
      "mi-sitio-web",
      "horarios-y-calendario",
      "reservas",
      "mercado-pago",
      "donaciones",
      "historia-clinica",
      "visibilidad-en-google-e-ia",
    ]) {
      expect(helpArticleBySlug(slug), slug).not.toBeNull();
    }
  });

  it("ships every guide in Spanish and English with the same shape", () => {
    for (const a of HELP_ARTICLES) {
      for (const lang of LANGS) {
        const t = a[lang];
        expect(t.title, `${a.slug} ${lang}`).toBeTruthy();
        expect(t.description.length, `${a.slug} ${lang}`).toBeLessThanOrEqual(200);
        expect(t.intro).toBeTruthy();
        expect(t.steps.length).toBeGreaterThanOrEqual(3);
        for (const step of t.steps) {
          expect(step.title).toBeTruthy();
          expect(step.body).toBeTruthy();
        }
        expect(t.faq.length).toBeGreaterThan(0);
      }
      expect(a.es.steps.length).toBe(a.en.steps.length);
      expect(a.es.faq.length).toBe(a.en.faq.length);
      expect(a.es.tips?.length ?? 0).toBe(a.en.tips?.length ?? 0);
    }
  });

  it("links only to guides and panel screens that exist", () => {
    for (const a of HELP_ARTICLES) {
      expect(a.panel).toMatch(/^\/provider(\/|$)/);
      if (a.landing) {
        expect(landingByPath(a.landing.path), a.landing.path).not.toBeNull();
        for (const lang of LANGS) expect(a.landing[lang]).toBeTruthy();
      }
      for (const slug of a.related) {
        expect(helpArticleBySlug(slug), `${a.slug} → ${slug}`).not.toBeNull();
        expect(slug).not.toBe(a.slug);
      }
    }
  });

  it("never uses the paw emoji or a competitor's name", () => {
    const text = JSON.stringify({ HELP_INDEX, HELP_ARTICLES });
    expect(text).not.toMatch(/🐾/u);
    expect(text).not.toMatch(/clubpet/i);
  });
});

describe("help center routing and head", () => {
  it("resolves the index and every guide, ignoring a trailing slash and case", () => {
    expect(helpByPath(HELP_PATH)).toEqual({ kind: "index" });
    expect(helpByPath("/Negocios/Ayuda/Reservas/")).toEqual({ kind: "article", article: helpArticleBySlug("reservas") });
    expect(helpByPath("/negocios/ayuda/no-existe")).toBeNull();
    expect(helpByPath("/negocios")).toBeNull();
  });

  it("is public, server-rendered and in the sitemap, llms.txt and Markdown", () => {
    const llms = buildLlmsTxt();
    for (const path of HELP_PATHS) {
      expect(isPublicPath(path), path).toBe(true);
      expect(sitemapPaths()).toContain(path);
      expect(MARKDOWN_PATHS).toContain(path);
      expect(llms).toContain(`https://www.pawpi.info${path}?lang=en`);
    }
  });

  it("builds a full head per language with canonical, hreflang and parseable JSON-LD", () => {
    for (const path of HELP_PATHS) {
      for (const lang of LANGS) {
        const head = buildHelpHead(path, lang === "en" ? "?lang=en" : "");
        expect(head.title).toMatch(/PawPi/);
        const canonical = head.links.find((l) => l.rel === "canonical").href;
        expect(canonical).toBe(`https://www.pawpi.info${path}${lang === "en" ? "?lang=en" : ""}`);
        expect(head.links.filter((l) => l.rel === "alternate")).toHaveLength(3);
        const graph = JSON.parse(head.jsonLd)["@graph"];
        expect(graph.some((n) => n["@type"] === "BreadcrumbList")).toBe(true);
        if (path !== HELP_PATH) {
          const howTo = graph.find((n) => n["@type"] === "HowTo");
          expect(howTo.step.length).toBe(helpByPath(path).article[lang].steps.length);
        }
      }
    }
  });

  it("renders Markdown with every step of a guide", () => {
    const article = helpArticleBySlug("mi-sitio-web");
    const md = markdownPage(article.path, "es");
    expect(md.startsWith(`# ${article.es.title}`)).toBe(true);
    for (const step of article.es.steps) expect(md).toContain(step.title);
    const index = markdownPage(HELP_PATH, "en");
    for (const a of HELP_ARTICLES) expect(index).toContain(a.en.title);
  });

  it("breadcrumbs go Home → For businesses → Help → guide", () => {
    const crumbs = helpBreadcrumb(helpArticleBySlug("reservas"), "en").map((c) => c.path);
    expect(crumbs).toEqual(["/", "/negocios", HELP_PATH, `${HELP_PATH}/reservas`]);
  });
});
