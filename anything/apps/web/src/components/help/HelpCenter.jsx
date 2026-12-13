import { Link } from "react-router";
import SiteHeader from "@/components/brand/SiteHeader";
import SiteFooter from "@/components/brand/SiteFooter";
import { useLang } from "@/lib/legal/useLang";
import { usePublicChrome } from "@/lib/legal/head";
import { BRAND, FONT_MONO, FONT_SANS, PAGE_MAX_WIDTH, SUPPORT_EMAIL } from "@/lib/brand/tokens";
import {
  HELP_CATEGORIES,
  HELP_INDEX,
  HELP_PATH,
  HELP_UPDATED,
  helpArticleBySlug,
  helpArticlesInCategory,
  helpBreadcrumb,
  helpCategory,
} from "@/lib/help/articles";
import useUser from "@/utils/useUser";

// The business help center (lib/help/articles.js): the index at /negocios/ayuda and one page per guide. Both are
// server-rendered (root.tsx), so every word is in the raw HTML; their <head> comes from PublicHead
// (lib/help/meta.js). Same brand tokens and card language as the landing pages.

const UI = {
  es: {
    breadcrumb: "Ruta de navegación",
    steps: "Paso a paso",
    tips: "Para tener en cuenta",
    faq: "Preguntas frecuentes",
    related: "Guías relacionadas",
    openPanel: "Abrir en el panel",
    back: "Todas las guías",
    updated: "Última actualización:",
    contactTitle: "¿Te quedó una duda?",
    contactBody: "Escribinos y te respondemos nosotros.",
    signup: "Creá tu cuenta de negocio",
  },
  en: {
    breadcrumb: "Breadcrumb",
    steps: "Step by step",
    tips: "Good to know",
    faq: "Frequently asked questions",
    related: "Related guides",
    openPanel: "Open in the panel",
    back: "All guides",
    updated: "Last updated:",
    contactTitle: "Still have a question?",
    contactBody: "Write to us and we'll answer.",
    signup: "Create a business account",
  },
};

const MONTHS = {
  es: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};
function formatDate(iso, lang) {
  const [y, m, d] = iso.split("-").map(Number);
  return lang === "en" ? `${d} ${MONTHS.en[m - 1]} ${y}` : `${d} de ${MONTHS.es[m - 1]} de ${y}`;
}

const container = { maxWidth: PAGE_MAX_WIDTH, margin: "0 auto", paddingLeft: 20, paddingRight: 20 };
const card = { background: BRAND.card, border: `1px solid ${BRAND.border}`, borderRadius: 20 };
const pillButton = {
  display: "inline-block",
  background: BRAND.coral,
  color: BRAND.white,
  fontWeight: 700,
  fontSize: 15,
  padding: "12px 20px",
  borderRadius: 999,
  textDecoration: "none",
};
const textLink = { color: BRAND.brown, textDecoration: "underline", textUnderlineOffset: 2, fontWeight: 600 };
const h2Style = {
  fontSize: "clamp(22px, 3.6vw, 28px)",
  fontWeight: 800,
  letterSpacing: "-0.02em",
  lineHeight: 1.2,
  margin: "0 0 16px",
};
const h1Style = {
  fontSize: "clamp(30px, 5.4vw, 46px)",
  fontWeight: 800,
  letterSpacing: "-0.03em",
  lineHeight: 1.1,
  margin: "0 0 18px",
};
const introStyle = { fontSize: 18, lineHeight: 1.6, color: BRAND.muted, maxWidth: 640, margin: 0 };

function Eyebrow({ children }) {
  return (
    <p
      style={{
        fontFamily: FONT_MONO,
        textTransform: "uppercase",
        letterSpacing: "0.18em",
        fontSize: 11,
        color: BRAND.muted,
        margin: "0 0 12px",
      }}
    >
      {children}
    </p>
  );
}

function Breadcrumb({ article, lang, search }) {
  const crumbs = helpBreadcrumb(article, lang);
  return (
    <nav aria-label={UI[lang].breadcrumb} style={{ ...container, paddingTop: 20 }}>
      <ol
        style={{
          listStyle: "none",
          margin: 0,
          padding: 0,
          display: "flex",
          flexWrap: "wrap",
          gap: 6,
          fontSize: 13,
          color: BRAND.muted,
        }}
      >
        {crumbs.map((crumb, i) => (
          <li key={crumb.path} style={{ display: "flex", gap: 6 }}>
            {i < crumbs.length - 1 ? (
              <>
                <Link to={{ pathname: crumb.path, search }} className="pp-focus" style={{ ...textLink, color: BRAND.muted }}>
                  {crumb.name}
                </Link>
                <span aria-hidden="true">›</span>
              </>
            ) : (
              <span aria-current="page">{crumb.name}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

function GuideCard({ article, lang, search }) {
  return (
    <Link
      to={{ pathname: article.path, search }}
      className="pp-focus"
      style={{ ...card, display: "block", height: "100%", padding: "16px 18px", color: BRAND.brown, textDecoration: "none" }}
    >
      <span style={{ display: "block", fontWeight: 800, fontSize: 16, lineHeight: 1.35, marginBottom: 6 }}>
        {article[lang].title} →
      </span>
      <span style={{ display: "block", fontSize: 14, lineHeight: 1.5, color: BRAND.muted }}>
        {article[lang].description}
      </span>
    </Link>
  );
}

const gridList = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))",
  gap: 12,
};

function Contact({ lang, title, body }) {
  return (
    <section style={{ ...container, paddingTop: 8, paddingBottom: 56 }}>
      <div
        style={{
          background: BRAND.sand,
          borderRadius: 20,
          padding: "32px 24px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          textAlign: "center",
          gap: 14,
        }}
      >
        <h2 style={{ fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em", margin: 0 }}>{title}</h2>
        <p style={{ margin: 0, fontSize: 16 }}>{body}</p>
        <a href={`mailto:${SUPPORT_EMAIL}`} className="pp-focus" style={pillButton}>
          {SUPPORT_EMAIL}
        </a>
        <p style={{ margin: 0, fontSize: 13, color: BRAND.muted }}>
          {UI[lang].updated} <time dateTime={HELP_UPDATED}>{formatDate(HELP_UPDATED, lang)}</time>
        </p>
      </div>
    </section>
  );
}

function Shell({ children }) {
  const { user, loading } = useUser();
  usePublicChrome();
  return (
    <div
      style={{
        minHeight: "100vh",
        background: BRAND.cream,
        color: BRAND.brown,
        fontFamily: FONT_SANS,
        display: "flex",
        flexDirection: "column",
      }}
    >
      <SiteHeader signedIn={loading ? null : Boolean(user)} />
      <main style={{ flex: 1, width: "100%" }}>{children}</main>
      <SiteFooter />
    </div>
  );
}

export function HelpIndex() {
  const { lang } = useLang();
  const t = HELP_INDEX[lang];
  const search = lang === "en" ? "?lang=en" : "";
  const first = helpArticleBySlug("primeros-pasos");

  return (
    <Shell>
      <Breadcrumb article={null} lang={lang} search={search} />
      <section style={{ ...container, paddingTop: 28, paddingBottom: 28 }}>
        <Eyebrow>{t.eyebrow}</Eyebrow>
        <h1 style={h1Style}>{t.h1}</h1>
        <p style={introStyle}>{t.intro}</p>
      </section>

      <section style={{ ...container, paddingBottom: 28 }}>
        <div
          style={{
            ...card,
            padding: "22px 22px",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h2 style={{ ...h2Style, margin: "0 0 4px", fontSize: 22 }}>{t.start}</h2>
            <p style={{ margin: 0, fontSize: 15.5, color: BRAND.muted }}>{t.startBody}</p>
          </div>
          <Link to={{ pathname: first.path, search }} className="pp-focus" style={pillButton}>
            {t.startCta}
          </Link>
        </div>
      </section>

      {HELP_CATEGORIES.map((category) => (
        <section key={category.key} id={category.key} style={{ ...container, paddingTop: 16, paddingBottom: 20, scrollMarginTop: 76 }}>
          <h2 style={h2Style}>{category[lang]}</h2>
          <ul style={gridList}>
            {helpArticlesInCategory(category.key).map((article) => (
              <li key={article.slug}>
                <GuideCard article={article} lang={lang} search={search} />
              </li>
            ))}
          </ul>
        </section>
      ))}

      <div style={{ height: 20 }} />
      <Contact lang={lang} title={t.contactTitle} body={t.contactBody} />
    </Shell>
  );
}

export function HelpArticle({ slug }) {
  const { lang } = useLang();
  const ui = UI[lang];
  const search = lang === "en" ? "?lang=en" : "";
  const article = helpArticleBySlug(slug);
  if (!article) {
    // An unknown guide falls back to the index, which lists every guide.
    return <HelpIndex />;
  }
  const t = article[lang];
  const category = helpCategory(article.category);

  return (
    <Shell>
      <Breadcrumb article={article} lang={lang} search={search} />
      <article>
        <header style={{ ...container, paddingTop: 28, paddingBottom: 24 }}>
          <Eyebrow>{category[lang]}</Eyebrow>
          <h1 style={h1Style}>{t.title}</h1>
          <p style={introStyle}>{t.intro}</p>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px 20px", marginTop: 24 }}>
            <Link to={{ pathname: article.panel, search }} className="pp-focus" style={pillButton}>
              {ui.openPanel}
            </Link>
            {article.landing ? (
              <Link to={{ pathname: article.landing.path, search }} className="pp-focus" style={textLink}>
                {article.landing[lang]}
              </Link>
            ) : null}
            <Link to={{ pathname: HELP_PATH, search }} className="pp-focus" style={textLink}>
              {ui.back}
            </Link>
          </div>
        </header>

        <section style={{ ...container, paddingTop: 8, paddingBottom: 28 }}>
          <h2 style={h2Style}>{ui.steps}</h2>
          <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 12, maxWidth: 760 }}>
            {t.steps.map((step, i) => (
              <li key={step.title} id={`paso-${i + 1}`} style={{ ...card, padding: "18px 20px", display: "flex", gap: 16, scrollMarginTop: 76 }}>
                <span
                  aria-hidden="true"
                  style={{
                    flex: "0 0 auto",
                    width: 32,
                    height: 32,
                    borderRadius: 999,
                    background: BRAND.coral,
                    color: BRAND.white,
                    fontWeight: 800,
                    fontSize: 15,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {i + 1}
                </span>
                <div style={{ minWidth: 0 }}>
                  <h3 style={{ fontSize: 17, fontWeight: 800, margin: "4px 0 6px", lineHeight: 1.3 }}>{step.title}</h3>
                  <p style={{ fontSize: 15.5, lineHeight: 1.6, margin: 0 }}>{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {t.tips?.length ? (
          <section style={{ ...container, paddingTop: 8, paddingBottom: 28 }}>
            <div style={{ background: BRAND.sand, borderRadius: 20, padding: "20px 22px", maxWidth: 760 }}>
              <h2 style={{ ...h2Style, fontSize: 20, margin: "0 0 10px" }}>{ui.tips}</h2>
              <ul style={{ margin: 0, paddingLeft: 20, fontSize: 15.5, lineHeight: 1.6 }}>
                {t.tips.map((tip) => (
                  <li key={tip} style={{ marginBottom: 6 }}>
                    {tip}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : null}

        {t.faq?.length ? (
          <section style={{ ...container, paddingTop: 8, paddingBottom: 28 }}>
            <h2 style={h2Style}>{ui.faq}</h2>
            <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 760 }}>
              {t.faq.map(({ q, a }) => (
                <div key={q} style={{ ...card, padding: "18px 20px" }}>
                  <h3 style={{ fontSize: 16.5, fontWeight: 800, margin: "0 0 6px" }}>{q}</h3>
                  <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: BRAND.muted }}>{a}</p>
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </article>

      <nav aria-labelledby="help-related" style={{ ...container, paddingTop: 8, paddingBottom: 32 }}>
        <h2 id="help-related" style={h2Style}>
          {ui.related}
        </h2>
        <ul style={gridList}>
          {article.related.map((relatedSlug) => (
            <li key={relatedSlug}>
              <GuideCard article={helpArticleBySlug(relatedSlug)} lang={lang} search={search} />
            </li>
          ))}
        </ul>
      </nav>

      <Contact lang={lang} title={ui.contactTitle} body={ui.contactBody} />
    </Shell>
  );
}
