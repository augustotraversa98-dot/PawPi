// Regenerates public/sitemap.xml and public/llms.txt from src/lib/landings/pages.js.
// Usage (from anything/apps/web): node scripts/generate-public-seo.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildLlmsTxt, buildSitemap } from "../src/lib/landings/seoFiles.js";

const pub = (name) => fileURLToPath(new URL(`../public/${name}`, import.meta.url));
writeFileSync(pub("sitemap.xml"), buildSitemap());
writeFileSync(pub("llms.txt"), buildLlmsTxt());
console.log("Wrote public/sitemap.xml and public/llms.txt");
