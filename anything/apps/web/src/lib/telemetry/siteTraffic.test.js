import { describe, expect, it, vi } from 'vitest';
import { classifyAgent, createVisitorHasher, siteTrafficEvent, slugsIn, trackSiteRequest } from './siteTraffic.js';
import { aiReferrer } from './webPageview.js';

const CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const req = (path, headers = {}, method = 'GET') =>
  new Request('https://www.pawpi.info' + path, { method, headers: { 'user-agent': CHROME, ...headers } });
const hash = createVisitorHasher({ now: () => new Date('2026-12-13T12:00:00Z') });

describe('classifyAgent', () => {
  it('returns null for a person browsing', () => {
    expect(classifyAgent(CHROME)).toBeNull();
  });
  it.each([
    ['Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot', 'ChatGPT', 'ai_agent'],
    ['Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)', 'ChatGPT Search', 'ai_search'],
    ['Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.1; +https://openai.com/gptbot)', 'OpenAI GPTBot', 'ai_training'],
    ['Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)', 'Claude', 'ai_agent'],
    ['Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)', 'Anthropic ClaudeBot', 'ai_training'],
    ['Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)', 'Perplexity Search', 'ai_search'],
    ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Google', 'search'],
    ['Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15 (Applebot-Extended/0.1)', 'Apple AI', 'ai_training'],
    ['WhatsApp/2.23.20.0', 'WhatsApp', 'preview'],
    ['curl/8.4.0', 'Other bot', 'other'],
    ['', 'Other bot', 'other'],
  ])('%s', (ua, name, type) => {
    expect(classifyAgent(ua)).toEqual({ name, type });
  });
});

describe('createVisitorHasher', () => {
  it('is stable within a day and changes the next day', () => {
    let t = new Date('2026-12-13T01:00:00Z');
    const h = createVisitorHasher({ now: () => t });
    const a = h(['k', 'ua', 'site']);
    t = new Date('2026-12-13T23:00:00Z');
    expect(h(['k', 'ua', 'site'])).toBe(a);
    expect(h(['k', 'ua', 'other-site'])).not.toBe(a);
    t = new Date('2026-12-14T00:01:00Z');
    expect(h(['k', 'ua', 'site'])).not.toBe(a);
    expect(a).toMatch(/^v_[0-9a-f]{24}$/);
  });
});

describe('siteTrafficEvent', () => {
  it('counts a person visiting a business site as a $pageview with no raw IP or user agent', () => {
    const request = req('/sitio/lola-vet/?lang=en&utm_source=ig&email=x@y.com', {
      referer: 'https://www.instagram.com/p/abc?x=1',
      'cf-ipcountry': 'AR',
      'cf-connecting-ip': '200.1.2.3',
    });
    const e = siteTrafficEvent({ request, format: 'html', slug: 'lola-vet', providerId: '7', visitorKey: 'net1', hashVisitor: hash, now: new Date('2026-12-13T12:00:00Z') });
    expect(e.event).toBe('$pageview');
    expect(e.distinct_id).toMatch(/^v_/);
    expect(e.properties).toMatchObject({
      $current_url: 'https://www.pawpi.info/sitio/lola-vet',
      $pathname: '/sitio/lola-vet',
      $referring_domain: 'www.instagram.com',
      $device_type: 'Mobile',
      page_lang: 'en',
      utm_source: 'ig',
      site_slug: 'lola-vet',
      provider_id: 7,
      country: 'AR',
      format: 'html',
      source: 'business_site',
    });
    const json = JSON.stringify(e);
    expect(json).not.toContain('200.1.2.3');
    expect(json).not.toContain('x@y.com');
    expect(json).not.toContain('iPhone');
  });

  it('drops our own domain as referrer and bad country codes', () => {
    const e = siteTrafficEvent({ request: req('/sitio/a', { referer: 'https://www.pawpi.info/', 'cf-ipcountry': 'XX' }), format: 'html', slug: 'a', hashVisitor: hash });
    expect(e.properties.$referring_domain).toBe('$direct');
    expect(e.properties.country).toBeUndefined();
  });

  it('counts an AI agent reading a page as agent_request, not a visit', () => {
    const e = siteTrafficEvent({ request: req('/sitio/a', { 'user-agent': 'Mozilla/5.0 (compatible; ChatGPT-User/1.0)' }), format: 'html', slug: 'a', hashVisitor: hash });
    expect(e).toMatchObject({ event: 'agent_request', distinct_id: 'agent:ChatGPT', properties: { agent_name: 'ChatGPT', agent_type: 'ai_agent', site_slug: 'a', format: 'html' } });
  });

  it('counts a browser opening the markdown/json as agent_request with agent_type browser', () => {
    const e = siteTrafficEvent({ request: req('/sitio/a/data.json'), format: 'json', slug: 'a', hashVisitor: hash });
    expect(e.properties).toMatchObject({ agent_name: 'Browser', agent_type: 'browser', format: 'json' });
  });

  it('records MCP method and tool, never arguments', () => {
    const e = siteTrafficEvent({ request: req('/mcp', { 'user-agent': 'Claude-User' }, 'POST'), format: 'mcp', mcpMethod: 'tools/call', mcpTool: 'search_businesses', hashVisitor: hash });
    expect(e.properties).toMatchObject({ source: 'agent_directory', mcp_method: 'tools/call', mcp_tool: 'search_businesses' });
    expect(e.properties.site_slug).toBeUndefined();
  });
});

describe('trackSiteRequest', () => {
  const deps = (env = {}) => ({ env: () => env, posthog: { capture: vi.fn() }, ipKey: () => 'k', hashVisitor: hash });

  it('captures one event', () => {
    const d = deps();
    trackSiteRequest(req('/sitio/a'), { format: 'html', slug: 'a' }, d);
    expect(d.posthog.capture).toHaveBeenCalledTimes(1);
  });
  it('skips HEAD and the kill switch', () => {
    const d = deps({ POSTHOG_WEB_ENABLED: 'false' });
    trackSiteRequest(req('/sitio/a'), { format: 'html', slug: 'a' }, d);
    const d2 = deps();
    trackSiteRequest(req('/sitio/a', {}, 'HEAD'), { format: 'html', slug: 'a' }, d2);
    expect(d.posthog.capture).not.toHaveBeenCalled();
    expect(d2.posthog.capture).not.toHaveBeenCalled();
  });
  it('never throws', () => {
    const d = { ...deps(), posthog: { capture: () => { throw new Error('boom'); } } };
    expect(() => trackSiteRequest(req('/sitio/a'), { format: 'html', slug: 'a' }, d)).not.toThrow();
  });
});

describe('AI referrals and AI impressions', () => {
  it.each([
    ['chatgpt.com', null, 'ChatGPT'],
    ['www.perplexity.ai', null, 'Perplexity'],
    ['claude.ai', null, 'Claude'],
    ['gemini.google.com', null, 'Gemini'],
    ['', 'chatgpt.com', 'ChatGPT'],
    ['www.google.com', null, null],
    ['notchatgpt.com.evil.io', null, null],
  ])('aiReferrer(%s, %s) = %s', (ref, utm, name) => {
    expect(aiReferrer(ref, utm)).toBe(name);
  });

  it('tags a visit that came from ChatGPT with ai_referrer', () => {
    const e = siteTrafficEvent({ request: req('/sitio/a?utm_source=chatgpt.com'), format: 'html', slug: 'a', hashVisitor: hash });
    expect(e.properties).toMatchObject({ ai_referrer: 'ChatGPT', utm_source: 'chatgpt.com' });
    const p = siteTrafficEvent({ request: req('/sitio/a', { referer: 'https://www.perplexity.ai/search/xyz' }), format: 'html', slug: 'a', hashVisitor: hash });
    expect(p.properties.ai_referrer).toBe('Perplexity');
  });

  it('records which businesses a directory or MCP answer showed', () => {
    expect(slugsIn({ results: [{ slug: 'a' }, { slug: 'b' }, {}] })).toEqual(['a', 'b']);
    expect(slugsIn({ slug: 'a', name: 'A' })).toEqual(['a']);
    expect(slugsIn(null)).toBeNull();
    const many = Array.from({ length: 30 }, (_, i) => 's' + i);
    const e = siteTrafficEvent({ request: req('/sitios.json', { 'user-agent': 'ChatGPT-User' }), format: 'directory', resultSlugs: many, hashVisitor: hash });
    expect(e.properties.result_slugs).toHaveLength(20);
    expect(e.properties.result_count).toBe(30);
  });
});
