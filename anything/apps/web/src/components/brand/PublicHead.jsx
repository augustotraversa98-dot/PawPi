import {
  appleItunesAppContent,
  buildHomeJsonLd,
  buildHomeSocialMeta,
  isPrivateLinkPath,
  isPublicPath,
  publicPageTitle,
} from "@/lib/home/meta";
import { buildLandingHead } from "@/lib/landings/meta";

// Server-rendered <head> tags for the public pages (rendered inside <head> by root.tsx): Safari's smart
// app banner everywhere public, plus social-preview tags and JSON-LD on the homepage. A use-case landing
// page gets its whole head here (title, description, canonical, hreflang, social, JSON-LD), so it is
// complete in the raw HTML. Private-link pet pages get only a noindex tag.
export default function PublicHead({ pathname, search }) {
  if (isPrivateLinkPath(pathname)) return <meta name="robots" content="noindex, nofollow" />;
  if (!isPublicPath(pathname)) return null;
  const isHome = pathname === "/";
  const landing = buildLandingHead(pathname, search);
  const title = landing ? null : publicPageTitle(pathname, search);

  return (
    <>
      <meta name="apple-itunes-app" content={appleItunesAppContent()} />
      {title ? <title>{title}</title> : null}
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
