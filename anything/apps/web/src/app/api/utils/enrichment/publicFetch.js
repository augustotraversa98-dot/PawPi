// enrichment/publicFetch — fetch ONE public web page (a business's own website) on the server, safely.
//
// The storage fetcher (./safeFetch) only talks to the app's own storage hosts. A business website can be any host, so this
// guard works the other way round: any public host is allowed, and everything that is not public on the internet is refused.
//
//   • http or https only, ports 80/443 only, no user:password@ in the URL, no IP literals at all.
//   • The address check happens INSIDE the connection (a custom DNS `lookup`), so the address that is checked is the address
//     that is connected to. A hostname that resolves to a private, loopback, link-local, CGNAT, multicast or reserved address
//     is refused, and a DNS answer that changes between "check" and "connect" (DNS rebinding) cannot slip through.
//   • Redirects are never followed blindly: each hop is parsed and re-checked the same way (at most 3).
//   • A hard time limit for the whole fetch, a byte cap on the body (the rest is never read), and HTML/text only.
//   • No cookies, no credentials, a plain user agent that says who we are.
//
// Everything fails with PublicFetchError (a short, safe `code`); callers turn that into "nothing found", never a 500.

import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";

export const PUBLIC_FETCH_LIMITS = Object.freeze({
  maxBytes: 1.5 * 1024 * 1024,
  timeoutMs: 12000,
  maxRedirects: 3,
  maxUrlChars: 2048,
});

const USER_AGENT = "PawPiBot/1.0 (+https://pawpi.info; business profile import requested by the business)";

export class PublicFetchError extends Error {
  constructor(code) {
    super(`public fetch refused: ${code}`);
    this.name = "PublicFetchError";
    this.code = code;
  }
}

// --- address rules -------------------------------------------------------------

function ipv4Blocked(ip) {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // "this" network, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 192 && b === 0) return true; // IETF protocol assignments + TEST-NET-1 (192.0.0/24, 192.0.2/24)
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51) return true; // TEST-NET-2
  if (a === 203 && b === 0) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

function ipv6Blocked(ip) {
  const low = ip.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (low === "::" || low === "::1") return true;
  // IPv4-mapped / -compatible (::ffff:10.0.0.1, ::ffff:a00:1): judge the embedded IPv4.
  const mapped = low.match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipv4Blocked(mapped[1]);
  const hexMapped = low.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    return ipv4Blocked(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  if (/^fe[89ab][0-9a-f]:/.test(low)) return true; // link-local fe80::/10
  if (/^f[cd][0-9a-f]{2}:/.test(low)) return true; // unique local fc00::/7
  if (/^ff[0-9a-f]{2}:/.test(low)) return true; // multicast
  if (low.startsWith("64:ff9b:")) return true; // NAT64 can reach IPv4 private space
  if (low.startsWith("2001:db8:") || low.startsWith("2001:0db8:")) return true; // documentation
  if (low.startsWith("2002:")) return true; // 6to4 can embed any IPv4
  return false;
}

/** true when `ip` (an IPv4 or IPv6 address string) is NOT a public internet address. */
export function isBlockedAddress(ip) {
  const family = net.isIP(String(ip).replace(/^\[|\]$/g, "").split("%")[0]);
  if (family === 4) return ipv4Blocked(String(ip));
  if (family === 6) return ipv6Blocked(String(ip));
  return true; // not an address at all
}

/**
 * Parse and check a URL typed by a person ("mipeluqueria.com", "https://x.com/precios").
 * Adds https:// when no scheme was typed. Returns a URL or throws PublicFetchError.
 */
export function normalizePublicUrl(raw) {
  let text = String(raw ?? "").trim();
  if (!text || text.length > PUBLIC_FETCH_LIMITS.maxUrlChars) throw new PublicFetchError("invalid_url");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new PublicFetchError("invalid_url");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new PublicFetchError("protocol");
  if (url.username || url.password) throw new PublicFetchError("credentials");
  if (url.port && url.port !== "80" && url.port !== "443") throw new PublicFetchError("port");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || net.isIP(host.replace(/^\[|\]$/g, "")) || host.startsWith("[")) throw new PublicFetchError("ip_literal");
  // A public website has a dot in its name and no internal-only suffix.
  if (!host.includes(".")) throw new PublicFetchError("host");
  if (/\.(local|localhost|internal|intranet|lan|home|corp|localdomain|home\.arpa)$/.test(host) || host === "localhost") {
    throw new PublicFetchError("host");
  }
  url.hash = "";
  return url;
}

// The DNS lookup used for the actual connection: resolve, then refuse unless EVERY answer is public.
function guardedLookup(resolve = dns.lookup) {
  return (hostname, options, callback) => {
    const cb = typeof options === "function" ? options : callback;
    const opts = typeof options === "function" ? {} : { ...(options || {}) };
    resolve(hostname, { ...opts, all: true }, (error, addresses) => {
      if (error) return cb(error);
      const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: opts.family || 4 }];
      if (list.length === 0 || list.some((a) => isBlockedAddress(a.address))) {
        return cb(new PublicFetchError("private_address"));
      }
      if (opts.all) return cb(null, list);
      return cb(null, list[0].address, list[0].family);
    });
  };
}

// One GET, no redirect following. Resolves { status, headers, body: Buffer, contentType }.
function requestOnce(url, { deadline, lookup }) {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return reject(new PublicFetchError("timeout"));
    const req = client.request(
      url,
      {
        method: "GET",
        lookup,
        agent: false, // a fresh connection: never reuse a socket opened for another host
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml,text/plain;q=0.8",
          "accept-language": "es,en;q=0.8",
        },
        timeout: remaining,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, headers: res.headers, body: Buffer.alloc(0) });
        }
        const declared = Number(res.headers["content-length"]);
        if (Number.isFinite(declared) && declared > PUBLIC_FETCH_LIMITS.maxBytes) {
          res.destroy();
          return reject(new PublicFetchError("too_large"));
        }
        const chunks = [];
        let total = 0;
        res.on("data", (chunk) => {
          total += chunk.length;
          if (total > PUBLIC_FETCH_LIMITS.maxBytes) {
            // Keep what fits: the start of a page is where the business info usually is.
            res.destroy();
            return resolve({ status, headers: res.headers, body: Buffer.concat(chunks), truncated: true });
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve({ status, headers: res.headers, body: Buffer.concat(chunks) }));
        res.on("error", () => reject(new PublicFetchError("read_failed")));
      },
    );
    req.on("timeout", () => req.destroy(new PublicFetchError("timeout")));
    req.on("error", (error) =>
      reject(error instanceof PublicFetchError ? error : new PublicFetchError(error?.code === "ENOTFOUND" ? "not_found" : "connect_failed")),
    );
    req.end();
  });
}

/**
 * fetchPublicPage(rawUrl, opts) → { url, status, html } for an HTML or text page.
 * Throws PublicFetchError on anything refused or failed. opts.requestOnce / opts.resolve are for tests.
 */
export async function fetchPublicPage(rawUrl, opts = {}) {
  const doRequest = opts.requestOnce || requestOnce;
  const lookup = guardedLookup(opts.resolve);
  const deadline = Date.now() + PUBLIC_FETCH_LIMITS.timeoutMs;
  let url = normalizePublicUrl(rawUrl);
  for (let hop = 0; hop <= PUBLIC_FETCH_LIMITS.maxRedirects; hop++) {
    const res = await doRequest(url, { deadline, lookup });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers?.location;
      if (!location) throw new PublicFetchError("bad_redirect");
      let next;
      try {
        next = new URL(String(location), url);
      } catch {
        throw new PublicFetchError("bad_redirect");
      }
      url = normalizePublicUrl(next.toString());
      continue;
    }
    if (res.status < 200 || res.status >= 300) throw new PublicFetchError(`http_${res.status}`);
    const type = String(res.headers?.["content-type"] || "").toLowerCase();
    if (type && !type.includes("html") && !type.startsWith("text/")) throw new PublicFetchError("not_html");
    const charset = (type.match(/charset=([\w-]+)/) || [])[1]?.toLowerCase();
    const encoding = charset === "iso-8859-1" || charset === "latin1" || charset === "windows-1252" ? "latin1" : "utf8";
    return { url: url.toString(), status: res.status, html: res.body.toString(encoding) };
  }
  throw new PublicFetchError("too_many_redirects");
}

// --- HTML → readable text --------------------------------------------------------

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ntilde: "ñ", Ntilde: "Ñ", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", uuml: "ü", iexcl: "¡", iquest: "¿", euro: "€", deg: "°" };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " ";
    }
    return ENTITIES[code] ?? whole;
  });
}

/**
 * pageToText(html) → { title, description, text }: the visible words of a page, in reading order, with line breaks kept at
 * block boundaries (so price lists stay one item per line). Scripts, styles, svg, comments, hidden inputs are dropped.
 * JSON-LD (schema.org LocalBusiness) is kept as its own block because it often carries hours, phone and address.
 */
export function pageToText(html, { maxChars = 60000 } = {}) {
  const source = String(html ?? "");
  const title = decodeEntities((source.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim()).slice(0, 200);
  const description = decodeEntities(
    source.match(/<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]*content=["']([^"']+)["']/i)?.[1] ?? "",
  ).trim().slice(0, 500);
  const jsonLd = [...source.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1].trim())
    .join("\n")
    .slice(0, 8000);
  const body = source
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article|\/header|\/footer|\/table|\/ul|\/ol)\b[^>]*>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<[^>]+>/g, " ");
  const text = decodeEntities(body)
    .split("\n")
    .map((line) => line.replace(/[ \t\r\f\v]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  const combined = [jsonLd ? `[structured data]\n${jsonLd}` : "", text].filter(Boolean).join("\n\n");
  return { title, description, text: combined.slice(0, maxChars) };
}

/** Same-site links that look like prices / services / hours / contact pages, best first (at most `max`). */
export function findInfoLinks(html, baseUrl, { max = 3 } = {}) {
  let base;
  try {
    base = new URL(baseUrl);
  } catch {
    return [];
  }
  const wanted = /(precio|tarifa|servicio|service|price|pricing|menu|carta|producto|product|tienda|shop|turno|horario|hours|contact|contacto|nosotros|about)/i;
  const seen = new Set([base.toString()]);
  const links = [];
  for (const m of String(html ?? "").matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = m[2].replace(/<[^>]+>/g, " ");
    if (!wanted.test(m[1]) && !wanted.test(label)) continue;
    let url;
    try {
      url = new URL(m[1], base);
    } catch {
      continue;
    }
    if (url.hostname !== base.hostname || (url.protocol !== "https:" && url.protocol !== "http:")) continue;
    url.hash = "";
    const key = url.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(key);
    if (links.length >= max) break;
  }
  return links;
}
