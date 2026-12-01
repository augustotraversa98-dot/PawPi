// The admin console's section switcher (moderation queue / business requests). Plain links: each section is a full page,
// so a visit needs no client-side route discovery on the admin host (which serves only the console).
const LABELS = {
  en: { label: "Admin sections", moderation: "Moderation", businessRequests: "Business requests" },
  es: { label: "Secciones del admin", moderation: "Moderación", businessRequests: "Solicitudes de negocios" },
};

const SECTIONS = [
  { key: "moderation", href: "/moderation" },
  { key: "businessRequests", href: "/business-requests" },
];

export const SIGN_IN_HREF = (returnTo) => `/account/signin?callbackUrl=${encodeURIComponent(returnTo)}`;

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
    </nav>
  );
}
