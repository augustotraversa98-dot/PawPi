# TEMPORARY company identity on the legal pages — revert record

**Status: temporary. To be reverted.**

| | |
|---|---|
| Date of the change | 2026-11-27 |
| `origin/main` before the change | `c3d28e5b0e8471979713804cfa82540ada0e8c3d` |
| Temporary identity | Tanquetats 2022, NIF/CIF B10579803, Calle Torrente 18 26, 46014 Valencia, Spain |
| Contact email | support@pawpi.info (unchanged) |
| Not provided, so not published | Registro Mercantil data |

## Previous dates and consent versions

| Document | Old "Last updated" (EN) | Old "Last updated" (ES) | New |
|---|---|---|---|
| Privacy Policy (web + `docs/legal` copy) | November 26, 2026 | 26 de noviembre de 2026 | 2026-11-27, then 2026-12-01 (see "Later change") |
| Terms of Service (web + `docs/legal` copy) | November 25, 2026 | 25 de noviembre de 2026 | 2026-11-27 |
| EULA (web only) | 2026-08-16 | 16-08-2026 | 2026-11-27 (ES: 27-11-2026) |
| Support (web, `support.md`, `support.html`) | no date line | no date line | no date line |

| Constant (`anything/apps/web/src/constants/legal.js`) | Old | New |
|---|---|---|
| `TERMS_VERSION` | `2026-11-25` | `2026-11-27` |
| `PRIVACY_VERSION` | `2026-11-25` | `2026-11-27`, then `2026-12-01` (see "Later change") |

Before this change the Privacy Policy date (November 26) was already one day later than `PRIVACY_VERSION` (`2026-11-25`).

## Later change on 2026-12-01 (not part of the temporary identity; it STAYS after a revert)

A bullet was added to Privacy §5 "What we collect" (EN and ES, in both the served copy and `docs/legal`), because the app
sends anonymous counts of reminder notifications (the pending-reminder count and the daily-nudge check). The Privacy
"Last updated" date and `PRIVACY_VERSION` moved forward with it:

| What | Value after this change |
|---|---|
| Privacy "Last updated" (EN, web + `docs/legal`) | `**Last updated:** December 1, 2026` |
| Privacy "Última actualización" (ES, web + `docs/legal`) | `**Última actualización:** 1 de diciembre de 2026` |
| `PRIVACY_VERSION` | `2026-12-01` |
| `TERMS_VERSION` | `2026-11-27` (unchanged) |

Added bullet, EN (Privacy §5, after the "type of technical error" bullet):

```text
- how many reminder notifications are waiting or showing on your phone, how many of them repeat the
  same text, and whether the app could read that list, as numbers only and never the text itself;
```

Added bullet, ES (Privacy §5, after the "tipo de error técnico" bullet):

```text
- cuántas notificaciones de recordatorio están programadas o visibles en tu teléfono, cuántas repiten
  el mismo texto y si la app pudo leer esa lista, solo como números y nunca el texto;
```

What this means for a revert:

- **Keep the bullet.** It is not part of the temporary identity. Do not delete it in option 2 step 2; it has no `A` row.
- **Consent rows:** rows in `legal_consents` stamped `2026-12-01` mean "accepted the temporary identity text and the
  notification-counts bullet". Move forward from here: the revert date must be later than `2026-12-01`, and neither
  `2026-11-27` nor `2026-12-01` may be reused for the restored text.
- **Option 1 will conflict.** `git revert` of the squash commit touches the Privacy "Last updated" lines and the
  `PRIVACY_VERSION` line that this change edited again. Use option 2.
- The test `anything/apps/web/src/app/legal-notificationCounts.test.js` pins the date, version and bullet. At a revert, change
  its date and version lines to the revert day (it must keep checking the bullet).

## Later change on 2026-12-09 (not part of the temporary identity; it STAYS after a revert)

A subsection "Anonymous pet insights" / "Estadísticas anónimas sobre mascotas" was added at the end of Privacy §5, plus one
line in §3 (legitimate interests) and one bullet in §4 (EN and ES, served copy and `docs/legal`), for the anonymized
aggregate statistics of migration 0182 (`docs/insights-data-foundation.md`). Dates moved forward with it:

| What | Value after this change |
|---|---|
| Privacy "Last updated" (EN, web + `docs/legal`) | `**Last updated:** December 9, 2026` |
| Privacy "Última actualización" (ES, web + `docs/legal`) | `**Última actualización:** 9 de diciembre de 2026` |
| `PRIVACY_VERSION` | `2026-12-09` |
| `TERMS_VERSION` | `2026-11-27` (unchanged) |

A revert of the temporary identity must keep this text and use a date later than `2026-12-09`.

## How to revert

The consent versions must move **forward** on a revert. Rows in `legal_consents` stamped `2026-11-27` mean "accepted the
temporary text", so never reuse an old version string, `2026-11-27` or `2026-12-01` for the restored text.

### Option 1 — `git revert` the squash commit (preferred while no later change touched these files)

1. `git fetch origin main`
2. Find the commit: `git log origin/main --grep '^TEMP: ' --format='%h %s'`
3. In a new branch off `origin/main`: `git revert <that sha>` (one parent, so no `-m`). This also removes this file;
   read it afterwards with `git show <that sha>:docs/legal/TEMP-company-identity-revert.md`.
4. The revert restores the old dates and versions. Now set the "Last updated" line of Privacy and Terms (EN and ES, in
   `anything/apps/web/src/content/legal/` **and** `docs/legal/`) and of the EULA (EN and ES, web only) to the day of the
   revert, and set `TERMS_VERSION` and `PRIVACY_VERSION` to that same date.
5. Run `npm test` in `anything/apps/web`, open a PR, merge on green. Merging deploys to Railway.
6. If step 3 conflicts because a later change edited the same files, use option 2. It will: see "Later change on 2026-12-01".

### Option 2 — restore by hand

1. For every `E` row in the table, replace the exact new string with the exact old string in each listed file.
   The "Last updated" rows are covered by step 4, and the two version rows by step 5.
2. Delete every added block `A1`–`A5` (full text below) from each listed file.
3. Delete `anything/apps/web/src/app/legal-companyIdentity.test.jsx`.
4. Set "Last updated" in Privacy and Terms (EN and ES, web and `docs/legal`) and in the EULA (EN and ES, web only) to
   the day of the revert.
5. Set `TERMS_VERSION` and `PRIVACY_VERSION` to that same date.
6. Check nothing is left: `git grep -n -e 'Tanquetats' -e 'B10579803' -- anything docs/legal` should only match this file.
   Then check the old identity is back: `git grep -n 'Matacos' -- anything/apps/web/src/content/legal`.
7. Run `npm test` in `anything/apps/web`, open a PR, merge on green.

### After either option

Open `/privacy`, `/terms`, `/eula` and `/support` (add `?lang=en` for English) and check the footer. Remove entry 4 from
`docs/todo-future.md` if it is still there.

## Every changed file: old and new strings

`<br>` in a cell is a line break in the file.

| ID | File | Lang | What | Exact old string | Exact new string |
|---|---|---|---|---|---|
| E1 | `anything/apps/web/src/content/legal/privacy.en.md` | EN | Last updated | `**Last updated:** November 26, 2026` | `**Last updated:** December 1, 2026` |
| E1 | `docs/legal/privacy-policy.md` | EN | Last updated | `**Last updated:** November 26, 2026` | `**Last updated:** December 1, 2026` |
| E2 | `anything/apps/web/src/content/legal/privacy.en.md` | EN | Privacy intro | `This Privacy Policy explains how Augusto Traversa ("PawPi," "we," "us") collects, uses, and` | `This Privacy Policy explains how Tanquetats 2022 ("PawPi," "we," "us") collects, uses, and` |
| E2 | `docs/legal/privacy-policy.md` | EN | Privacy intro | `This Privacy Policy explains how Augusto Traversa ("PawPi," "we," "us") collects, uses, and` | `This Privacy Policy explains how Tanquetats 2022 ("PawPi," "we," "us") collects, uses, and` |
| E3 | `anything/apps/web/src/content/legal/privacy.en.md` | EN | Privacy §1 controller block | `- **Augusto Traversa**`<br>`- Matacos y Alborada S/N`<br>`- Contact: **support@pawpi.info**` | `- **Tanquetats 2022**`<br>`- NIF/CIF: B10579803`<br>`- Calle Torrente 18 26, 46014 Valencia, Spain`<br>`- Contact: **support@pawpi.info**` |
| E3 | `docs/legal/privacy-policy.md` | EN | Privacy §1 controller block | `- **Augusto Traversa**`<br>`- Matacos y Alborada S/N`<br>`- Contact: **support@pawpi.info**` | `- **Tanquetats 2022**`<br>`- NIF/CIF: B10579803`<br>`- Calle Torrente 18 26, 46014 Valencia, Spain`<br>`- Contact: **support@pawpi.info**` |
| E4 | `anything/apps/web/src/content/legal/privacy.en.md` | EN | Privacy §16 contact | `Questions about this Policy or your data: **support@pawpi.info**, Augusto Traversa,`<br>`Matacos y Alborada S/N.` | `Questions about this Policy or your data: **support@pawpi.info**, Tanquetats 2022,`<br>`Calle Torrente 18 26, 46014 Valencia, Spain.` |
| E4 | `docs/legal/privacy-policy.md` | EN | Privacy §16 contact | `Questions about this Policy or your data: **support@pawpi.info**, Augusto Traversa,`<br>`Matacos y Alborada S/N.` | `Questions about this Policy or your data: **support@pawpi.info**, Tanquetats 2022,`<br>`Calle Torrente 18 26, 46014 Valencia, Spain.` |
| E5 | `anything/apps/web/src/content/legal/privacy.es.md` | ES | Last updated | `**Última actualización:** 26 de noviembre de 2026` | `**Última actualización:** 1 de diciembre de 2026` |
| E5 | `docs/legal/privacy-policy.es.md` | ES | Last updated | `**Última actualización:** 26 de noviembre de 2026` | `**Última actualización:** 1 de diciembre de 2026` |
| E6 | `anything/apps/web/src/content/legal/privacy.es.md` | ES | Privacy intro | `Esta Política de Privacidad explica cómo Augusto Traversa ("PawPi", "nosotros") recopila, usa y` | `Esta Política de Privacidad explica cómo Tanquetats 2022 ("PawPi", "nosotros") recopila, usa y` |
| E6 | `docs/legal/privacy-policy.es.md` | ES | Privacy intro | `Esta Política de Privacidad explica cómo Augusto Traversa ("PawPi", "nosotros") recopila, usa y` | `Esta Política de Privacidad explica cómo Tanquetats 2022 ("PawPi", "nosotros") recopila, usa y` |
| E7 | `anything/apps/web/src/content/legal/privacy.es.md` | ES | Privacy §1 controller block | `- **Augusto Traversa**`<br>`- Matacos y Alborada S/N`<br>`- Contacto: **support@pawpi.info**` | `- **Tanquetats 2022**`<br>`- NIF/CIF: B10579803`<br>`- Calle Torrente 18 26, 46014 Valencia, Spain`<br>`- Contacto: **support@pawpi.info**` |
| E7 | `docs/legal/privacy-policy.es.md` | ES | Privacy §1 controller block | `- **Augusto Traversa**`<br>`- Matacos y Alborada S/N`<br>`- Contacto: **support@pawpi.info**` | `- **Tanquetats 2022**`<br>`- NIF/CIF: B10579803`<br>`- Calle Torrente 18 26, 46014 Valencia, Spain`<br>`- Contacto: **support@pawpi.info**` |
| E8 | `anything/apps/web/src/content/legal/privacy.es.md` | ES | Privacy §16 contact | `Consultas sobre esta Política o tus datos: **support@pawpi.info**, Augusto Traversa,`<br>`Matacos y Alborada S/N.` | `Consultas sobre esta Política o tus datos: **support@pawpi.info**, Tanquetats 2022,`<br>`Calle Torrente 18 26, 46014 Valencia, Spain.` |
| E8 | `docs/legal/privacy-policy.es.md` | ES | Privacy §16 contact | `Consultas sobre esta Política o tus datos: **support@pawpi.info**, Augusto Traversa,`<br>`Matacos y Alborada S/N.` | `Consultas sobre esta Política o tus datos: **support@pawpi.info**, Tanquetats 2022,`<br>`Calle Torrente 18 26, 46014 Valencia, Spain.` |
| E9 | `anything/apps/web/src/content/legal/terms.en.md` | EN | Last updated | `**Last updated:** November 25, 2026` | `**Last updated:** November 27, 2026` |
| E9 | `docs/legal/terms-of-service.md` | EN | Last updated | `**Last updated:** November 25, 2026` | `**Last updated:** November 27, 2026` |
| E10 | `anything/apps/web/src/content/legal/terms.en.md` | EN | Terms intro (provider) | `"Service"), provided by Augusto Traversa ("PawPi," "we," "us"). By creating an account or using` | `"Service"), provided by Tanquetats 2022 ("PawPi," "we," "us"). By creating an account or using` |
| E10 | `docs/legal/terms-of-service.md` | EN | Terms intro (provider) | `"Service"), provided by Augusto Traversa ("PawPi," "we," "us"). By creating an account or using` | `"Service"), provided by Tanquetats 2022 ("PawPi," "we," "us"). By creating an account or using` |
| E11 | `anything/apps/web/src/content/legal/terms.en.md` | EN | Terms §15 governing law and courts | `These Terms are governed by the laws of Argentina, without regard to conflict-of-laws rules.`<br>`Disputes will be resolved in the courts of the City of Buenos Aires, Argentina, unless mandatory local law provides otherwise.` | `Unless mandatory consumer-protection law provides otherwise, these Terms are governed by Spanish`<br>`law, and disputes will be resolved in the courts of Valencia, Spain.` |
| E11 | `docs/legal/terms-of-service.md` | EN | Terms §15 governing law and courts | `These Terms are governed by the laws of Argentina, without regard to conflict-of-laws rules.`<br>`Disputes will be resolved in the courts of the City of Buenos Aires, Argentina, unless mandatory local law provides otherwise.` | `Unless mandatory consumer-protection law provides otherwise, these Terms are governed by Spanish`<br>`law, and disputes will be resolved in the courts of Valencia, Spain.` |
| E12 | `anything/apps/web/src/content/legal/terms.en.md` | EN | Terms §16 contact | `Questions about these Terms: **support@pawpi.info**, Augusto Traversa, Matacos y Alborada S/N.` | `Questions about these Terms: **support@pawpi.info**, Tanquetats 2022, Calle Torrente 18 26, 46014 Valencia, Spain.` |
| E12 | `docs/legal/terms-of-service.md` | EN | Terms §16 contact | `Questions about these Terms: **support@pawpi.info**, Augusto Traversa, Matacos y Alborada S/N.` | `Questions about these Terms: **support@pawpi.info**, Tanquetats 2022, Calle Torrente 18 26, 46014 Valencia, Spain.` |
| E13 | `anything/apps/web/src/content/legal/terms.es.md` | ES | Last updated | `**Última actualización:** 25 de noviembre de 2026` | `**Última actualización:** 27 de noviembre de 2026` |
| E13 | `docs/legal/terms-of-service.es.md` | ES | Last updated | `**Última actualización:** 25 de noviembre de 2026` | `**Última actualización:** 27 de noviembre de 2026` |
| E14 | `anything/apps/web/src/content/legal/terms.es.md` | ES | Terms intro (provider) | `relacionados (el "Servicio"), provistos por Augusto Traversa ("PawPi", "nosotros"). Al crear una` | `relacionados (el "Servicio"), provistos por Tanquetats 2022 ("PawPi", "nosotros"). Al crear una` |
| E14 | `docs/legal/terms-of-service.es.md` | ES | Terms intro (provider) | `relacionados (el "Servicio"), provistos por Augusto Traversa ("PawPi", "nosotros"). Al crear una` | `relacionados (el "Servicio"), provistos por Tanquetats 2022 ("PawPi", "nosotros"). Al crear una` |
| E15 | `anything/apps/web/src/content/legal/terms.es.md` | ES | Terms §15 governing law and courts | `Estos Términos se rigen por las leyes de la República Argentina, sin considerar sus normas de conflicto`<br>`de leyes. Las disputas se resolverán en los tribunales de la Ciudad de Buenos Aires, Argentina, salvo`<br>`que una ley local imperativa disponga lo contrario.` | `Salvo que la normativa imperativa de protección de las personas consumidoras disponga lo contrario,`<br>`estos Términos se rigen por la ley española y las disputas se resolverán en los juzgados y tribunales`<br>`de Valencia, España.` |
| E15 | `docs/legal/terms-of-service.es.md` | ES | Terms §15 governing law and courts | `Estos Términos se rigen por las leyes de la República Argentina, sin considerar sus normas de conflicto`<br>`de leyes. Las disputas se resolverán en los tribunales de la Ciudad de Buenos Aires, Argentina, salvo`<br>`que una ley local imperativa disponga lo contrario.` | `Salvo que la normativa imperativa de protección de las personas consumidoras disponga lo contrario,`<br>`estos Términos se rigen por la ley española y las disputas se resolverán en los juzgados y tribunales`<br>`de Valencia, España.` |
| E16 | `anything/apps/web/src/content/legal/terms.es.md` | ES | Terms §16 contact | `Consultas sobre estos Términos: **support@pawpi.info**, Augusto Traversa, Matacos y Alborada S/N.` | `Consultas sobre estos Términos: **support@pawpi.info**, Tanquetats 2022, Calle Torrente 18 26, 46014 Valencia, Spain.` |
| E16 | `docs/legal/terms-of-service.es.md` | ES | Terms §16 contact | `Consultas sobre estos Términos: **support@pawpi.info**, Augusto Traversa, Matacos y Alborada S/N.` | `Consultas sobre estos Términos: **support@pawpi.info**, Tanquetats 2022, Calle Torrente 18 26, 46014 Valencia, Spain.` |
| E17 | `anything/apps/web/src/content/legal/support.en.md` | EN | Support footer identity line | `PawPi — Augusto Traversa, Matacos y Alborada S/N. Contact: **support@pawpi.info**` | `PawPi — Tanquetats 2022, NIF/CIF B10579803, Calle Torrente 18 26, 46014 Valencia, Spain. Contact: **support@pawpi.info**` |
| E17 | `docs/legal/support.md` | EN | Support footer identity line | `PawPi — Augusto Traversa, Matacos y Alborada S/N. Contact: **support@pawpi.info**` | `PawPi — Tanquetats 2022, NIF/CIF B10579803, Calle Torrente 18 26, 46014 Valencia, Spain. Contact: **support@pawpi.info**` |
| E18 | `anything/apps/web/src/content/legal/support.es.md` | ES | Support footer identity line | `PawPi — Augusto Traversa, Matacos y Alborada S/N. Contacto: **support@pawpi.info**` | `PawPi — Tanquetats 2022, NIF/CIF B10579803, Calle Torrente 18 26, 46014 Valencia, Spain. Contacto: **support@pawpi.info**` |
| E19 | `docs/legal/support.html` | EN | Support footer identity line | `<p>PawPi — Augusto Traversa, Matacos y Alborada S/N · support@pawpi.info</p>` | `<p>PawPi — Tanquetats 2022, NIF/CIF B10579803, Calle Torrente 18 26, 46014 Valencia, Spain · support@pawpi.info</p>` |
| E20 | `anything/apps/web/src/components/brand/SiteFooter.jsx` | EN + ES (one string) | Site footer copyright line | `© 2026 PawPi · Augusto Traversa` | `© 2026 PawPi · Tanquetats 2022` |
| E21 | `anything/apps/web/src/constants/legal.js` | n/a | TERMS_VERSION | `export const TERMS_VERSION = process.env.NEXT_PUBLIC_TERMS_VERSION \|\| "2026-11-25";` | `export const TERMS_VERSION = process.env.NEXT_PUBLIC_TERMS_VERSION \|\| "2026-11-27";` |
| E22 | `anything/apps/web/src/constants/legal.js` | n/a | PRIVACY_VERSION | `export const PRIVACY_VERSION = process.env.NEXT_PUBLIC_PRIVACY_VERSION \|\| "2026-11-25";` | `export const PRIVACY_VERSION = process.env.NEXT_PUBLIC_PRIVACY_VERSION \|\| "2026-12-01";` |
| E23 | `anything/apps/web/src/app/publicPagesContent.test.jsx` | EN + ES (one assertion) | Existing footer test | `expect(footer.getByText(/© 2026 PawPi · Augusto Traversa/)).toBeInTheDocument();` | `expect(footer.getByText(/© 2026 PawPi · Tanquetats 2022/)).toBeInTheDocument();` |
| E24 | `anything/apps/web/src/content/legal/eula.en.md` | EN | EULA last updated | `> Last updated: 2026-08-16. Contact: support@pawpi.info.` | `> Last updated: 2026-11-27. Contact: support@pawpi.info.` |
| E25 | `anything/apps/web/src/content/legal/eula.en.md` | EN | EULA header governing law | `> Governing law: Argentina. This EULA supplements the PawPi Terms of Service and Privacy Policy.` | `> Governing law: Spain. This EULA supplements the PawPi Terms of Service and Privacy Policy.` |
| E26 | `anything/apps/web/src/content/legal/eula.en.md` | EN | EULA §7 privacy rights timeframes | `(including access and deletion within the timeframes required by Argentine law), and how to contact us. You` | `(including access and deletion within the timeframes required by applicable law, including the GDPR and, if`<br>`you are in Argentina, Argentine law), and how to contact us. You` |
| E27 | `anything/apps/web/src/content/legal/eula.en.md` | EN | EULA §9 liability that cannot be limited | `that cannot be limited under Argentine law.` | `that cannot be limited under Spanish law or under mandatory consumer-protection law that applies to you.` |
| E28 | `anything/apps/web/src/content/legal/eula.en.md` | EN | EULA §10 governing law | `This EULA is governed by the laws of Argentina.` | `Unless mandatory consumer-protection law provides otherwise, this EULA is governed by Spanish law.` |
| E29 | `anything/apps/web/src/content/legal/eula.es.md` | ES | EULA last updated | `> Última actualización: 16-08-2026. Contacto: support@pawpi.info.` | `> Última actualización: 27-11-2026. Contacto: support@pawpi.info.` |
| E30 | `anything/apps/web/src/content/legal/eula.es.md` | ES | EULA header governing law | `> Ley aplicable: Argentina. Este EULA complementa los Términos del Servicio y la Política de Privacidad de` | `> Ley aplicable: España. Este EULA complementa los Términos del Servicio y la Política de Privacidad de` |
| E31 | `anything/apps/web/src/content/legal/eula.es.md` | ES | EULA §7 privacy rights timeframes | `subencargados, tus derechos (incluidos el acceso y la eliminación dentro de los plazos exigidos por la ley`<br>`argentina) y cómo contactarnos.` | `subencargados, tus derechos (incluidos el acceso y la eliminación dentro de los plazos exigidos por la ley`<br>`aplicable, incluidos el RGPD y, si estás en Argentina, la ley argentina) y cómo contactarnos.` |
| E32 | `anything/apps/web/src/content/legal/eula.es.md` | ES | EULA §9 liability that cannot be limited | `limita la responsabilidad que no pueda limitarse conforme a la ley argentina.` | `limita la responsabilidad que no pueda limitarse conforme a la ley española o a la normativa imperativa de`<br>`protección de las personas consumidoras que se te aplique.` |
| E33 | `anything/apps/web/src/content/legal/eula.es.md` | ES | EULA §10 governing law | `Este EULA se rige por las leyes de Argentina.` | `Salvo que la normativa imperativa de protección de las personas consumidoras disponga lo contrario, este EULA se rige por la ley española.` |
| A1 | `anything/apps/web/src/content/legal/privacy.en.md` | EN | Privacy §10 subsection: EU/Spain rights, AEPD, transfers (added) | (nothing) | full text under A1 below |
| A1 | `docs/legal/privacy-policy.md` | EN | Privacy §10 subsection: EU/Spain rights, AEPD, transfers (added) | (nothing) | full text under A1 below |
| A2 | `anything/apps/web/src/content/legal/privacy.es.md` | ES | Privacy §10 subsection: EU/Spain rights, AEPD, transfers (added) | (nothing) | full text under A2 below |
| A2 | `docs/legal/privacy-policy.es.md` | ES | Privacy §10 subsection: EU/Spain rights, AEPD, transfers (added) | (nothing) | full text under A2 below |
| A3 | `anything/apps/web/src/content/legal/terms.en.md` | EN | Terms §17 Legal notice (added) | (nothing) | full text under A3 below |
| A3 | `docs/legal/terms-of-service.md` | EN | Terms §17 Legal notice (added) | (nothing) | full text under A3 below |
| A4 | `anything/apps/web/src/content/legal/terms.es.md` | ES | Terms §17 Aviso legal (added) | (nothing) | full text under A4 below |
| A4 | `docs/legal/terms-of-service.es.md` | ES | Terms §17 Aviso legal (added) | (nothing) | full text under A4 below |
| A5 | `docs/todo-future.md` | EN | todo-future entry (added) | (nothing) | full text under A5 below |
| N1 | `anything/apps/web/src/app/legal-companyIdentity.test.jsx` | EN + ES | New test file (added) | (file did not exist) | delete the file |
| N2 | `docs/legal/TEMP-company-identity-revert.md` | EN | This record (added) | (file did not exist) | delete after the revert, or keep as history |

## Verbatim original text of everything replaced

### E1 — Last updated (EN)

Files: `anything/apps/web/src/content/legal/privacy.en.md`, `docs/legal/privacy-policy.md`

Original:

```text
**Last updated:** November 26, 2026
```

Replaced with:

```text
**Last updated:** November 27, 2026
```

### E2 — Privacy intro (EN)

Files: `anything/apps/web/src/content/legal/privacy.en.md`, `docs/legal/privacy-policy.md`

Original:

```text
This Privacy Policy explains how Augusto Traversa ("PawPi," "we," "us") collects, uses, and
```

Replaced with:

```text
This Privacy Policy explains how Tanquetats 2022 ("PawPi," "we," "us") collects, uses, and
```

### E3 — Privacy §1 controller block (EN)

Files: `anything/apps/web/src/content/legal/privacy.en.md`, `docs/legal/privacy-policy.md`

Original:

```text
- **Augusto Traversa**
- Matacos y Alborada S/N
- Contact: **support@pawpi.info**
```

Replaced with:

```text
- **Tanquetats 2022**
- NIF/CIF: B10579803
- Calle Torrente 18 26, 46014 Valencia, Spain
- Contact: **support@pawpi.info**
```

### E4 — Privacy §16 contact (EN)

Files: `anything/apps/web/src/content/legal/privacy.en.md`, `docs/legal/privacy-policy.md`

Original:

```text
Questions about this Policy or your data: **support@pawpi.info**, Augusto Traversa,
Matacos y Alborada S/N.
```

Replaced with:

```text
Questions about this Policy or your data: **support@pawpi.info**, Tanquetats 2022,
Calle Torrente 18 26, 46014 Valencia, Spain.
```

### E5 — Last updated (ES)

Files: `anything/apps/web/src/content/legal/privacy.es.md`, `docs/legal/privacy-policy.es.md`

Original:

```text
**Última actualización:** 26 de noviembre de 2026
```

Replaced with:

```text
**Última actualización:** 27 de noviembre de 2026
```

### E6 — Privacy intro (ES)

Files: `anything/apps/web/src/content/legal/privacy.es.md`, `docs/legal/privacy-policy.es.md`

Original:

```text
Esta Política de Privacidad explica cómo Augusto Traversa ("PawPi", "nosotros") recopila, usa y
```

Replaced with:

```text
Esta Política de Privacidad explica cómo Tanquetats 2022 ("PawPi", "nosotros") recopila, usa y
```

### E7 — Privacy §1 controller block (ES)

Files: `anything/apps/web/src/content/legal/privacy.es.md`, `docs/legal/privacy-policy.es.md`

Original:

```text
- **Augusto Traversa**
- Matacos y Alborada S/N
- Contacto: **support@pawpi.info**
```

Replaced with:

```text
- **Tanquetats 2022**
- NIF/CIF: B10579803
- Calle Torrente 18 26, 46014 Valencia, Spain
- Contacto: **support@pawpi.info**
```

### E8 — Privacy §16 contact (ES)

Files: `anything/apps/web/src/content/legal/privacy.es.md`, `docs/legal/privacy-policy.es.md`

Original:

```text
Consultas sobre esta Política o tus datos: **support@pawpi.info**, Augusto Traversa,
Matacos y Alborada S/N.
```

Replaced with:

```text
Consultas sobre esta Política o tus datos: **support@pawpi.info**, Tanquetats 2022,
Calle Torrente 18 26, 46014 Valencia, Spain.
```

### E9 — Last updated (EN)

Files: `anything/apps/web/src/content/legal/terms.en.md`, `docs/legal/terms-of-service.md`

Original:

```text
**Last updated:** November 25, 2026
```

Replaced with:

```text
**Last updated:** November 27, 2026
```

### E10 — Terms intro (provider) (EN)

Files: `anything/apps/web/src/content/legal/terms.en.md`, `docs/legal/terms-of-service.md`

Original:

```text
"Service"), provided by Augusto Traversa ("PawPi," "we," "us"). By creating an account or using
```

Replaced with:

```text
"Service"), provided by Tanquetats 2022 ("PawPi," "we," "us"). By creating an account or using
```

### E11 — Terms §15 governing law and courts (EN)

Files: `anything/apps/web/src/content/legal/terms.en.md`, `docs/legal/terms-of-service.md`

Original:

```text
These Terms are governed by the laws of Argentina, without regard to conflict-of-laws rules.
Disputes will be resolved in the courts of the City of Buenos Aires, Argentina, unless mandatory local law provides otherwise.
```

Replaced with:

```text
Unless mandatory consumer-protection law provides otherwise, these Terms are governed by Spanish
law, and disputes will be resolved in the courts of Valencia, Spain.
```

### E12 — Terms §16 contact (EN)

Files: `anything/apps/web/src/content/legal/terms.en.md`, `docs/legal/terms-of-service.md`

Original:

```text
Questions about these Terms: **support@pawpi.info**, Augusto Traversa, Matacos y Alborada S/N.
```

Replaced with:

```text
Questions about these Terms: **support@pawpi.info**, Tanquetats 2022, Calle Torrente 18 26, 46014 Valencia, Spain.
```

### E13 — Last updated (ES)

Files: `anything/apps/web/src/content/legal/terms.es.md`, `docs/legal/terms-of-service.es.md`

Original:

```text
**Última actualización:** 25 de noviembre de 2026
```

Replaced with:

```text
**Última actualización:** 27 de noviembre de 2026
```

### E14 — Terms intro (provider) (ES)

Files: `anything/apps/web/src/content/legal/terms.es.md`, `docs/legal/terms-of-service.es.md`

Original:

```text
relacionados (el "Servicio"), provistos por Augusto Traversa ("PawPi", "nosotros"). Al crear una
```

Replaced with:

```text
relacionados (el "Servicio"), provistos por Tanquetats 2022 ("PawPi", "nosotros"). Al crear una
```

### E15 — Terms §15 governing law and courts (ES)

Files: `anything/apps/web/src/content/legal/terms.es.md`, `docs/legal/terms-of-service.es.md`

Original:

```text
Estos Términos se rigen por las leyes de la República Argentina, sin considerar sus normas de conflicto
de leyes. Las disputas se resolverán en los tribunales de la Ciudad de Buenos Aires, Argentina, salvo
que una ley local imperativa disponga lo contrario.
```

Replaced with:

```text
Salvo que la normativa imperativa de protección de las personas consumidoras disponga lo contrario,
estos Términos se rigen por la ley española y las disputas se resolverán en los juzgados y tribunales
de Valencia, España.
```

### E16 — Terms §16 contact (ES)

Files: `anything/apps/web/src/content/legal/terms.es.md`, `docs/legal/terms-of-service.es.md`

Original:

```text
Consultas sobre estos Términos: **support@pawpi.info**, Augusto Traversa, Matacos y Alborada S/N.
```

Replaced with:

```text
Consultas sobre estos Términos: **support@pawpi.info**, Tanquetats 2022, Calle Torrente 18 26, 46014 Valencia, Spain.
```

### E17 — Support footer identity line (EN)

Files: `anything/apps/web/src/content/legal/support.en.md`, `docs/legal/support.md`

Original:

```text
PawPi — Augusto Traversa, Matacos y Alborada S/N. Contact: **support@pawpi.info**
```

Replaced with:

```text
PawPi — Tanquetats 2022, NIF/CIF B10579803, Calle Torrente 18 26, 46014 Valencia, Spain. Contact: **support@pawpi.info**
```

### E18 — Support footer identity line (ES)

Files: `anything/apps/web/src/content/legal/support.es.md`

Original:

```text
PawPi — Augusto Traversa, Matacos y Alborada S/N. Contacto: **support@pawpi.info**
```

Replaced with:

```text
PawPi — Tanquetats 2022, NIF/CIF B10579803, Calle Torrente 18 26, 46014 Valencia, Spain. Contacto: **support@pawpi.info**
```

### E19 — Support footer identity line (EN)

Files: `docs/legal/support.html`

Original:

```text
<p>PawPi — Augusto Traversa, Matacos y Alborada S/N · support@pawpi.info</p>
```

Replaced with:

```text
<p>PawPi — Tanquetats 2022, NIF/CIF B10579803, Calle Torrente 18 26, 46014 Valencia, Spain · support@pawpi.info</p>
```

### E20 — Site footer copyright line (EN + ES (one string))

Files: `anything/apps/web/src/components/brand/SiteFooter.jsx`

Original:

```text
© 2026 PawPi · Augusto Traversa
```

Replaced with:

```text
© 2026 PawPi · Tanquetats 2022
```

### E21 — TERMS_VERSION (n/a)

Files: `anything/apps/web/src/constants/legal.js`

Original:

```text
export const TERMS_VERSION = process.env.NEXT_PUBLIC_TERMS_VERSION || "2026-11-25";
```

Replaced with:

```text
export const TERMS_VERSION = process.env.NEXT_PUBLIC_TERMS_VERSION || "2026-11-27";
```

### E22 — PRIVACY_VERSION (n/a)

Files: `anything/apps/web/src/constants/legal.js`

Original:

```text
export const PRIVACY_VERSION = process.env.NEXT_PUBLIC_PRIVACY_VERSION || "2026-11-25";
```

Replaced with:

```text
export const PRIVACY_VERSION = process.env.NEXT_PUBLIC_PRIVACY_VERSION || "2026-11-27";
```

### E23 — Existing footer test (EN + ES (one assertion))

Files: `anything/apps/web/src/app/publicPagesContent.test.jsx`

Original:

```text
expect(footer.getByText(/© 2026 PawPi · Augusto Traversa/)).toBeInTheDocument();
```

Replaced with:

```text
expect(footer.getByText(/© 2026 PawPi · Tanquetats 2022/)).toBeInTheDocument();
```

### E24 — EULA last updated (EN)

Files: `anything/apps/web/src/content/legal/eula.en.md`

Original:

```text
> Last updated: 2026-08-16. Contact: support@pawpi.info.
```

Replaced with:

```text
> Last updated: 2026-11-27. Contact: support@pawpi.info.
```

### E25 — EULA header governing law (EN)

Files: `anything/apps/web/src/content/legal/eula.en.md`

Original:

```text
> Governing law: Argentina. This EULA supplements the PawPi Terms of Service and Privacy Policy.
```

Replaced with:

```text
> Governing law: Spain. This EULA supplements the PawPi Terms of Service and Privacy Policy.
```

### E26 — EULA §7 privacy rights timeframes (EN)

Files: `anything/apps/web/src/content/legal/eula.en.md`

Original:

```text
(including access and deletion within the timeframes required by Argentine law), and how to contact us. You
```

Replaced with:

```text
(including access and deletion within the timeframes required by applicable law, including the GDPR and, if
you are in Argentina, Argentine law), and how to contact us. You
```

### E27 — EULA §9 liability that cannot be limited (EN)

Files: `anything/apps/web/src/content/legal/eula.en.md`

Original:

```text
that cannot be limited under Argentine law.
```

Replaced with:

```text
that cannot be limited under Spanish law or under mandatory consumer-protection law that applies to you.
```

### E28 — EULA §10 governing law (EN)

Files: `anything/apps/web/src/content/legal/eula.en.md`

Original:

```text
This EULA is governed by the laws of Argentina.
```

Replaced with:

```text
Unless mandatory consumer-protection law provides otherwise, this EULA is governed by Spanish law.
```

### E29 — EULA last updated (ES)

Files: `anything/apps/web/src/content/legal/eula.es.md`

Original:

```text
> Última actualización: 16-08-2026. Contacto: support@pawpi.info.
```

Replaced with:

```text
> Última actualización: 27-11-2026. Contacto: support@pawpi.info.
```

### E30 — EULA header governing law (ES)

Files: `anything/apps/web/src/content/legal/eula.es.md`

Original:

```text
> Ley aplicable: Argentina. Este EULA complementa los Términos del Servicio y la Política de Privacidad de
```

Replaced with:

```text
> Ley aplicable: España. Este EULA complementa los Términos del Servicio y la Política de Privacidad de
```

### E31 — EULA §7 privacy rights timeframes (ES)

Files: `anything/apps/web/src/content/legal/eula.es.md`

Original:

```text
subencargados, tus derechos (incluidos el acceso y la eliminación dentro de los plazos exigidos por la ley
argentina) y cómo contactarnos.
```

Replaced with:

```text
subencargados, tus derechos (incluidos el acceso y la eliminación dentro de los plazos exigidos por la ley
aplicable, incluidos el RGPD y, si estás en Argentina, la ley argentina) y cómo contactarnos.
```

### E32 — EULA §9 liability that cannot be limited (ES)

Files: `anything/apps/web/src/content/legal/eula.es.md`

Original:

```text
limita la responsabilidad que no pueda limitarse conforme a la ley argentina.
```

Replaced with:

```text
limita la responsabilidad que no pueda limitarse conforme a la ley española o a la normativa imperativa de
protección de las personas consumidoras que se te aplique.
```

### E33 — EULA §10 governing law (ES)

Files: `anything/apps/web/src/content/legal/eula.es.md`

Original:

```text
Este EULA se rige por las leyes de Argentina.
```

Replaced with:

```text
Salvo que la normativa imperativa de protección de las personas consumidoras disponga lo contrario, este EULA se rige por la ley española.
```

## Full text of everything added

### A1 — Privacy §10 subsection: EU/Spain rights, AEPD, transfers (EN)

Files: `anything/apps/web/src/content/legal/privacy.en.md`, `docs/legal/privacy-policy.md`

Position: end of §10, directly before the "## 11." heading. Delete the block below plus the one blank line that separates it from its neighbour.

````markdown
### Rights under EU and Spanish data protection law

The data controller is established in Spain, so the EU General Data Protection Regulation (GDPR) and
Spain's Organic Law 3/2018 on the Protection of Personal Data and the Guarantee of Digital Rights
(LOPDGDD) apply to this processing, wherever you live. You have the rights of access, rectification,
erasure, restriction of processing, data portability, and objection. To exercise them, write to
**support@pawpi.info**. You also have the right to lodge a complaint with the Spanish Data Protection
Agency (Agencia Española de Protección de Datos, AEPD): [www.aepd.es](https://www.aepd.es). These
rights add to, and do not limit, any rights you have under the law of the place where you live.

Some of the providers listed in Section 8 may process your information outside the European Economic
Area; where the GDPR requires it, we use appropriate safeguards for those transfers (see Section 13).
````

### A2 — Privacy §10 subsection: EU/Spain rights, AEPD, transfers (ES)

Files: `anything/apps/web/src/content/legal/privacy.es.md`, `docs/legal/privacy-policy.es.md`

Position: end of §10, directly before the "## 11." heading. Delete the block below plus the one blank line that separates it from its neighbour.

````markdown
### Derechos según la normativa de protección de datos de la UE y de España

El responsable de los datos está establecido en España, por lo que a este tratamiento se le aplican el
Reglamento General de Protección de Datos de la UE (RGPD) y la Ley Orgánica 3/2018, de Protección de
Datos Personales y garantía de los derechos digitales (LOPDGDD), vivas donde vivas. Tenés derecho de
acceso, rectificación, supresión, limitación del tratamiento, portabilidad de los datos y oposición.
Para ejercerlos, escribinos a **support@pawpi.info**. También tenés derecho a presentar una
reclamación ante la Agencia Española de Protección de Datos (AEPD):
[www.aepd.es](https://www.aepd.es). Estos derechos se suman a los que tengas según la ley del lugar
donde vivís, y no los limitan.

Algunos de los proveedores indicados en la Sección 8 pueden procesar tu información fuera del Espacio
Económico Europeo; cuando el RGPD lo exige, usamos salvaguardas adecuadas para esas transferencias
(ver Sección 13).
````

### A3 — Terms §17 Legal notice (EN)

Files: `anything/apps/web/src/content/legal/terms.en.md`, `docs/legal/terms-of-service.md`

Position: end of the file, after §16. Delete the block below plus the one blank line that separates it from its neighbour.

````markdown
## 17. Legal notice

Information provided under Spain's Law 34/2002 on Information Society Services and Electronic
Commerce (LSSI-CE). The PawPi app and the pawpi.info website are provided by:

- **Legal name:** Tanquetats 2022
- **NIF/CIF:** B10579803
- **Address:** Calle Torrente 18 26, 46014 Valencia, Spain
- **Email:** **support@pawpi.info**
````

### A4 — Terms §17 Aviso legal (ES)

Files: `anything/apps/web/src/content/legal/terms.es.md`, `docs/legal/terms-of-service.es.md`

Position: end of the file, after §16. Delete the block below plus the one blank line that separates it from its neighbour.

````markdown
## 17. Aviso legal

Información facilitada conforme a la Ley 34/2002, de servicios de la sociedad de la información y de
comercio electrónico (LSSI-CE). La app PawPi y el sitio web pawpi.info son provistos por:

- **Razón social:** Tanquetats 2022
- **NIF/CIF:** B10579803
- **Domicilio:** Calle Torrente 18 26, 46014 Valencia, Spain
- **Correo electrónico:** **support@pawpi.info**
````

### A5 — todo-future entry (EN)

Files: `docs/todo-future.md`

Position: end of the file. Delete the block below plus the one blank line that separates it from its neighbour.

````markdown
## 4. TEMPORARY legal identity (Tanquetats 2022) — revert after the ElevenLabs grant answer

- **What it is:** the legal pages (privacy, terms, support, EN + ES), the `docs/legal` copies and the site footer name
  Tanquetats 2022 as controller/provider, the Terms use Spanish law and the courts of Valencia, and the EULA uses
  Spanish law. This is temporary.
- **To change it back:** follow [`docs/legal/TEMP-company-identity-revert.md`](legal/TEMP-company-identity-revert.md)
  (old and new strings, added sections, previous dates and consent versions).
````

## Added after this change: Smart Entry (Quick add) privacy wording — KEEP on a revert

These blocks were added later, by the Smart Entry privacy wording change. They are **not** part of the temporary identity:
a revert of the temporary identity must leave every one of them in place. None of them contains an identity string, no
existing line was edited, and no "Last updated" line or consent version was touched.

With option 1 (`git revert`), check afterwards that these blocks are still there. With option 2, do not delete them.

### SE-EN-B1 — §2, in "Information you provide", directly before "Support communications"

Files: `anything/apps/web/src/content/legal/privacy.en.md`, `docs/legal/privacy-policy.md`

````markdown
- **Quick add (typed or dictated entries)** — if the app offers Quick add and you use it, the sentence
  or short note you type or dictate about your dog. If you dictate, your phone's speech recognition
  turns your voice into text; on iPhone this can involve Apple's servers. PawPi does not store your
  audio or that text. The records and reminders you review and confirm are stored like any other record.
````

### SE-EN-B2 — §3, directly before "Legitimate interests"

Files: `anything/apps/web/src/content/legal/privacy.en.md`, `docs/legal/privacy-policy.md`

````markdown
- **Consent for voice in Quick add** — before the microphone is first used, the app asks you. You can
  decline and type instead, and you can withdraw the permission at any time by turning off the
  microphone or speech recognition for PawPi in your device settings.
````

### SE-EN-B3 — §4, directly after the bullet about reading Vet Record documents

Files: `anything/apps/web/src/content/legal/privacy.en.md`, `docs/legal/privacy-policy.md`

````markdown
- turn a sentence you type or dictate in Quick add into suggested records and reminders, using an AI
  service (Anthropic's Claude). Nothing is saved until you review and confirm it (see Section 8);
````

### SE-EN-B4 — §8, directly after the Anthropic bullet

Files: `anything/apps/web/src/content/legal/privacy.en.md`, `docs/legal/privacy-policy.md`

````markdown
- **Anthropic** (Claude), Quick add — Purpose: Reading the sentence you type or dictate in Quick add and suggesting records and reminders you review before anything is saved; Data involved: When you tap Review, we send the text of your entry, today's date, your time zone, the app language, and a fixed instruction from PawPi with the list of record fields to fill in. PawPi does not add your name, email address, account details or your dog's name to that request, although what you write may contain them. Audio is not sent to Anthropic.
- **Your phone's speech recognition** (Apple on iPhone; the speech service on your Android phone) — Purpose: Turning your voice into text, only if you use the microphone in Quick add; Data involved: Your voice while you dictate and the text recognised from it, handled by that service under its own privacy policy. On iPhone this can involve Apple's servers. [Apple's privacy policy](https://www.apple.com/legal/privacy/)
- **ElevenLabs** — Purpose: Turning a voice recording into text on our server, only if we switch this option on; the current app does not send audio to it; Data involved: The recording and the language, passed on by our server without your name or account details and not stored by PawPi. ElevenLabs handles it under [its own privacy policy](https://elevenlabs.io/privacy-policy).
````

### SE-EN-B5 — §9, a new paragraph directly after the paragraph about Anthropic retention

Files: `anything/apps/web/src/content/legal/privacy.en.md`, `docs/legal/privacy-policy.md`

````markdown
PawPi does not store the audio or the sentence you give Quick add, and does not write the sentence to
its logs. Anthropic keeps content sent through its API as described above. What your phone's speech
recognition, or ElevenLabs if that option is switched on, keeps follows that provider's own policy.
Records and reminders you confirm are kept and deleted like any other record.
````

### SE-ES-B1 — §2, in "Información que vos aportás", directly before "Comunicaciones de soporte"

Files: `anything/apps/web/src/content/legal/privacy.es.md`, `docs/legal/privacy-policy.es.md`

````markdown
- **Carga rápida (lo que escribís o dictás)** — si la app ofrece la carga rápida y la usás, la frase o
  nota corta que escribís o dictás sobre tu perro. Si dictás, el reconocimiento de voz de tu teléfono
  convierte tu voz en texto; en iPhone esto puede usar servidores de Apple. PawPi no guarda tu audio ni
  ese texto. Los registros y recordatorios que revisás y confirmás se guardan como cualquier otro.
````

### SE-ES-B2 — §3, directly before "Intereses legítimos"

Files: `anything/apps/web/src/content/legal/privacy.es.md`, `docs/legal/privacy-policy.es.md`

````markdown
- **Consentimiento para la voz en la carga rápida** — antes de usar el micrófono por primera vez, la app
  te lo pide. Podés no aceptar y escribir, y podés retirar el permiso en cualquier momento desactivando
  el micrófono o el reconocimiento de voz para PawPi en los ajustes de tu dispositivo.
````

### SE-ES-B3 — §4, directly after the bullet about reading Vet Record documents

Files: `anything/apps/web/src/content/legal/privacy.es.md`, `docs/legal/privacy-policy.es.md`

````markdown
- convertir una frase que escribís o dictás en la carga rápida en registros y recordatorios sugeridos,
  usando un servicio de inteligencia artificial (Claude, de Anthropic). No se guarda nada hasta que lo
  revisás y lo confirmás (ver Sección 8);
````

### SE-ES-B4 — §8, directly after the Anthropic bullet

Files: `anything/apps/web/src/content/legal/privacy.es.md`, `docs/legal/privacy-policy.es.md`

````markdown
- **Anthropic** (Claude), carga rápida — Finalidad: Leer la frase que escribís o dictás en la carga rápida y sugerir registros y recordatorios que revisás antes de que se guarde algo; Datos involucrados: Cuando tocás Revisar, enviamos el texto que cargaste, la fecha de hoy, tu zona horaria, el idioma de la app y una instrucción fija de PawPi con la lista de campos a completar. PawPi no agrega a ese pedido tu nombre, tu correo, los datos de tu cuenta ni el nombre de tu perro, aunque lo que escribas puede contenerlos. El audio no se envía a Anthropic.
- **El reconocimiento de voz de tu teléfono** (Apple en iPhone; el servicio de voz de tu teléfono Android) — Finalidad: Convertir tu voz en texto, solo si usás el micrófono en la carga rápida; Datos involucrados: Tu voz mientras dictás y el texto reconocido, tratados por ese servicio según su propia política de privacidad. En iPhone esto puede usar servidores de Apple. [Política de privacidad de Apple](https://www.apple.com/legal/privacy/)
- **ElevenLabs** — Finalidad: Convertir en texto una grabación de voz en nuestro servidor, solo si activamos esa opción; la app actual no le envía audio; Datos involucrados: La grabación y el idioma, que nuestro servidor le pasa sin tu nombre ni los datos de tu cuenta y que PawPi no guarda. ElevenLabs la trata según [su propia política de privacidad](https://elevenlabs.io/privacy-policy).
````

### SE-ES-B5 — §9, a new paragraph directly after the paragraph about Anthropic retention

Files: `anything/apps/web/src/content/legal/privacy.es.md`, `docs/legal/privacy-policy.es.md`

````markdown
PawPi no guarda el audio ni la frase que le das a la carga rápida, y no escribe la frase en sus
registros técnicos. Anthropic conserva el contenido enviado a su API como se describe arriba. Lo que
conserve el reconocimiento de voz de tu teléfono, o ElevenLabs si se activa esa opción, se rige por la
política de ese proveedor. Los registros y recordatorios que confirmás se conservan y se borran como
cualquier otro registro.
````
