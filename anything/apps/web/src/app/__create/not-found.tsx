import type { Route } from './+types/not-found';
import { data, Link } from 'react-router';
import SiteHeader from '@/components/brand/SiteHeader';
import SiteFooter from '@/components/brand/SiteFooter';
import { useLang } from '@/lib/legal/useLang';
import { usePublicChrome } from '@/lib/legal/head';
import { BRAND, FONT_MONO, FONT_SANS, PAGE_MAX_WIDTH } from '@/lib/brand/tokens';

// An unknown URL answers HTTP 404 (it used to answer 200 with an empty page: a "soft 404" that search engines
// may index and keep re-crawling); data() only sets the response status.
//
// The page used to be the app builder's scaffold: an English-only "Uh-oh! This page doesn't exist (yet)" with a
// search box and a list of EVERY route in the code base (admin, moderation, the /errors test pages...). A pet
// owner or business who mistyped a link landed on a developer screen with no way back. It is now a PawPi page in
// the visitor's language (ES default, EN via ?lang=en / the toggle) with the site header, two ways out and the
// footer, and lists nothing internal.
export async function loader({ params }: Route.LoaderArgs) {
  return data({ path: `/${params['*'] ?? ''}` }, { status: 404 });
}

const COPY = {
  es: {
    eyebrow: 'Error 404',
    title: 'No encontramos esta página',
    body: 'Puede que el enlace esté mal escrito o que la página ya no exista.',
    home: 'Ir al inicio',
    business: 'PawPi para negocios',
  },
  en: {
    eyebrow: 'Error 404',
    title: "We couldn't find this page",
    body: 'The link may be mistyped, or the page may no longer exist.',
    home: 'Go to the home page',
    business: 'PawPi for business',
  },
} as const;

export default function NotFoundPage() {
  const { lang } = useLang() as { lang: 'es' | 'en' };
  const t = COPY[lang] ?? COPY.es;
  const search = lang === 'en' ? '?lang=en' : '';
  usePublicChrome();

  return (
    <div
      style={{
        minHeight: '100vh',
        background: BRAND.cream,
        color: BRAND.brown,
        fontFamily: FONT_SANS,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <SiteHeader />
      <main style={{ flex: 1, width: '100%' }}>
        <div style={{ maxWidth: PAGE_MAX_WIDTH, margin: '0 auto', padding: '56px 20px 72px' }}>
          <p
            style={{
              fontFamily: FONT_MONO,
              textTransform: 'uppercase',
              letterSpacing: '0.18em',
              fontSize: 11,
              color: BRAND.muted,
              margin: '0 0 8px',
            }}
          >
            {t.eyebrow}
          </p>
          <h1
            style={{
              fontSize: 34,
              fontWeight: 800,
              letterSpacing: '-0.02em',
              margin: '0 0 12px',
              lineHeight: 1.15,
            }}
          >
            {t.title}
          </h1>
          <p style={{ fontSize: 17, lineHeight: 1.5, margin: '0 0 28px', maxWidth: 560 }}>{t.body}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <Link
              to={`/${search}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: 48,
                padding: '0 22px',
                borderRadius: 999,
                background: BRAND.coral,
                color: '#fff',
                fontWeight: 800,
                textDecoration: 'none',
              }}
            >
              {t.home}
            </Link>
            <Link
              to={`/negocios${search}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: 48,
                padding: '0 22px',
                borderRadius: 999,
                border: `2px solid ${BRAND.border}`,
                color: BRAND.brown,
                fontWeight: 700,
                textDecoration: 'none',
              }}
            >
              {t.business}
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
