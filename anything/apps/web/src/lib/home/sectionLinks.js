import { landingBySlug } from "@/lib/landings/pages";

// Each homepage feature section links to the guide page that explains it in full (lib/landings/pages.js), so people,
// crawlers and agents reach the guides from the homepage body (and its markdown version), not only from the footer.
const SECTION_LANDING = {
  health: "salud",
  vet: "historia-clinica",
  services: "servicios",
  community: "comunidad",
  adoption: "adopcion",
};
const MORE = { es: "Más sobre", en: "More on" };

// { path, label } for a section key, or null when the section has no guide page.
export function sectionLink(key, lang) {
  const page = landingBySlug(SECTION_LANDING[key]);
  if (!page) return null;
  const menu = page[lang].menu;
  return { path: page.path, label: `${MORE[lang]} ${menu.charAt(0).toLowerCase()}${menu.slice(1)}` };
}
