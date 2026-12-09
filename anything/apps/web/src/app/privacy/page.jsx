import LegalPage from "@/components/legal/LegalPage";
import { LEGAL_TITLES } from "@/lib/legal/titles";
import contentEs from "../../content/legal/privacy.es.md?raw";
import contentEn from "../../content/legal/privacy.en.md?raw";

const EYEBROWS = { es: "Legal", en: "Legal" };
const TITLES = LEGAL_TITLES.privacy;

export default function PrivacyPage() {
  return (
    <LegalPage
      eyebrows={EYEBROWS}
      titles={TITLES}
      content={{ es: contentEs, en: contentEn }}
    />
  );
}
