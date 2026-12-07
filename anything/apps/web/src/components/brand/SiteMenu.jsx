import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import LangToggle from "@/components/brand/LangToggle";
import { BRAND, FONT_SANS, PAGE_MAX_WIDTH } from "@/lib/brand/tokens";
import { LANDING_GROUPS, landingBySlug, landingsInGroup } from "@/lib/landings/pages";
import { useLang } from "@/lib/legal/useLang";

const LABELS = {
  es: { open: "Abrir menú", close: "Cerrar menú", menu: "Menú", help: "Ayuda", support: "Soporte", home: "Inicio" },
  en: { open: "Open menu", close: "Close menu", menu: "Menu", help: "Help", support: "Support", home: "Home" },
};

const linkStyle = {
  color: BRAND.brown,
  textDecoration: "none",
  fontWeight: 600,
  fontSize: 15,
  display: "block",
  padding: "6px 0",
};

function BurgerIcon({ open }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      {open ? (
        <path d="M4 4 L14 14 M14 4 L4 14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      ) : (
        <path d="M2 4.5 H16 M2 9 H16 M2 13.5 H16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      )}
    </svg>
  );
}

// The site menu: a "Menu" button in the header that opens a panel listing every use-case landing page,
// grouped for dog owners and for businesses, plus help. On phones the ES/EN toggle lives here too (the
// header has no room for it; see .pp-menu-lang in global.css). The same links are always in the footer
// as plain HTML, so crawlers find them without opening the menu.
export default function SiteMenu() {
  const { lang } = useLang();
  const t = LABELS[lang];
  const search = lang === "en" ? "?lang=en" : "";
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const buttonRef = useRef(null);
  const panelRef = useRef(null);
  const { pathname } = useLocation();

  // Close on navigation.
  useEffect(() => setOpen(false), [pathname]);

  // Escape closes and returns focus to the button; a click outside closes.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointer = (e) => {
      if (panelRef.current?.contains(e.target) || buttonRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const group = (key) => (
    <nav aria-labelledby={`${panelId}-${key}`} key={key}>
      <p
        id={`${panelId}-${key}`}
        style={{ margin: "0 0 6px", fontSize: 13, fontWeight: 800, color: BRAND.muted }}
      >
        {LANDING_GROUPS[key][lang]}
      </p>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {landingsInGroup(key).map((page) => (
          <li key={page.slug}>
            <Link
              to={{ pathname: page.path, search }}
              className="pp-focus pp-menu-link"
              style={linkStyle}
              aria-current={pathname === page.path ? "page" : undefined}
              onClick={() => setOpen(false)}
            >
              {page[lang].menu}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="pp-focus"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? t.close : t.open}
        onClick={() => setOpen((v) => !v)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          border: `1.5px solid ${BRAND.border}`,
          background: open ? BRAND.sand : "transparent",
          color: BRAND.brown,
          borderRadius: 999,
          padding: "7px 11px",
          fontWeight: 700,
          fontSize: 14,
          lineHeight: 1.2,
          fontFamily: FONT_SANS,
          cursor: "pointer",
        }}
      >
        <BurgerIcon open={open} />
        <span className="pp-menu-label">{t.menu}</span>
      </button>
      <div
        id={panelId}
        ref={panelRef}
        hidden={!open}
        style={{
          position: "absolute",
          top: "100%",
          left: 0,
          right: 0,
          background: BRAND.cream,
          borderBottom: `1px solid ${BRAND.border}`,
          boxShadow: "0 12px 24px rgba(59, 36, 27, 0.08)",
          maxHeight: "calc(100vh - 64px)",
          overflowY: "auto",
        }}
      >
        <div
          style={{
            maxWidth: PAGE_MAX_WIDTH,
            margin: "0 auto",
            padding: "20px 20px 24px",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 230px), 1fr))",
            gap: "20px 32px",
          }}
        >
          {group("owners")}
          {group("business")}
          <nav aria-labelledby={`${panelId}-help`}>
            <p
              id={`${panelId}-help`}
              style={{ margin: "0 0 6px", fontSize: 13, fontWeight: 800, color: BRAND.muted }}
            >
              {t.help}
            </p>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              <li>
                <Link to={{ pathname: "/", search }} className="pp-focus pp-menu-link" style={linkStyle} onClick={() => setOpen(false)}>
                  {t.home}
                </Link>
              </li>
              <li>
                <Link
                  to={{ pathname: landingBySlug("que-es-pawpi").path, search }}
                  className="pp-focus pp-menu-link"
                  style={linkStyle}
                  aria-current={pathname === landingBySlug("que-es-pawpi").path ? "page" : undefined}
                  onClick={() => setOpen(false)}
                >
                  {landingBySlug("que-es-pawpi")[lang].menu}
                </Link>
              </li>
              <li>
                <Link to={{ pathname: "/support", search }} className="pp-focus pp-menu-link" style={linkStyle} onClick={() => setOpen(false)}>
                  {t.support}
                </Link>
              </li>
            </ul>
            <div className="pp-menu-lang" style={{ marginTop: 16 }}>
              <LangToggle />
            </div>
          </nav>
        </div>
      </div>
    </>
  );
}
