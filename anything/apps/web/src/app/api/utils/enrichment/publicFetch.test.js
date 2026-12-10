import { describe, it, expect } from "vitest";

// The public-page SSRF guard for business onboarding: any PUBLIC host is allowed, nothing internal ever is. The address
// check runs in the connection's DNS lookup, so these tests drive it through an injected resolver and request function.

import {
  isBlockedAddress,
  normalizePublicUrl,
  fetchPublicPage,
  pageToText,
  findInfoLinks,
  PublicFetchError,
} from "./publicFetch";

const codeOf = (fn) => {
  try {
    fn();
  } catch (e) {
    return e instanceof PublicFetchError ? e.code : `other:${e?.message}`;
  }
  return null;
};

describe("isBlockedAddress", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
    "224.0.0.1", "255.255.255.255", "192.0.2.5", "::1", "::", "fe80::1", "fd00::1", "fc12::1", "ff02::1", "::ffff:10.0.0.1",
    "::ffff:a00:1", "::ffff:7f00:1", "64:ff9b::a00:1", "2002:a00:1::1", "not-an-ip",
  ])("refuses %s", (ip) => expect(isBlockedAddress(ip)).toBe(true));

  it.each(["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700::6810:84e5", "::ffff:8.8.8.8"])("allows public %s", (ip) =>
    expect(isBlockedAddress(ip)).toBe(false),
  );
});

describe("normalizePublicUrl", () => {
  it("adds https:// to a bare domain and drops the fragment", () => {
    expect(normalizePublicUrl("mipeluqueria.com.ar/precios#x").toString()).toBe("https://mipeluqueria.com.ar/precios");
  });
  it.each([
    ["file:///etc/passwd", "protocol"],
    ["ftp://example.com", "protocol"],
    ["https://user:pw@example.com", "credentials"],
    ["https://example.com:8080/", "port"],
    ["http://127.0.0.1/", "ip_literal"],
    ["http://[::1]/", "ip_literal"],
    ["http://2130706433/", "ip_literal"],
    ["http://localhost/", "host"],
    ["http://intranet/", "host"],
    ["https://printer.local/", "host"],
    ["https://db.internal/", "host"],
    ["", "invalid_url"],
  ])("%s → %s", (url, code) => expect(codeOf(() => normalizePublicUrl(url))).toBe(code));
});

// A fake network: the request function calls the guarded lookup exactly as Node's http client would.
function fakeNet(routes, dnsTable) {
  const resolve = (host, _opts, cb) => {
    const ip = dnsTable[host];
    if (!ip) return cb(Object.assign(new Error("nf"), { code: "ENOTFOUND" }));
    return cb(null, (Array.isArray(ip) ? ip : [ip]).map((address) => ({ address, family: address.includes(":") ? 6 : 4 })));
  };
  const requestOnce = (url, { lookup }) =>
    new Promise((ok, fail) => {
      lookup(url.hostname, {}, (err) => {
        if (err) return fail(err);
        const route = routes[url.toString()];
        if (!route) return ok({ status: 404, headers: {}, body: Buffer.alloc(0) });
        ok({ status: route.status ?? 200, headers: route.headers ?? { "content-type": "text/html" }, body: Buffer.from(route.body ?? "") });
      });
    });
  return { resolve, requestOnce };
}

describe("fetchPublicPage", () => {
  it("fetches a public page", async () => {
    const net = fakeNet({ "https://shop.example.com/": { body: "<p>Hola</p>" } }, { "shop.example.com": "93.184.216.34" });
    const page = await fetchPublicPage("shop.example.com", net);
    expect(page.html).toBe("<p>Hola</p>");
    expect(page.url).toBe("https://shop.example.com/");
  });

  it("refuses a hostname that resolves to a private address (checked at connect time)", async () => {
    const net = fakeNet({}, { "evil.example.com": "169.254.169.254" });
    await expect(fetchPublicPage("https://evil.example.com/", net)).rejects.toMatchObject({ code: "private_address" });
  });

  it("refuses when ANY of the answers is private", async () => {
    const net = fakeNet({}, { "mixed.example.com": ["93.184.216.34", "10.0.0.5"] });
    await expect(fetchPublicPage("https://mixed.example.com/", net)).rejects.toMatchObject({ code: "private_address" });
  });

  it("re-checks a redirect hop: a redirect to an internal address is refused", async () => {
    const net = fakeNet(
      { "https://ok.example.com/": { status: 302, headers: { location: "http://127.0.0.1/admin" } } },
      { "ok.example.com": "93.184.216.34" },
    );
    await expect(fetchPublicPage("https://ok.example.com/", net)).rejects.toMatchObject({ code: "ip_literal" });
  });

  it("follows a safe redirect", async () => {
    const net = fakeNet(
      {
        "http://ok.example.com/": { status: 301, headers: { location: "https://www.ok.example.com/" } },
        "https://www.ok.example.com/": { body: "<h1>Hi</h1>" },
      },
      { "ok.example.com": "93.184.216.34", "www.ok.example.com": "93.184.216.34" },
    );
    const page = await fetchPublicPage("http://ok.example.com/", net);
    expect(page.url).toBe("https://www.ok.example.com/");
  });

  it("stops after too many redirects", async () => {
    const net = fakeNet(
      { "https://loop.example.com/": { status: 302, headers: { location: "/" } } },
      { "loop.example.com": "93.184.216.34" },
    );
    await expect(fetchPublicPage("https://loop.example.com/", net)).rejects.toMatchObject({ code: "too_many_redirects" });
  });

  it("refuses a non-HTML answer", async () => {
    const net = fakeNet(
      { "https://img.example.com/": { headers: { "content-type": "image/png" }, body: "x" } },
      { "img.example.com": "93.184.216.34" },
    );
    await expect(fetchPublicPage("https://img.example.com/", net)).rejects.toMatchObject({ code: "not_html" });
  });
});

describe("pageToText", () => {
  it("keeps visible text by line, drops scripts/styles, keeps JSON-LD, decodes entities", () => {
    const html = `<html><head><title>Peluquer&iacute;a Canina</title><meta name="description" content="Ba&ntilde;os y cortes">
      <script type="application/ld+json">{"openingHours":"Mo-Fr 09:00-18:00"}</script><style>p{}</style></head>
      <body><script>alert(1)</script><ul><li>Baño $15.000</li><li>Corte $20.000</li></ul><!-- hidden --></body></html>`;
    const out = pageToText(html);
    expect(out.title).toBe("Peluquería Canina");
    expect(out.description).toBe("Baños y cortes");
    expect(out.text).toContain("Mo-Fr 09:00-18:00");
    expect(out.text).toContain("Baño $15.000\nCorte $20.000");
    expect(out.text).not.toContain("alert");
    expect(out.text).not.toContain("hidden");
  });
});

describe("findInfoLinks", () => {
  it("returns same-site price/service/hours pages only", () => {
    const html = `<a href="/precios">Precios</a><a href="https://other.com/precios">x</a><a href="/blog">Blog</a>
      <a href="servicios.html">Nuestros servicios</a><a href="/contacto">Contacto</a><a href="/horarios">Horarios</a>`;
    expect(findInfoLinks(html, "https://pelu.example.com/")).toEqual([
      "https://pelu.example.com/precios",
      "https://pelu.example.com/servicios.html",
      "https://pelu.example.com/contacto",
    ]);
  });
});
