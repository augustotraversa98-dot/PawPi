// Markdown renderings of the public pages, for agents that ask for text/markdown. Built only from what
// the pages themselves show — the homepage copy module and the legal/support markdown — so there is no
// second set of words to keep in step.
import { APP_STORE_BADGE_LABELS, appStoreUrl, SITE_URL } from "@/lib/brand/tokens";
import { HOME_COPY } from "@/lib/home/copy";
import { GET_APP_TITLES, LEGAL_TITLES } from "@/lib/legal/titles";
import { sectionLink } from "@/lib/home/sectionLinks";
import { LANDING_PATHS, LANDING_UPDATED, landingByPath, landingBySlug } from "@/lib/landings/pages";
import { guideShot, landingGallery, landingShot } from "@/lib/landings/shots";
import {
  HELP_ARTICLES,
  HELP_CATEGORIES,
  HELP_INDEX,
  HELP_PATH,
  HELP_PATHS,
  HELP_UPDATED,
  helpArticlesInCategory,
  helpByPath,
} from "@/lib/help/articles";
import privacyEn from "@/content/legal/privacy.en.md?raw";
import privacyEs from "@/content/legal/privacy.es.md?raw";
import termsEn from "@/content/legal/terms.en.md?raw";
import termsEs from "@/content/legal/terms.es.md?raw";
import eulaEn from "@/content/legal/eula.en.md?raw";
import eulaEs from "@/content/legal/eula.es.md?raw";
import supportEn from "@/content/legal/support.en.md?raw";
import supportEs from "@/content/legal/support.es.md?raw";
import childSafetyEn from "@/content/legal/child-safety.en.md?raw";
import childSafetyEs from "@/content/legal/child-safety.es.md?raw";

const LEGAL_CONTENT = {
  privacy: { es: privacyEs, en: privacyEn },
  terms: { es: termsEs, en: termsEn },
  eula: { es: eulaEs, en: eulaEn },
  support: { es: supportEs, en: supportEn },
  "child-safety": { es: childSafetyEs, en: childSafetyEn },
};

const storeLink = (lang) => `[${APP_STORE_BADGE_LABELS[lang]}](${appStoreUrl(lang)})`;

function homeMarkdown(lang) {
  const t = HOME_COPY[lang];
  const query = lang === "en" ? "?lang=en" : "";
  const pageUrl = (path) => `${SITE_URL}${path}${query}`;
  const bullets = (items) => items.map((item) => `- ${item}`).join("\n");

  return [
    `# ${t.hero.title.join(" ")}`,
    t.hero.sub,
    storeLink(lang),
    `## ${t.featuresEyebrow}`,
    bullets(t.features.map((f) => `**${f.title}**: ${f.body}`)),
    `## ${t.dailyEyebrow}`,
    bullets(t.daily.map((item) => item.title)),
    ...t.sections.flatMap((s) => [
      `## ${s.title}`,
      s.eyebrow,
      bullets(s.bullets),
      ...(s.note ? [`> ${s.note}`] : []),
      ...[sectionLink(s.key, lang)].filter(Boolean).map((more) => `[${more.label}](${pageUrl(more.path)})`),
    ]),
    `## ${t.audienceEyebrow}`,
    ...t.audiences.flatMap((a) => [
      `### ${a.title}`,
      a.body,
      `[${a.cta.label}](${a.cta.appStore ? appStoreUrl(lang) : pageUrl(a.cta.href)})`,
    ]),
    `[${t.businessSignin}](${pageUrl("/account/signin")})`,
    `## ${t.closing.title}`,
    t.closing.body,
    storeLink(lang),
  ].join("\n\n");
}

function legalMarkdown(page, lang) {
  return [
    `# ${LEGAL_TITLES[page][lang]}`,
    // The support page also carries the "get the app" block.
    ...(page === "support" ? [`**${GET_APP_TITLES[lang]}**: ${storeLink(lang)}`] : []),
    // Drop the explicit heading anchors (`## Title {#id}`) the web renderer turns into ids.
    LEGAL_CONTENT[page][lang].trim().replace(/[ \t]*\{#[a-z0-9-]+\}[ \t]*$/gm, ""),
  ].join("\n\n");
}

// A use-case landing page, from the same entry the HTML page renders (lib/landings/pages.js).
function landingMarkdown(page, lang) {
  const t = page[lang];
  const query = lang === "en" ? "?lang=en" : "";
  const bullets = (items) => items.map((item) => `- ${item}`).join("\n");
  const L = lang === "en"
    ? { what: "What it is", benefits: "Why it helps", how: "How it works", can: "What you can do", guides: "Step by step", faq: "Frequently asked questions", related: "Related", updated: "Last updated" }
    : { what: "Qué es", benefits: "Por qué te sirve", how: "Cómo funciona", can: "Qué podés hacer", guides: "Paso a paso", faq: "Preguntas frecuentes", related: "Relacionado", updated: "Última actualización" };
  const cta =
    page.group === "business"
      ? `[${lang === "en" ? "Create a business account" : "Creá tu cuenta de negocio"}](${SITE_URL}/account/signup${query})`
      : storeLink(lang);
  return [
    `# ${t.h1}`,
    t.intro,
    ...(landingShot(page.image, lang)?.localized ? [`![${t.h1}](${SITE_URL}${landingShot(page.image, lang).src})`] : []),
    cta,
    `## ${L.what}`,
    t.what,
    ...(t.benefits?.length ? [`## ${L.benefits}`, bullets(t.benefits.map((b) => `**${b.title}**: ${b.body}`))] : []),
    `## ${L.how}`,
    t.steps.map((s, i) => `${i + 1}. **${s.title}**: ${s.body}`).join("\n"),
    `## ${L.can}`,
    bullets(t.bullets),
    ...(t.note ? [`> ${t.note}`] : []),
    ...(t.guides?.length
      ? [
          `## ${L.guides}`,
          ...t.guides.flatMap((g, gi) => {
            const shot = guideShot(page.slug, gi, lang);
            return [
              `### ${g.title}`,
              g.steps.map((s, i) => `${i + 1}. ${s}`).join("\n"),
              ...(shot ? [`![${g.title}](${SITE_URL}${shot.src})`] : []),
            ];
          }),
        ]
      : []),
    ...landingGallery(page.slug, lang).map(({ shot, caption }) => `![${caption}](${SITE_URL}${shot.src})`),
    `## ${L.faq}`,
    ...t.faq.flatMap(({ q, a }) => [`### ${q}`, a]),
    `## ${L.related}`,
    bullets(page.related.map((slug) => {
      const r = landingBySlug(slug);
      return `[${r[lang].menu}](${SITE_URL}${r.path}${query})`;
    })),
    `_${L.updated}: ${LANDING_UPDATED}_`,
  ].join("\n\n");
}

// The business help center (lib/help/articles.js): the index lists every guide; a guide is its steps, tips and FAQ.
const HELP_LABELS = {
  es: { steps: "Paso a paso", tips: "Para tener en cuenta", faq: "Preguntas frecuentes", related: "Guías relacionadas", panel: "Abrir en el panel", contact: "Contacto", updated: "Última actualización" },
  en: { steps: "Step by step", tips: "Good to know", faq: "Frequently asked questions", related: "Related guides", panel: "Open in the panel", contact: "Contact", updated: "Last updated" },
};

function helpMarkdown(found, lang) {
  const L = HELP_LABELS[lang];
  const query = lang === "en" ? "?lang=en" : "";
  const link = (path) => `${SITE_URL}${path}${query}`;
  const footer = [`## ${L.contact}`, "support@pawpi.info", `_${L.updated}: ${HELP_UPDATED}_`];
  if (found.kind === "index") {
    const t = HELP_INDEX[lang];
    return [
      `# ${t.h1}`,
      t.intro,
      ...HELP_CATEGORIES.flatMap((c) => [
        `## ${c[lang]}`,
        helpArticlesInCategory(c.key)
          .map((a) => `- [${a[lang].title}](${link(a.path)}): ${a[lang].description}`)
          .join("\n"),
      ]),
      ...footer,
    ].join("\n\n");
  }
  const { article } = found;
  const t = article[lang];
  return [
    `# ${t.title}`,
    t.intro,
    `## ${L.steps}`,
    t.steps.map((s, i) => `${i + 1}. **${s.title}.** ${s.body}`).join("\n"),
    ...(t.tips?.length ? [`## ${L.tips}`, t.tips.map((tip) => `- ${tip}`).join("\n")] : []),
    `## ${L.faq}`,
    ...t.faq.map(({ q, a }) => `### ${q}\n\n${a}`),
    `## ${L.related}`,
    article.related
      .map((slug) => HELP_ARTICLES.find((a) => a.slug === slug))
      .map((a) => `- [${a[lang].title}](${link(a.path)})`)
      .join("\n"),
    `[${HELP_INDEX[lang].menu}](${link(HELP_PATH)}) · [${L.panel}](${link(article.panel)})`,
    ...footer,
  ].join("\n\n");
}

// Pages that have a markdown version, by path.
export const MARKDOWN_PATHS = ["/", "/privacy", "/terms", "/eula", "/support", "/child-safety", ...LANDING_PATHS, ...HELP_PATHS];

export function markdownPage(path, lang) {
  const landing = landingByPath(path);
  const help = landing ? null : helpByPath(path);
  const body = help
    ? helpMarkdown(help, lang)
    : landing
    ? landingMarkdown(landing, lang)
    : path === "/"
      ? homeMarkdown(lang)
      : legalMarkdown(path.slice(1), lang);
  return `${body}\n`;
}
