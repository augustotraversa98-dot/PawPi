// Server-side analytics for the PawPi business websites (/sitio/<slug>) and the agent directory (/sitios.json,
// /openapi.json, /mcp). docs/observability/posthog.md, "Business websites and AI agents".
//
// The business pages ship no client script, so they are counted on the server, as each request is answered:
//   - a person's visit to a page             -> PostHog `$pageview`        (shows in PostHog Web analytics)
//   - an AI agent, AI crawler, search engine, link preview or script fetching a page, its markdown / llms.txt /
//     data.json, the directory, the OpenAPI file or the MCP server
//                                             -> PostHog `agent_request`   (agent_name, agent_type, format, site_slug)
//
// PRIVACY (same rules as webPageview.js):
//   - No cookies, nothing stored in the browser, no client script.
//   - The IP never reaches PostHog. A visitor is counted with a hash of (a random salt that changes every UTC day and
//     lives only in this process's memory, the salted network key from ingestLimiter.ipKey, the user agent, the site),
//     so one person reading several pages of one site on one day is one visitor, and nobody can be recognised across
//     days, across sites, or outside this server.
//   - The query string is dropped except utm_* tags and the page language. The referrer is reduced to its host. The
//     user agent is reduced to a device type (people) or a known agent name (bots); the raw string is never sent.
//   - Country: the 2-letter code from the CDN's country header when present (no city, no region).
//   - A person sent by an AI assistant (referrer chatgpt.com, perplexity.ai, claude.ai, ... or utm_source=chatgpt.com)
//     gets ai_referrer=<name>, so "visits from AI" can be reported per business.
//   - Directory and MCP answers record which business slugs they returned (result_slugs, at most 20): how often each
//     business is shown to an AI assistant, even when nobody clicks through.
//   - Kill switch: POSTHOG_WEB_ENABLED=false (nothing is tracked).

import { createHash, randomBytes } from 'node:crypto';
import { posthog as defaultPosthog } from './posthog.js';
import { ipKey as defaultIpKey } from './ingestLimiter.js';
import { aiReferrer, deviceTypeFromUserAgent, referringDomain } from './webPageview.js';

const SITE_ORIGIN = 'https://www.pawpi.info';
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];

// Most specific first. type: ai_agent (fetching live for a person's question), ai_search (AI search index),
// ai_training (model-training crawler), search (classic search engine), preview (link preview in a chat/social app).
const AGENTS = [
  ['ChatGPT-User', 'ChatGPT', 'ai_agent'],
  ['OAI-SearchBot', 'ChatGPT Search', 'ai_search'],
  ['GPTBot', 'OpenAI GPTBot', 'ai_training'],
  ['Claude-User', 'Claude', 'ai_agent'],
  ['Claude-SearchBot', 'Claude Search', 'ai_search'],
  ['ClaudeBot', 'Anthropic ClaudeBot', 'ai_training'],
  ['anthropic-ai', 'Anthropic', 'ai_training'],
  ['Perplexity-User', 'Perplexity', 'ai_agent'],
  ['PerplexityBot', 'Perplexity Search', 'ai_search'],
  ['MistralAI-User', 'Mistral Le Chat', 'ai_agent'],
  ['DuckAssistBot', 'DuckDuckGo AI', 'ai_search'],
  ['Google-Extended', 'Google AI', 'ai_training'],
  ['GoogleOther', 'Google Other', 'ai_training'],
  ['Gemini', 'Gemini', 'ai_agent'],
  ['Applebot-Extended', 'Apple AI', 'ai_training'],
  ['meta-externalagent', 'Meta AI', 'ai_training'],
  ['meta-externalfetcher', 'Meta AI', 'ai_agent'],
  ['Bytespider', 'ByteDance', 'ai_training'],
  ['CCBot', 'Common Crawl', 'ai_training'],
  ['cohere-ai', 'Cohere', 'ai_agent'],
  ['YouBot', 'You.com', 'ai_search'],
  ['Amazonbot', 'Amazon', 'ai_search'],
  ['Googlebot', 'Google', 'search'],
  ['bingbot', 'Bing', 'search'],
  ['Applebot', 'Apple', 'search'],
  ['DuckDuckBot', 'DuckDuckGo', 'search'],
  ['YandexBot', 'Yandex', 'search'],
  ['Baiduspider', 'Baidu', 'search'],
  ['WhatsApp', 'WhatsApp', 'preview'],
  ['facebookexternalhit', 'Facebook', 'preview'],
  ['Twitterbot', 'X', 'preview'],
  ['TelegramBot', 'Telegram', 'preview'],
  ['Slackbot', 'Slack', 'preview'],
  ['Discordbot', 'Discord', 'preview'],
  ['LinkedInBot', 'LinkedIn', 'preview'],
].map(([token, name, type]) => ({ re: new RegExp(token.replace(/[-]/g, '\\-'), 'i'), name, type }));

/**
 * Who is fetching: null for a person's browser, otherwise {name, type}. Unknown bots and scripts are
 * {name: 'Other bot', type: 'other'}.
 */
export function classifyAgent(userAgent) {
  const ua = String(userAgent || '');
  for (const a of AGENTS) if (a.re.test(ua)) return { name: a.name, type: a.type };
  if (deviceTypeFromUserAgent(ua)) return null;
  return { name: 'Other bot', type: 'other' };
}

/** A visitor id that changes every UTC day: one person on one site on one day is one visitor. */
export function createVisitorHasher({ now = () => new Date() } = {}) {
  let day = '';
  let salt = null;
  return (parts) => {
    const today = now().toISOString().slice(0, 10);
    if (today !== day) {
      day = today;
      salt = randomBytes(16);
    }
    const h = createHash('sha256').update(salt);
    for (const p of parts) h.update('\0').update(String(p ?? ''));
    return 'v_' + h.digest('hex').slice(0, 24);
  };
}

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function countryFrom(headers) {
  const c = str(headers.get('cf-ipcountry'), 2).toUpperCase();
  return /^[A-Z]{2}$/.test(c) && c !== 'XX' && c !== 'T1' ? c : null;
}

/**
 * Build the PostHog event for one answered request, or null when nothing should be counted.
 * @param {{request: Request, format: string, slug?: string|null, providerId?: number|string|null,
 *          mcpMethod?: string|null, mcpTool?: string|null, now?: Date, visitorKey?: string|null,
 *          hashVisitor: (parts: unknown[]) => string}} input
 *   format: 'html' | 'pet' | 'markdown' | 'llms' | 'json' | 'directory' | 'openapi' | 'mcp'
 */
export function siteTrafficEvent({ request, format, slug = null, providerId = null, mcpMethod = null, mcpTool = null, resultSlugs = null, now = new Date(), visitorKey = null, hashVisitor }) {
  if (!request || !format) return null;
  const url = new URL(request.url);
  const headers = request.headers;
  const ua = headers.get('user-agent') || '';
  const agent = classifyAgent(ua);
  const country = countryFrom(headers);
  const pathname = url.pathname.replace(/(.)\/+$/, '$1').slice(0, 200);
  const common = {
    $current_url: SITE_ORIGIN + pathname,
    $host: 'www.pawpi.info',
    $pathname: pathname,
    format,
    ...(slug ? { site_slug: slug } : {}),
    ...(providerId != null ? { provider_id: Number(providerId) } : {}),
    ...(country ? { country } : {}),
    source: slug ? 'business_site' : 'agent_directory',
  };

  const isPage = format === 'html' || format === 'pet';
  if (isPage && !agent) {
    const refDomain = referringDomain(str(headers.get('referer'), 500));
    const utm = {};
    for (const k of UTM_KEYS) {
      const v = str(url.searchParams.get(k), 100);
      if (v) utm[k] = v;
    }
    const ai = aiReferrer(refDomain, utm.utm_source);
    const visitor = hashVisitor([visitorKey, ua, slug]);
    return {
      event: '$pageview',
      distinct_id: visitor,
      timestamp: now.toISOString(),
      properties: {
        ...common,
        $session_id: visitor,
        $referrer: refDomain ? `https://${refDomain}/` : '$direct',
        $referring_domain: refDomain || '$direct',
        $device_type: deviceTypeFromUserAgent(ua),
        page_lang: url.searchParams.get('lang') === 'en' ? 'en' : 'es',
        ...utm,
        ...(ai ? { ai_referrer: ai } : {}),
      },
    };
  }

  const who = agent ?? { name: 'Browser', type: 'browser' };
  return {
    event: 'agent_request',
    distinct_id: 'agent:' + who.name,
    timestamp: now.toISOString(),
    properties: {
      ...common,
      agent_name: who.name,
      agent_type: who.type,
      ...(mcpMethod ? { mcp_method: str(mcpMethod, 60) } : {}),
      ...(mcpTool ? { mcp_tool: str(mcpTool, 60) } : {}),
      ...(Array.isArray(resultSlugs) ? { result_slugs: resultSlugs.filter((x) => typeof x === 'string').slice(0, 20), result_count: resultSlugs.length } : {}),
    },
  };
}

/** Business slugs in a directory / MCP answer ({results: [{slug}]} or one business {slug}), or null. */
export function slugsIn(data) {
  if (!data || typeof data !== 'object') return null;
  if (Array.isArray(data.results)) return data.results.map((r) => r?.slug).filter((x) => typeof x === 'string');
  if (typeof data.slug === 'string') return [data.slug];
  return null;
}

const defaultDeps = {
  env: () => process.env,
  posthog: defaultPosthog,
  ipKey: defaultIpKey,
  hashVisitor: createVisitorHasher(),
};

/** Count one answered request. Never throws, never awaits the network. HEAD requests are not counted. */
export function trackSiteRequest(request, info, d = defaultDeps) {
  try {
    if (!request || request.method === 'HEAD') return;
    if (d.env().POSTHOG_WEB_ENABLED === 'false') return;
    const e = siteTrafficEvent({ ...info, request, visitorKey: d.ipKey(request), hashVisitor: d.hashVisitor });
    if (e) d.posthog.capture(e);
  } catch {
    // analytics must never affect the page
  }
}
