// Cookieless web analytics for the PUBLIC website pages (docs/observability/posthog.md, "Web analytics").
//
//   browser (root.tsx usePublicPageview) --sendBeacon--> POST /api/telemetry/pageview --> PostHog $pageview (server-side)
//
// No third-party script runs on pawpi.info and the visitor's IP never reaches PostHog: the browser only talks to our own
// origin, and this module forwards a validated, minimal $pageview through the existing server shipper (posthog.js), which
// adds $process_person_profile=false and $geoip_disable=true.
//
// PRIVACY:
//   - Only public marketing/legal/landing pages (isPublicPath). Never /p/* private links, account, provider or admin pages.
//   - No cookies and no localStorage. The browser keeps one random session id in sessionStorage (gone when the tab
//     closes), which is also the distinct_id: visitors are not recognised across visits.
//   - The query string is dropped except utm_* campaign tags. The referrer is reduced to its host, and our own host is
//     dropped. The user agent is reduced to a device type; bots are ignored.
//   - The browser skips sending when Global Privacy Control or Do Not Track is on.
//   - Kill switch: POSTHOG_WEB_ENABLED=false (the endpoint then accepts and discards).

import { isPublicPath } from '../home/meta.js';
import { posthog as defaultPosthog } from './posthog.js';
import { createSlidingWindowLimiter, ipKey } from './ingestLimiter.js';

const MAX_BODY_BYTES = 2048;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|python|curl|wget|httpclient|go-http/i;
const SITE_ORIGIN = 'https://www.pawpi.info';

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Mobile / Tablet / Desktop from the user agent, or null for bots. Nothing else of the user agent is kept. */
export function deviceTypeFromUserAgent(ua) {
  const s = String(ua || '');
  if (!s || BOT_RE.test(s)) return null;
  if (/ipad|tablet|(android(?!.*mobile))/i.test(s)) return 'Tablet';
  if (/mobi|iphone|android/i.test(s)) return 'Mobile';
  return 'Desktop';
}

/** The referrer's host, or '' for none, a malformed one, or our own site. */
export function referringDomain(ref) {
  try {
    if (!ref) return '';
    const host = new URL(ref).hostname.toLowerCase();
    if (!host || /(^|\.)pawpi\.info$/.test(host)) return '';
    return host;
  } catch {
    return '';
  }
}

// AI assistants that send people to a site, by referrer host (ChatGPT also tags links with utm_source=chatgpt.com).
const AI_REFERRERS = [
  [/(^|\.)(chatgpt\.com|chat\.openai\.com)$/, 'ChatGPT'],
  [/(^|\.)perplexity\.ai$/, 'Perplexity'],
  [/(^|\.)claude\.ai$/, 'Claude'],
  [/^gemini\.google\.com$/, 'Gemini'],
  [/^copilot\.microsoft\.com$/, 'Copilot'],
  [/(^|\.)meta\.ai$/, 'Meta AI'],
  [/(^|\.)grok\.com$/, 'Grok'],
  [/(^|\.)deepseek\.com$/, 'DeepSeek'],
  [/(^|\.)you\.com$/, 'You.com'],
  [/(^|\.)phind\.com$/, 'Phind'],
  [/^chat\.mistral\.ai$/, 'Mistral Le Chat'],
];

/** The AI assistant a visitor came from (by referrer host or utm_source), or null. */
export function aiReferrer(refDomain, utmSource) {
  for (const candidate of [refDomain, utmSource]) {
    const host = String(candidate || '').toLowerCase();
    if (!host) continue;
    for (const [re, name] of AI_REFERRERS) if (re.test(host)) return name;
  }
  return null;
}

/**
 * Validate the beacon body and build the PostHog event, or null when it must be dropped.
 * @param {unknown} body  {sid, path, ref?, utm?: {utm_source?...}, lang?}
 * @param {{userAgent?: string, now?: Date}} ctx
 */
export function pageviewEvent(body, { userAgent, now = new Date() } = {}) {
  if (!body || typeof body !== 'object') return null;
  const sid = str(body.sid, 36);
  if (!UUID_RE.test(sid)) return null;
  const pathname = str(body.path, 200).replace(/(.)\/+$/, '$1');
  if (!pathname.startsWith('/') || !isPublicPath(pathname)) return null;
  const device = deviceTypeFromUserAgent(userAgent);
  if (!device) return null;

  const utm = {};
  if (body.utm && typeof body.utm === 'object') {
    for (const k of UTM_KEYS) {
      const v = str(body.utm[k], 100);
      if (v) utm[k] = v;
    }
  }
  const refDomain = referringDomain(str(body.ref, 500));
  const lang = str(body.lang, 10);
  const ai = aiReferrer(refDomain, utm.utm_source);

  return {
    event: '$pageview',
    distinct_id: sid,
    timestamp: now.toISOString(),
    properties: {
      $session_id: sid,
      $current_url: SITE_ORIGIN + pathname,
      $host: 'www.pawpi.info',
      $pathname: pathname,
      $referrer: refDomain ? `https://${refDomain}/` : '$direct',
      $referring_domain: refDomain || '$direct',
      $device_type: device,
      ...(/^(es|en)$/.test(lang) ? { page_lang: lang } : {}),
      ...utm,
      ...(ai ? { ai_referrer: ai } : {}),
      source: 'web',
    },
  };
}

const deps = {
  env: () => process.env,
  posthog: defaultPosthog,
  limiter: createSlidingWindowLimiter({ limit: 60, windowMs: 60_000 }),
};

const noContent = () => new Response(null, { status: 204 });

/** POST /api/telemetry/pageview. Always 204 (or 413/429), never 5xx, never touches the database. */
export async function handlePageview(request, d = deps) {
  try {
    if (d.env().POSTHOG_WEB_ENABLED === 'false') return noContent();
    const declared = Number(request.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return new Response(null, { status: 413 });
    if (!d.limiter.hit(ipKey(request))) return new Response(null, { status: 429 });
    const text = await request.text();
    if (Buffer.byteLength(text) > MAX_BODY_BYTES) return new Response(null, { status: 413 });
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return noContent();
    }
    const e = pageviewEvent(body, { userAgent: request.headers.get('user-agent') });
    if (e) d.posthog.capture(e);
    return noContent();
  } catch {
    return noContent();
  }
}
