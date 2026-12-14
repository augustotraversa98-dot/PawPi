// Privacy policy §5 says the app sends notification COUNTS (the pending-reminder count and the nudge check), in both
// languages, on the served copy and the docs copy; the policy date and the consent version move together.
// Revert record: docs/legal/TEMP-company-identity-revert.md must carry the new date, version and bullet.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PRIVACY_VERSION, TERMS_VERSION } from "@/constants/legal";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const WEB = "anything/apps/web/src/content/legal/";
const DOCS = "docs/legal/";
const section = (text, n) => text.split(/^(?=## )/m).find((part) => part.startsWith(`## ${n}.`)) ?? "";
const flat = (s) => s.replace(/\s+/g, " ");

const EN_BULLET =
  "how many reminder notifications are waiting or showing on your phone, how many of them repeat the same text, and whether the app could read that list, as numbers only and never the text itself";
const ES_BULLET =
  "cuántas notificaciones de recordatorio están programadas o visibles en tu teléfono, cuántas repiten el mismo texto y si la app pudo leer esa lista, solo como números y nunca el texto";

const COPIES = [
  ["en", WEB + "privacy.en.md", DOCS + "privacy-policy.md", EN_BULLET, "**Last updated:** December 14, 2026"],
  ["es", WEB + "privacy.es.md", DOCS + "privacy-policy.es.md", ES_BULLET, "**Última actualización:** 14 de diciembre de 2026"],
];

describe("privacy §5 lists the notification counts", () => {
  it.each(COPIES)("%s: served copy and docs copy name the counts under 'What we collect'", (_l, web, docs, bullet) => {
    for (const file of [web, docs]) {
      const text = read(file);
      const sec = flat(section(text, 5));
      expect(sec, file).toContain(bullet);
      // It sits in the collect list, before the "never collect" part.
      expect(sec.indexOf(bullet), file).toBeLessThan(sec.search(/What we never collect|Qué nunca recopilamos/));
    }
  });

  it.each(COPIES)("%s: section 5 is identical in the served copy and the docs copy", (_l, web, docs) => {
    expect(section(read(web), 5)).toBe(section(read(docs), 5));
  });
});

describe("policy date and consent version move together", () => {
  it.each(COPIES)("%s: 'Last updated' is 14 December 2026 in both copies", (_l, web, docs, _b, line) => {
    expect(read(web)).toContain(line);
    expect(read(docs)).toContain(line);
  });

  it("PRIVACY_VERSION is the new date; TERMS_VERSION is untouched", () => {
    expect(PRIVACY_VERSION).toBe("2026-12-14");
    expect(TERMS_VERSION).toBe("2026-11-27");
  });
});

describe("the temporary-identity revert record is current", () => {
  const doc = read(DOCS + "TEMP-company-identity-revert.md");
  it("names the new privacy date, version and bullet, so a revert does not restore a stale one", () => {
    expect(doc).toContain("2026-12-01");
    expect(doc).toContain("December 1, 2026");
    expect(doc).toContain("1 de diciembre de 2026");
    expect(doc).toContain("2026-12-09");
    expect(doc).toContain("December 9, 2026");
    expect(doc).toContain("2026-12-10");
    expect(doc).toContain("December 10, 2026");
    expect(doc).toContain("2026-12-12");
    expect(doc).toContain("December 12, 2026");
    expect(doc).toContain("2026-12-14");
    expect(doc).toContain("December 14, 2026");
    expect(flat(doc)).toContain(EN_BULLET);
    expect(flat(doc)).toContain(ES_BULLET);
  });
});
