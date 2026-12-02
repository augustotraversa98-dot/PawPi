import { useEffect } from "react";
import SiteHeader from "@/components/brand/SiteHeader";
import SiteFooter from "@/components/brand/SiteFooter";
import LegalArticle from "@/components/legal/LegalArticle";
import { useLang } from "@/lib/legal/useLang";
import { buildPageMeta } from "@/lib/legal/lang";
import { useDocumentHead, useBrandFonts, usePublicChrome } from "@/lib/legal/head";
import { BRAND, FONT_MONO, FONT_SANS, PAGE_MAX_WIDTH } from "@/lib/brand/tokens";

// Shared long-form page shell for /privacy /terms /eula /support. Branded header
// (lockup + ES/EN toggle), a mono eyebrow + big title, the ported markdown body,
// and the shared footer. es-AR is the default; the toggle swaps the copy in place.
// Also owns the per-page <head> (title/description/canonical/hreflang) since this
// app doesn't wire route-module meta — see lib/legal/head.js.
// `aside` (optional) renders between the title and the markdown body.
// A link to a section (e.g. /support#delete-account, the account-deletion URL given to Google Play) must open ON that
// section. The body is rendered by React after the page loads, so the browser's own jump to the #fragment finds nothing:
// scroll once the heading exists, and again when the web fonts have loaded (they change the layout).
export function useScrollToHash() {
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const id = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    if (!id) return undefined;
    let cancelled = false;
    const go = () => {
      if (cancelled) return;
      document.getElementById(id)?.scrollIntoView?.({ block: "start" });
    };
    const frame = window.requestAnimationFrame ? window.requestAnimationFrame(go) : (go(), null);
    document.fonts?.ready?.then(go).catch(() => {});
    return () => {
      cancelled = true;
      if (frame !== null && window.cancelAnimationFrame) window.cancelAnimationFrame(frame);
    };
  }, []);
}

export default function LegalPage({ eyebrows, titles, descriptions, path, content, aside }) {
  const { lang } = useLang();

  useBrandFonts();
  usePublicChrome();
  useScrollToHash();
  useDocumentHead(
    buildPageMeta({
      path,
      search: lang === "en" ? "?lang=en" : "",
      titles,
      descriptions,
    }),
  );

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
      <SiteHeader />
      <main style={{ flex: 1, width: "100%" }}>
        {/* Same container as the header and footer so the left edges line up; the text keeps a
            comfortable measure inside it. */}
        <div style={{ maxWidth: PAGE_MAX_WIDTH, margin: "0 auto", padding: "36px 20px 56px" }}>
         <div style={{ maxWidth: 720 }}>
          <p
            style={{
              fontFamily: FONT_MONO,
              textTransform: "uppercase",
              letterSpacing: "0.18em",
              fontSize: 11,
              color: BRAND.muted,
              margin: "0 0 8px",
            }}
          >
            {eyebrows[lang]}
          </p>
          <h1
            style={{
              fontSize: 34,
              fontWeight: 800,
              letterSpacing: "-0.02em",
              color: BRAND.brown,
              margin: "0 0 20px",
              lineHeight: 1.15,
            }}
          >
            {titles[lang]}
          </h1>
          {aside}
          <LegalArticle content={content[lang]} />
         </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
