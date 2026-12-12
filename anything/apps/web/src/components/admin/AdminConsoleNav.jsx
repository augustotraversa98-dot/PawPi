import { useEffect, useState } from "react";

// The admin console's section switcher. Plain links: each section is a full page, so a visit needs no client-side route
// discovery on the admin host (which serves only the console). It shows only the sections the caller's role can open
// (GET /api/admin/me, roles 0168). That is a convenience: every section's API checks its own permission and answers 403.
// Until the answer arrives (or if it fails) every section is shown.
const LABELS = {
  en: {
    label: "Admin sections",
    moderation: "Moderation",
    businessRequests: "Business requests",
    businesses: "Businesses",
    cockpit: "Cockpit",
    overview: "Overview",
    product: "Product",
    users: "Users",
    auditLog: "Audit log",
    signOut: "Sign out",
  },
  es: {
    label: "Secciones del admin",
    moderation: "Moderación",
    businessRequests: "Solicitudes de negocios",
    businesses: "Negocios",
    cockpit: "Tablero",
    overview: "Resumen",
    product: "Producto",
    users: "Usuarios",
    auditLog: "Registro de auditoría",
    signOut: "Cerrar sesión",
  },
};

export const SECTIONS = [
  { key: "moderation", href: "/moderation", permission: "reports.read" },
  { key: "businessRequests", href: "/business-requests", permission: "claims.read" },
  { key: "businesses", href: "/businesses", permission: "claims.read" },
  { key: "cockpit", href: "/cockpit", permission: "overview.read" },
  { key: "overview", href: "/overview", permission: "overview.read" },
  { key: "product", href: "/product", permission: "overview.read" },
  { key: "users", href: "/users", permission: "users.read" },
  { key: "auditLog", href: "/audit-log", permission: "audit.read" },
];

// The caller's permissions, or null while unknown.
function useAdminPermissions() {
  const [permissions, setPermissions] = useState(null);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/me");
        if (!res.ok) return;
        const body = await res.json().catch(() => ({}));
        if (live && Array.isArray(body?.permissions)) setPermissions(body.permissions);
      } catch {
        // keep every section
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  return permissions;
}

// The console's own sign-in and sign-out (server-rendered, src/app/api/utils/adminConsoleAuth.js), never the website's
// business sign-in.
export const SIGN_IN_HREF = (returnTo) => `/signin?callbackUrl=${encodeURIComponent(returnTo)}`;
export const SIGN_OUT_ACTION = "/signout";

export default function AdminConsoleNav({ active, lang = "en", badges = {} }) {
  const t = LABELS[lang] || LABELS.en;
  const permissions = useAdminPermissions();
  const sections = permissions
    ? SECTIONS.filter((section) => section.key === active || permissions.includes(section.permission))
    : SECTIONS;
  return (
    <nav aria-label={t.label} className="mb-5 flex flex-wrap gap-2">
      {sections.map(({ key, href }) => {
        const on = key === active;
        const count = badges[key];
        return (
          <a
            key={key}
            href={href}
            aria-current={on ? "page" : undefined}
            className={
              "rounded-xl px-4 py-2 text-sm font-bold transition-colors " +
              (on ? "bg-[#3B241B] text-white" : "bg-white text-[#7A6254] ring-1 ring-[#E7D3C2] hover:bg-[#FFE8D6]")
            }
          >
            {t[key]}
            {count > 0 ? ` (${count})` : ""}
          </a>
        );
      })}
      <form method="post" action={SIGN_OUT_ACTION} className="ml-auto">
        <button
          type="submit"
          className="rounded-xl px-4 py-2 text-sm font-bold text-[#7A6254] ring-1 ring-[#E7D3C2] hover:bg-[#FFE8D6]"
        >
          {t.signOut}
        </button>
      </form>
    </nav>
  );
}
