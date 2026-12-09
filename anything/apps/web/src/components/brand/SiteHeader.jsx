import AppStoreButton from "@/components/brand/AppStoreButton";
import BrandLockup from "@/components/brand/BrandLockup";
import BusinessLoginButton from "@/components/brand/BusinessLoginButton";
import LangToggle from "@/components/brand/LangToggle";
import SiteMenu from "@/components/brand/SiteMenu";
import { BRAND, PAGE_MAX_WIDTH } from "@/lib/brand/tokens";
import { useLang } from "@/lib/legal/useLang";

const HOME_LABELS = { es: "PawPi — inicio", en: "PawPi — home" };

// Shared top bar for the public pages: brand lockup (→ home) on the left; the business login (or panel, when
// signedIn; hidden while the session is unknown), the download button (hidden on phones, see .pp-header-cta in
// global.css), the ES/EN toggle (moved into the menu on phones, see .pp-header-lang) and the site menu on the
// right. Cream background, hairline bottom border.
export default function SiteHeader({ showLangToggle = true, signedIn = false }) {
  const { lang } = useLang();
  const search = lang === "en" ? "?lang=en" : "";

  return (
    <header
      style={{
        borderBottom: `1px solid ${BRAND.border}`,
        background: BRAND.cream,
        position: "sticky",
        top: 0,
        zIndex: 10,
      }}
    >
      <div
        style={{
          maxWidth: PAGE_MAX_WIDTH,
          margin: "0 auto",
          padding: "12px 20px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
        }}
      >
        <BrandLockup
          markWidth={32}
          to={{ pathname: "/", search }}
          label={HOME_LABELS[lang]}
        />
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <BusinessLoginButton signedIn={signedIn} />
          <span className="pp-header-cta">
            <AppStoreButton />
          </span>
          {showLangToggle ? (
            <span className="pp-header-lang">
              <LangToggle />
            </span>
          ) : null}
          <SiteMenu />
        </div>
      </div>
    </header>
  );
}
