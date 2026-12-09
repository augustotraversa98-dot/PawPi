import LegalPage from "@/components/legal/LegalPage";
import { LEGAL_TITLES } from "@/lib/legal/titles";
import contentEs from "../../content/legal/eula.es.md?raw";
import contentEn from "../../content/legal/eula.en.md?raw";

const EYEBROWS = { es: "Legal", en: "Legal" };
const TITLES = LEGAL_TITLES.eula;

export default function EulaPage() {
  return (
    <LegalPage
      eyebrows={EYEBROWS}
      titles={TITLES}
      content={{ es: contentEs, en: contentEn }}
    />
  );
}
