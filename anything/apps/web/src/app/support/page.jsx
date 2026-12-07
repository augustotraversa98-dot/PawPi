import LegalPage from "@/components/legal/LegalPage";
import { LEGAL_TITLES } from "@/lib/legal/titles";
import GetAppBlock from "@/components/brand/GetAppBlock";
import contentEs from "../../content/legal/support.es.md?raw";
import contentEn from "../../content/legal/support.en.md?raw";

const EYEBROWS = { es: "Ayuda", en: "Help" };
const TITLES = LEGAL_TITLES.support;

export default function SupportPage() {
  return (
    <LegalPage
      eyebrows={EYEBROWS}
      titles={TITLES}
      content={{ es: contentEs, en: contentEn }}
      aside={<GetAppBlock />}
    />
  );
}
