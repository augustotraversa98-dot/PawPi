// The admin console's section switcher (moderation queue / business requests). Plain links: each section is a full page,
// so a visit needs no client-side route discovery on the admin host (which serves only the console).
const LABELS = {
  en: {
    label: "Admin sections",
    moderation: "Moderation",
    businessRequests: "Business requests",
    overview: "Overview",
    users: "Users",
    auditLog: "Audit log",
    signOut: "Sign out",
  },
  es: {
    label: "Secciones del admin",
    moderation: "Moderación",
    businessRequests: "Solicitudes de negocios",
    overview: "Resumen",
    users: "Usuarios",
    auditLog: "Registro de auditoría",
    signOut: "Cerrar sesión",
  },
};

const SECTIONS = [
  { key: "moderation", href: "/moderation" },
  { key: "businessRequests", href: "/business-requests" },
  { key: "overview", href: "/overview" },
  { key: "users", href: "/users" },
  { key: "auditLog", href: "/audit-log" },
];

// The console's own sign-in and sign-out (server-rendered, src/app/api/utils/adminConsoleAuth.js), never the website's
// business sign-in.
export const SIGN_IN_HREF = (returnTo) => `/signin?callbackUrl=${encodeURIComponent(returnTo)}`;
export const SIGN_OUT_ACTION = "/signout";

export default function AdminConsoleNav({ active, lang = "en", badges = {} }) {
  const t = LABELS[lang] || LABELS.en;
  return (
    <nav aria-label={t.label} className="mb-5 flex flex-wrap gap-2">
      {SECTIONS.map(({ key, href }) => {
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
