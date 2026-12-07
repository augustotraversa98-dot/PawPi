import LegalPage from "@/components/legal/LegalPage";
import { LEGAL_TITLES } from "@/lib/legal/titles";
import contentEs from "../../content/legal/terms.es.md?raw";
import contentEn from "../../content/legal/terms.en.md?raw";

const EYEBROWS = { es: "Legal", en: "Legal" };
const TITLES = LEGAL_TITLES.terms;

export default function TermsPage() {
  return (
    <LegalPage
      eyebrows={EYEBROWS}
      titles={TITLES}
      content={{ es: contentEs, en: contentEn }}
    />
  );
}
