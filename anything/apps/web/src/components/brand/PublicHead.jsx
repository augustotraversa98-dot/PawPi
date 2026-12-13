import {
  appleItunesAppContent,
  buildHomeJsonLd,
  buildHomeSocialMeta,
  isPrivateLinkPath,
  isPublicPath,
  publicPageHead,
} from "@/lib/home/meta";
import { buildLandingHead } from "@/lib/landings/meta";
import { buildHelpHead } from "@/lib/help/meta";

// Server-rendered <head> tags for the public pages (rendered inside <head> by root.tsx): Safari's smart
// app banner everywhere public; title, description, canonical and hreflang on the homepage and the
// legal/support pages; plus social-preview tags and JSON-LD on the homepage. A use-case landing
// page gets its whole head here (title, description, canonical, hreflang, social, JSON-LD), so it is
// complete in the raw HTML. Private-link pet pages get only a noindex tag.
export default function PublicHead({ pathname, search }) {
  if (isPrivateLinkPath(pathname)) return <meta name="robots" content="noindex, nofollow" />;
  if (!isPublicPath(pathname)) return null;
  const isHome = pathname === "/";
  // A landing page and a help guide share one head shape (title, meta, links, JSON-LD).
  const landing = buildLandingHead(pathname, search) ?? buildHelpHead(pathname, search);
  const page = landing ? null : publicPageHead(pathname, search);

  return (
    <>
      <meta name="apple-itunes-app" content={appleItunesAppContent()} />
      {page ? (
        <>
          <title>{page.title}</title>
          {page.description ? <meta name="description" content={page.description} /> : null}
          {page.links.map((link) => (
            <link key={`${link.rel}-${link.hrefLang || ""}`} {...link} />
          ))}
        </>
      ) : null}
      {isHome
        ? buildHomeSocialMeta({ search }).map((tag) => (
            <meta key={tag.property || tag.name} {...tag} />
          ))
        : null}
      {isHome ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: buildHomeJsonLd({ search }) }}
        />
      ) : null}
      {landing ? (
        <>
          <title>{landing.title}</title>
          {landing.meta.map((tag) => (
            <meta key={tag.property || tag.name} {...tag} />
          ))}
          {landing.links.map((link) => (
            <link key={`${link.rel}-${link.hrefLang || ""}`} {...link} />
          ))}
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: landing.jsonLd }}
          />
        </>
      ) : null}
    </>
  );
}
