import LegalPage from "@/components/legal/LegalPage";
import { LEGAL_TITLES } from "@/lib/legal/titles";
import contentEs from "../../content/legal/child-safety.es.md?raw";
import contentEn from "../../content/legal/child-safety.en.md?raw";

const EYEBROWS = { es: "Legal", en: "Legal" };
const TITLES = LEGAL_TITLES["child-safety"];

export default function ChildSafetyPage() {
  return (
    <LegalPage
      eyebrows={EYEBROWS}
      titles={TITLES}
      content={{ es: contentEs, en: contentEn }}
    />
  );
}
