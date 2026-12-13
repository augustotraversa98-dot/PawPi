import { describe, expect, it } from "vitest";
import { EMAIL_MARK_URL, escapeHtml, renderBrandedEmail, safeUrl, unsubscribeHeaders, withoutPaws } from "./layout";

describe("renderBrandedEmail", () => {
  const render = (extra = {}) =>
    renderBrandedEmail({
      lang: "es",
      preheader: "Vista previa",
      kicker: "Vet <Sur>",
      heading: "Hola & bienvenida",
      blocks: [
        { p: "Línea uno\nLínea dos" },
        false,
        { list: ["a", null, "b"] },
        { rows: [["Cuándo", "mañana"], ["Servicio", null]] },
        { code: "123456", label: "Tu código" },
        { button: { label: "Abrir", url: "https://www.pawpi.info/x?a=1&b=2" } },
        { card: { title: "Tarjeta", body: "Cuerpo", button: { label: "Ir", url: "https://example.com" } } },
        { note: "Nota" },
        { divider: true },
      ],
      ...extra,
    });

  it("is a full table-based document with the brand mark, wordmark and dark-mode styles", () => {
    const { html } = render();
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('<html lang="es"');
    expect(html).toContain(EMAIL_MARK_URL);
    expect(html).toContain(">PawPi</td>");
    expect(html).toContain('name="color-scheme" content="light dark"');
    expect(html).toContain("prefers-color-scheme:dark");
    expect(html).toContain('role="presentation"');
    expect(html).not.toContain("🐾");
  });

  it("escapes every string and keeps line breaks", () => {
    const { html } = render();
    expect(html).toContain("Vet &lt;Sur&gt;");
    expect(html).toContain("Hola &amp; bienvenida");
    expect(html).toContain("Línea uno<br>Línea dos");
    expect(html).toContain('href="https://www.pawpi.info/x?a=1&amp;b=2"');
  });

  it("drops links that are not http(s) and rows without a value", () => {
    const { html, text } = render({ blocks: [{ button: { label: "Bad", url: "javascript:alert(1)" } }, { rows: [["Servicio", ""]] }] });
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("Bad");
    expect(text).not.toContain("Bad");
    expect(text).not.toContain("Servicio");
  });

  it("builds a plain-text twin from the same blocks", () => {
    const { text } = render();
    expect(text).toContain("Hola & bienvenida");
    expect(text).toContain("• a\n• b");
    expect(text).toContain("Cuándo: mañana");
    expect(text).toContain("Tu código\n123456");
    expect(text).toContain("Abrir: https://www.pawpi.info/x?a=1&b=2");
    expect(text).toContain("El equipo de PawPi");
    expect(text).toContain("support@pawpi.info");
    expect(text).not.toMatch(/<(p|br|table|a) /);
  });

  it("adds the unsubscribe link only when given one, in the email's language", () => {
    expect(render().html).not.toContain("Dejar de recibir");
    const es = render({ footer: { unsubscribeUrl: "https://www.pawpi.info/u?t=1", reason: "Porque sí." } });
    expect(es.html).toContain("Dejar de recibir estos emails");
    expect(es.text).toContain("Dejar de recibir estos emails: https://www.pawpi.info/u?t=1");
    expect(es.text).toContain("Porque sí.");
    const en = render({ lang: "en", footer: { unsubscribeUrl: "https://www.pawpi.info/u?t=1" } });
    expect(en.html).toContain("Stop these emails");
    expect(en.html).toContain('<html lang="en"');
  });

  it("signoff can be replaced or hidden", () => {
    expect(render({ signoff: "Vet Sur" }).text).toContain("Vet Sur");
    expect(render({ signoff: false }).text).not.toContain("El equipo de PawPi");
  });
});

describe("helpers", () => {
  it("safeUrl only allows http(s)", () => {
    expect(safeUrl("https://a.b/c")).toBe("https://a.b/c");
    expect(safeUrl(" http://a.b ")).toBe("http://a.b");
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("https://a.b/\"><script>")).toBeNull();
    expect(safeUrl(null)).toBeNull();
  });
  it("escapeHtml escapes quotes too", () => {
    expect(escapeHtml(`"'<>&`)).toBe("&quot;&#39;&lt;&gt;&amp;");
  });
  it("unsubscribeHeaders is one-click or empty", () => {
    expect(unsubscribeHeaders("https://x.y/u")).toEqual({
      "List-Unsubscribe": "<https://x.y/u>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(unsubscribeHeaders(undefined)).toEqual({});
  });
  it("withoutPaws removes the emoji cleanly", () => {
    expect(withoutPaws("Mango te extraña 🐾")).toBe("Mango te extraña");
    expect(withoutPaws("lista 🐾 Una foto. 🐾")).toBe("lista Una foto.");
  });
});
