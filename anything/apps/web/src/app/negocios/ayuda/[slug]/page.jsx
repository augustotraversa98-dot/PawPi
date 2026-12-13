import { useParams } from "react-router";
import { HelpArticle } from "@/components/help/HelpCenter";

// /negocios/ayuda/<guide>: one business help guide. Its content lives in lib/help/articles.js.
export default function NegociosAyudaGuidePage() {
  const { slug } = useParams();
  return <HelpArticle slug={slug} />;
}
