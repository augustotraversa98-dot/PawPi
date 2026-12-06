import { Link } from "react-router";
import { BRAND } from "@/lib/brand/tokens";
import { useLang } from "@/lib/legal/useLang";

// Long label on wider screens, short one on phones (see .pp-biz-long / .pp-biz-short in global.css), so the header
// still fits the lockup, the download button and the ES/EN toggle at 360px.
const LABELS = {
  es: { signin: { long: "Ingreso negocios", short: "Ingresar" }, panel: { long: "Mi panel de negocio", short: "Mi panel" } },
  en: { signin: { long: "Business login", short: "Log in" }, panel: { long: "My business panel", short: "My panel" } },
};

// The header's way in for businesses: sign-in when signed out, the panel when signed in. Outlined, so the coral
// download button stays the main call to action.
export default function BusinessLoginButton({ signedIn = false }) {
  const { lang } = useLang();
  const search = lang === "en" ? "?lang=en" : "";
  const label = LABELS[lang][signedIn ? "panel" : "signin"];

  return (
    <Link
      to={{ pathname: signedIn ? "/provider" : "/account/signin", search }}
      className="pp-focus"
      aria-label={label.long}
      style={{
        display: "inline-block",
        border: `1.5px solid ${BRAND.brown}`,
        color: BRAND.brown,
        background: "transparent",
        fontWeight: 700,
        fontSize: 14,
        lineHeight: 1.2,
        padding: "7px 13px",
        borderRadius: 999,
        textDecoration: "none",
        whiteSpace: "nowrap",
      }}
    >
      <span className="pp-biz-long">{label.long}</span>
      <span className="pp-biz-short" aria-hidden="true">
        {label.short}
      </span>
    </Link>
  );
}
