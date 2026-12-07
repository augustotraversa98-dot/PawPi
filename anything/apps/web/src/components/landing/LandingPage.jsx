import { Link } from "react-router";
import SiteHeader from "@/components/brand/SiteHeader";
import SiteFooter from "@/components/brand/SiteFooter";
import AppStoreBadge from "@/components/brand/AppStoreBadge";
import { useLang } from "@/lib/legal/useLang";
import { usePublicChrome } from "@/lib/legal/head";
import { guideShot, landingGallery, landingShot } from "@/lib/landings/shots";
import { BRAND, FONT_MONO, FONT_SANS, PAGE_MAX_WIDTH } from "@/lib/brand/tokens";
import { LANDING_UPDATED, landingBreadcrumb, landingBySlug } from "@/lib/landings/pages";
import useUser from "@/utils/useUser";

// One template for every use-case landing page (lib/landings/pages.js). The page is server-rendered (see
// root.tsx), so every word below is in the raw HTML for search engines and AI agents; its <head> comes from
// PublicHead, which is why this component does not call useDocumentHead.

const UI = {
  es: {
    breadcrumb: "Ruta de navegación",
    what: "Qué es",
    benefits: "Por qué te sirve",
    how: "Cómo funciona",
    guides: "Paso a paso",
    updated: "Última actualización:",
    can: "Qué podés hacer",
    faq: "Preguntas frecuentes",
    related: "Seguí explorando",
    screensNote: "La pantalla se muestra en inglés.",
    gallery: "Así se ve",
    closingOwners: { title: "Descargá PawPi", body: "Disponible para iPhone en el App Store." },
    closingBusiness: {
      title: "Sumá tu negocio a PawPi",
      body: "Creá tu cuenta de negocio o reclamá tu ficha desde la app.",
    },
    signup: "Creá tu cuenta de negocio",
    signin: "¿Ya tenés cuenta? Ingresá",
  },
  en: {
    breadcrumb: "Breadcrumb",
    what: "What it is",
    benefits: "Why it helps",
    how: "How it works",
    guides: "Step by step",
    updated: "Last updated:",
    can: "What you can do",
    faq: "Frequently asked questions",
    related: "Keep exploring",
    screensNote: "App screens are shown in Spanish.",
    gallery: "What it looks like",
    closingOwners: { title: "Download PawPi", body: "Available for iPhone on the App Store." },
    closingBusiness: {
      title: "Add your business to PawPi",
      body: "Create a business account or claim your listing from the app.",
    },
    signup: "Create a business account",
    signin: "Already have an account? Log in",
  },
};

const container = { maxWidth: PAGE_MAX_WIDTH, margin: "0 auto", paddingLeft: 20, paddingRight: 20 };
// Business-panel screenshots are flat (no device frame): a hairline border and soft shadow set them apart.
const panelFrame = { borderRadius: 16, border: `1px solid ${BRAND.border}`, boxShadow: "0 8px 24px rgba(59, 36, 27, 0.08)" };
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
const textLink = {
  color: BRAND.brown,
  textDecoration: "underline",
  textUnderlineOffset: 2,
  fontWeight: 600,
};
const h2Style = {
  fontSize: "clamp(22px, 3.6vw, 28px)",
  fontWeight: 800,
  letterSpacing: "-0.02em",
  lineHeight: 1.2,
  margin: "0 0 16px",
};

// "6 de diciembre de 2026" / "6 December 2026", fixed (no time zone or locale data), so server and
// browser render the same text.
const MONTHS = {
  es: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};
function formatDate(iso, lang) {
  const [y, m, d] = iso.split("-").map(Number);
  return lang === "en" ? `${d} ${MONTHS.en[m - 1]} ${y}` : `${d} de ${MONTHS.es[m - 1]} de ${y}`;
}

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

// Business pages lead with the account; owner pages with the App Store.
function PrimaryCta({ business, lang, search }) {
  const ui = UI[lang];
  if (!business) return <AppStoreBadge height={52} />;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px 20px" }}>
      <Link to={{ pathname: "/account/signup", search }} className="pp-focus" style={pillButton}>
        {ui.signup}
      </Link>
      <Link to={{ pathname: "/account/signin", search }} className="pp-focus" style={textLink}>
        {ui.signin}
      </Link>
    </div>
  );
}

export default function LandingPage({ slug }) {
  const { lang } = useLang();
  const { user, loading } = useUser();
  const page = landingBySlug(slug);
  const t = page[lang];
  const ui = UI[lang];
  const search = lang === "en" ? "?lang=en" : "";
  const business = page.group === "business";
  const image = landingShot(page.image, lang);
  const gallery = landingGallery(slug, lang);
  const crumbs = landingBreadcrumb(page, lang);
  const closing = business ? ui.closingBusiness : ui.closingOwners;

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

      <main style={{ flex: 1, width: "100%" }}>
        <nav aria-label={ui.breadcrumb} style={{ ...container, paddingTop: 20 }}>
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
                    <Link
                      to={{ pathname: crumb.path, search }}
                      className="pp-focus"
                      style={{ ...textLink, fontWeight: 600, color: BRAND.muted }}
                    >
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

        {/* Hero: words + call to action beside a device; stacked on narrow screens. */}
        <section
          style={{
            ...container,
            paddingTop: 28,
            paddingBottom: 36,
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 40,
          }}
        >
          <div style={{ flex: "1 1 420px", minWidth: 0 }}>
            <Eyebrow>{t.eyebrow}</Eyebrow>
            <h1
              style={{
                fontSize: "clamp(30px, 5.4vw, 48px)",
                fontWeight: 800,
                letterSpacing: "-0.03em",
                lineHeight: 1.1,
                margin: "0 0 18px",
              }}
            >
              {t.h1}
            </h1>
            <p
              style={{
                fontSize: 18,
                lineHeight: 1.6,
                color: BRAND.muted,
                maxWidth: 540,
                margin: "0 0 28px",
              }}
            >
              {t.intro}
            </p>
            <PrimaryCta business={business} lang={lang} search={search} />
            {image && !image.localized ? (
              <p style={{ margin: "18px 0 0", fontSize: 13, color: BRAND.muted }}>{ui.screensNote}</p>
            ) : null}
          </div>
          {image ? (
            <div style={{ flex: image.kind === "panel" ? "1 1 420px" : "1 1 260px", minWidth: 0 }}>
              <img
                src={image.src}
                alt={t.h1}
                width={image.width}
                height={image.height}
                loading="eager"
                style={{
                  display: "block",
                  width: "100%",
                  maxWidth: image.kind === "panel" ? 640 : 300,
                  height: "auto",
                  margin: "0 auto",
                  ...(image.kind === "panel" ? panelFrame : null),
                }}
              />
            </div>
          ) : null}
        </section>

        {/* A self-contained answer: what it is, in plain words (read by people and AI search alike). */}
        <section style={{ ...container, paddingTop: 12, paddingBottom: 28 }}>
          <div style={{ ...card, padding: "24px 22px" }}>
            <h2 style={h2Style}>{ui.what}</h2>
            <p style={{ margin: 0, fontSize: 16.5, lineHeight: 1.65 }}>{t.what}</p>
          </div>
        </section>

        {t.benefits?.length ? (
          <section style={{ ...container, paddingTop: 20, paddingBottom: 28 }}>
            <h2 style={h2Style}>{ui.benefits}</h2>
            <ul
              style={{
                listStyle: "none",
                margin: 0,
                padding: 0,
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))",
                gap: 16,
              }}
            >
              {t.benefits.map((b) => (
                <li key={b.title} style={{ background: BRAND.sand, borderRadius: 20, padding: "20px 18px" }}>
                  <h3 style={{ fontSize: 17, fontWeight: 800, margin: "0 0 6px" }}>{b.title}</h3>
                  <p style={{ fontSize: 15, lineHeight: 1.55, margin: 0 }}>{b.body}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section style={{ ...container, paddingTop: 20, paddingBottom: 28 }}>
          <h2 style={h2Style}>{ui.how}</h2>
          <ol
            style={{
              listStyle: "none",
              margin: 0,
              padding: 0,
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 210px), 1fr))",
              gap: 16,
            }}
          >
            {t.steps.map((step, i) => (
              <li key={step.title} style={{ ...card, padding: "20px 18px" }}>
                <p
                  aria-hidden="true"
                  style={{ fontFamily: FONT_MONO, fontSize: 12, color: BRAND.muted, margin: "0 0 8px" }}
                >
                  {String(i + 1).padStart(2, "0")}
                </p>
                <h3 style={{ fontSize: 17, fontWeight: 800, margin: "0 0 6px" }}>{step.title}</h3>
                <p style={{ fontSize: 14.5, lineHeight: 1.55, color: BRAND.muted, margin: 0 }}>
                  {step.body}
                </p>
              </li>
            ))}
          </ol>
        </section>

        <section style={{ ...container, paddingTop: 20, paddingBottom: 28 }}>
          <h2 style={h2Style}>{ui.can}</h2>
          <ul
            style={{
              listStyleType: "disc",
              paddingLeft: 20,
              margin: 0,
              fontSize: 16,
              lineHeight: 1.6,
              maxWidth: 720,
            }}
          >
            {t.bullets.map((bullet) => (
              <li key={bullet} style={{ marginBottom: 8 }}>
                {bullet}
              </li>
            ))}
          </ul>
          {t.note ? (
            <p
              style={{
                background: BRAND.sand,
                borderRadius: 14,
                padding: "12px 16px",
                margin: "16px 0 0",
                fontSize: 14,
                lineHeight: 1.55,
                maxWidth: 720,
              }}
            >
              {t.note}
            </p>
          ) : null}
        </section>

        {/* Step-by-step guides: real ordered lists naming the app's own buttons, each with its own id so a
            guide can be linked to directly. */}
        {t.guides?.length ? (
          <section style={{ ...container, paddingTop: 20, paddingBottom: 28 }}>
            <h2 style={h2Style}>{ui.guides}</h2>
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              {t.guides.map((guide, gi) => {
                const shot = guideShot(slug, gi, lang);
                const panel = shot?.kind === "panel";
                return (
                  <article
                    key={guide.title}
                    id={`guia-${gi + 1}`}
                    style={{
                      ...card,
                      padding: "22px 20px",
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 28,
                      alignItems: "flex-start",
                      scrollMarginTop: 76,
                    }}
                  >
                    <div style={{ flex: "1 1 380px", minWidth: 0 }}>
                      <h3 style={{ fontSize: 19, fontWeight: 800, margin: "0 0 14px", lineHeight: 1.3 }}>
                        {guide.title}
                      </h3>
                      <ol className="pp-steps" style={{ margin: 0, paddingLeft: 26, fontSize: 16, lineHeight: 1.6, listStyleType: "decimal" }}>
                        {guide.steps.map((step) => (
                          <li key={step} style={{ marginBottom: 8, paddingLeft: 4 }}>
                            {step}
                          </li>
                        ))}
                      </ol>
                    </div>
                    {shot ? (
                      <div style={{ flex: panel ? "1 1 100%" : "0 1 240px", minWidth: 0, margin: "0 auto" }}>
                        <img
                          src={shot.src}
                          alt={guide.alt ?? guide.title}
                          width={shot.width}
                          height={shot.height}
                          loading="lazy"
                          decoding="async"
                          style={{
                            display: "block",
                            width: "100%",
                            maxWidth: panel ? 760 : 240,
                            height: "auto",
                            margin: "0 auto",
                            ...(panel ? panelFrame : null),
                          }}
                        />
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Gallery: more real screens, each with a caption saying what it shows. */}
        {gallery.length ? (
          <section style={{ ...container, paddingTop: 20, paddingBottom: 28 }}>
            <h2 style={h2Style}>{ui.gallery}</h2>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))",
                gap: 20,
                alignItems: "start",
              }}
            >
              {gallery.map(({ shot, caption }) => (
                <figure
                  key={shot.src}
                  style={{
                    ...card,
                    margin: 0,
                    padding: 16,
                    gridColumn: shot.kind === "panel" ? "1 / -1" : undefined,
                  }}
                >
                  <img
                    src={shot.src}
                    alt={caption}
                    width={shot.width}
                    height={shot.height}
                    loading="lazy"
                    decoding="async"
                    style={{
                      display: "block",
                      width: "100%",
                      maxWidth: shot.kind === "panel" ? 760 : 240,
                      height: "auto",
                      margin: "0 auto",
                      ...(shot.kind === "panel" ? panelFrame : null),
                    }}
                  />
                  <figcaption style={{ marginTop: 12, fontSize: 15, lineHeight: 1.5, color: BRAND.muted, textAlign: "center" }}>
                    {caption}
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>
        ) : null}

        {/* FAQ: plain headings and paragraphs (not collapsed), so every answer is visible text. */}
        <section style={{ ...container, paddingTop: 20, paddingBottom: 28 }}>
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

        <nav aria-labelledby="landing-related" style={{ ...container, paddingTop: 20, paddingBottom: 32 }}>
          <h2 id="landing-related" style={h2Style}>
            {ui.related}
          </h2>
          <ul
            style={{
              listStyle: "none",
              margin: 0,
              padding: 0,
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))",
              gap: 12,
            }}
          >
            {page.related.map((relatedSlug) => {
              const related = landingBySlug(relatedSlug);
              return (
                <li key={relatedSlug}>
                  <Link
                    to={{ pathname: related.path, search }}
                    className="pp-focus"
                    style={{
                      ...card,
                      display: "block",
                      padding: "16px 18px",
                      color: BRAND.brown,
                      textDecoration: "none",
                    }}
                  >
                    <span style={{ display: "block", fontWeight: 800, fontSize: 16, marginBottom: 4 }}>
                      {related[lang].menu} →
                    </span>
                    <span style={{ display: "block", fontSize: 14, lineHeight: 1.5, color: BRAND.muted }}>
                      {related[lang].eyebrow}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <p style={{ ...container, margin: "0 auto 16px", fontSize: 13, color: BRAND.muted }}>
          {ui.updated} <time dateTime={LANDING_UPDATED}>{formatDate(LANDING_UPDATED, lang)}</time>
        </p>

        <section style={{ ...container, paddingTop: 8, paddingBottom: 56 }}>
          <div
            style={{
              background: BRAND.sand,
              borderRadius: 20,
              padding: "36px 24px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
              gap: 16,
            }}
          >
            <h2 style={{ fontSize: 28, fontWeight: 800, letterSpacing: "-0.02em", margin: 0 }}>
              {closing.title}
            </h2>
            <p style={{ margin: 0, fontSize: 16 }}>{closing.body}</p>
            <PrimaryCta business={business} lang={lang} search={search} />
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
