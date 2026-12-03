# Night run 2026-12-02: admin console report

Autonomous run, no human watching. Scope: three problems you reported, then steps A to E of the admin console plan.
**Nothing here is device-tested** and no production setting, variable or database was touched.

## TL;DR: what you do in the morning

1. **Apply the migrations** in the Supabase SQL editor, in this order. After each one, run its verify file; every row
   must read PASS:
   `0166_admin_audit_log.sql` → `verify_0166.sql` (9 rows), `0167_admin_overview_users.sql` → `verify_0167.sql` (8),
   `0168_admin_roles.sql` → `verify_0168.sql` (9), `0169_admin_businesses.sql` → `verify_0169.sql` (6).
   0169 needs 0168. Until a migration is applied the app keeps working: its screen says "not set up yet", and the audit
   log silently skips writing (it logs the error).
2. **Set the Railway variables** on service **PawPi** (project `surprising-clarity`), in this order. Set the switch last:
   | # | Variable | Value |
   |---|---|---|
   | 1 | `ADMIN_CONSOLE_URL` | `https://admin-console.pawpi.info` |
   | 2 | `ADMIN_LEGACY_REDIRECT_UNTIL` | `2027-01-02` (30 days) |
   | 3 | `ADMIN_CONSOLE_HOST` | `admin-console.pawpi.info` ← **the switch** |
   One redeploy. Do not set `AUTH_URL`; do not touch `CORS_ORIGINS`, `SMART_ENTRY_ENABLED` or anything else.
   **Rollback:** delete `ADMIN_CONSOLE_HOST` and let Railway redeploy (about 2 minutes). Full runbook:
   `docs/admin-console-host.md` → "Morning checklist".
3. **Run the checklist** at the end of this report.
4. If everything passes, **merge draft PR #926** (Step B: removes the admin entries from the business panel and the
   www `/admin/moderation` page). It is labelled "merge after owner confirms admin host works".

## Problem 1: a signed-in business could not reach the public site

**Root cause (proven):** `anything/apps/web/src/app/page.jsx`, the `/` route, redirected **every signed-in visitor** to
`/provider` (`resolveHomeView` returned `"redirect"` whenever a user was present; this dates from WEB1 PR2). A business keeps
its www session cookie, so `pawpi.info` → Cloudflare apex redirect → `www.pawpi.info/` → `/provider`, every time. The business
panel had no link back to the site.

**Ruled out, each with a check:**
- Server middleware or the auth callback redirecting `/`: none exists.
- The host gate: it passes www `/`, `/provider`, `/privacy`, `/support`, `/account/signin` through untouched with the gate
  ON and OFF (new test in `adminHost.test.js`).
- A path collision: `/moderation` and `/business-requests` are not public paths.
- The `useAdminModerationSummary` probe: `retry: false`, and a 404 from it (gate ON) only hides the admin link (new test).
- Cookies: host-only, so the admin host cannot affect www.
- The Cloudflare apex → www redirect: it only lands on `/`, which is where the redirect was.

**Proving test:** `src/app/page.test.jsx`, "logged in (e.g. a business): shows the public homepage and never redirects",
plus `resolveHomeView.test.js`. Both failed on main (3 failures) and pass after the fix.

**Fix (PR #910, merged):** `/` shows the homepage to everyone. When you're signed in, the business sign-in link becomes
"Go to your business panel" / "Ir a tu panel de negocio". The panel's brand links back to the site ("PawPi website" /
"Sitio de PawPi"), and the screen for an account with no business yet gets the same link.

## Problems 2 and 3: preview before sign-in; the business sign-in on the admin host (PR #913)

They ship as one PR on purpose: hiding the console's JavaScript (2) needs a sign-in page that works without it (3).

- **Server-side guard** (`adminConsoleAuth.js`, registered right after the host gate). Console pages, their `.data`
  requests and every built file (`/assets`, `/fonts`, `/images`, `/__manifest`) are served only after the server has
  confirmed an admin session (`app_is_admin()`).
  - No session: pages redirect to `/signin?callbackUrl=<page>`; everything else gets 404/401.
  - Signed-in non-admin: a plain "No access" page, and the admin host's session cookie is removed.
  - Database error: 503 (fails closed).
- **`/signin`** is server-rendered with **no script**: email + password only, and "Sign in" / "Iniciar sesión" as the only
  wording. EN/ES. `noindex` header + meta, `no-store`, strict admin CSP, CSRF token and a same-origin check.
  - Every failure gets the same message (a wrong password and an unknown email produce byte-identical pages).
  - When the account has no password, a dummy argon2 check still runs, so the timing doesn't give it away.
  - Lockout: 10 attempts per 15 minutes per sender and per account. The account key is the email address HMAC'd with
    `AUTH_SECRET`; the address itself is never stored. Uses the existing Postgres counter from 0113.
  - Only admins get a session: at most 12 h, host-only, Lax, HttpOnly, Secure. A non-admin account gets "No access" and
    no session.
  - `callbackUrl` is reduced to a console path on the allowlist (otherwise `/moderation`), so it can never point to www.
- **On the admin host, these answer 404:** `/account/*` (business sign-in, sign-up, logout page),
  `/api/auth/providers`, `/api/auth/signin/*` and `/api/auth/callback/*` (no Google/Apple/Microsoft, no credentials
  sign-up). Still served: `/api/auth/{csrf,session,signout}`.
- `POST /signout`, plus a "Sign out" button in the console nav.
- **With the gate OFF (today):** `/signin` and the page guard also run on www, so `admin-console.pawpi.info/moderation`
  stops previewing the console as soon as #913 deploys. The JS bundle is only fully private once the gate is ON,
  because the public site shares it.
- **Proof:**
  - `admin-console-signin.integration.test.ts` runs through the real server; 11 of its 19 tests fail on main's server.
  - `adminConsoleAuth.test.js` fetches every console route unauthenticated and as a non-admin, and asserts that none of
    the console strings (Open/Abiertos, Actioned, Dismissed, Business requests, Moderation queue, Remove content, Audit
    log…) appears in any response.

## Steps A to E

| Step | PR | State | Migration |
|---|---|---|---|
| Problem 1 | #910 | merged | none |
| Problems 2 + 3 | #913 | merged | none |
| A: gate verification suite + morning checklist | #920 | merged | none |
| C: audit log (Phase 2) | #922 | merged | **0166** (hand-apply) |
| D: Overview + Users | #923 | merged | **0167** (hand-apply) |
| E1: roles owner / moderator / support | #924 | merged | **0168** (hand-apply) |
| E2: Businesses screen | #925 | merged | **0169** (hand-apply) |
| B: remove www admin entries | #926 | **draft, not merged** (by design) | none |
| Docs: this report, roadmap, test backlog, next-steps notes | this PR | merged on green (docs only) | none |

- **A:** `adminHostMatrix.test.js` runs the real middleware chain for gate ON/OFF × www/admin host × signed out / user /
  business / admin. `admin-host-matrix.integration.test.ts` flips the gate at runtime on the real server: the www public
  API is unchanged for a user and a business; with the gate ON, www's admin API is 404 even for an admin. The morning
  checklist is in `docs/admin-console-host.md`.
- **C:** `admin_audit_log` is append-only: ENABLE + FORCE RLS, one admin SELECT policy, and INSERT / UPDATE / DELETE /
  TRUNCATE revoked from `pawpi_app`.
  - The only writer is `app_admin_audit_record()`, a SECURITY DEFINER function with a pinned search_path. For admin
    actions, the caller must be an admin and is always recorded as the actor.
  - Metadata keys are allow-listed and values must be scalars, so no personal data fits.
  - Rows are written for: report hide / remove / dismiss / ban, claim approve / reject, and admin sign-in success /
    failure / rate-limited / no-access. Sign-in rows never contain the email.
  - Writes are best-effort (a savepoint), so moderation keeps working before 0166 is applied.
  - Screen: `/audit-log`, read-only, filter by action and by who, "Load more".
- **D:** two SECURITY DEFINER readers, each with an inner `app_is_admin()` check. Overview shows counts only. Users
  shows account metadata only. The email is a search input that is never returned; no names, content, pets or health
  data appear anywhere.
- **E1:** design first (`docs/admin-console-roles.md`), then the code.
  - Every admin endpoint checks its own permission server-side.
  - A legacy admin counts as owner, so nobody loses access.
  - The audit log is readable by owners only, enforced by RLS.
  - Report alerts go to owners and moderators.
  - Roles are assigned by SQL; the doc has the snippet.
- **E2:** `/businesses` shows verification status (claim status) and the full request history per listing, for owner +
  support. It never shows a request's evidence or note.
- **Not started, per your instructions:** second factor, system health, AI cost, support inbox. There is a design note
  for each in `docs/admin-console-next.md`.

## Open / red

- **Nothing is red.** Every PR passed all four required jobs (web vitest, web integration on real Postgres, mobile
  jest, gitleaks) on the first run; no fix attempts were needed.
- **#926 (Step B) is a draft on purpose.** Merge it after the morning checklist passes.
- Locally (not in CI), `src/observability/autofix-deliver.test.js` times out under load. It does the same on `main`
  (known baseline) and is unrelated to this work.
- Not verified anywhere but tests: the real browser rendering of the new screens, the real Railway deploy, and the
  migrations on Supabase (all four are proven only on the CI / local embedded Postgres, which applies every migration
  in order).

## Decisions I made on your behalf

1. **Problems 2 and 3 are one PR** (#913). They can't be split cleanly: guarding the JS requires a script-free sign-in.
2. **The admin sign-in is not Auth.js's page.** It's a small server-rendered form that checks the password with the same
   function as the website (`verifyEmailPassword`, now shared) and mints the same Auth.js session JWT (same secret, salt
   and cookie name). That lets the server refuse a session to non-admins before any cookie exists, rate limit, and audit.
3. **Admin-host sessions last at most 12 hours.**
4. **With the gate OFF, `/signin` and the page guard also run on www.** The console still lives there until the flip, and
   this is what makes `admin-console.pawpi.info` (which today serves the same site) stop previewing the console now.
5. **"Last seen / active users" = the latest app registration for notifications** (`device_push_tokens.updated_at`).
   PawPi stores no other activity time; the Overview says so next to the number. A real `last_active_at` would mean a
   write on every request; I did not add that overnight.
6. **"Report count" on Users = all reports against the account** (any status), using the same author resolution as the
   moderation queue.
7. **Merging while the other session merged to main.** The other session (mobile fixes: #911–#918) kept merging during
   the night. I rebased each PR before CI. When main moved again after a green run, I merged only if the new main
   commits touched **none** of the PR's files (checked with `git diff --name-only`), and let GitHub's squash put the
   green diff on top. I did not rerun CI for a change that couldn't interact with mine, and none of their work was
   touched.
8. **Directory system account (2147000001) and demo accounts** are not counted as people and are never listed.
9. **`/api/admin/moderation-summary`** is left in place (admin-only). After Step B nothing calls it; delete it in a later
   cleanup.
10. **Step B also changes the alert-email link** used while the gate is unset, from `/admin/moderation` to
    `/moderation`, because the old page is deleted in that PR.

## Pending migrations (hand-apply; listed in docs/test-backlog.md)

0166, 0167, 0168, 0169: see "TL;DR" for order and verify files. None of them changes an existing table's data. 0168
adds a nullable column to `user_profiles` and replaces `app_is_admin()` with a superset and `app_admin_recipients()` with owners + moderators (no longer the directory system account; see "Post-merge integrity check").

## Morning verification checklist (after the env flip)

- [ ] **(a)** Private window → `https://admin-console.pawpi.info` → only a sign-in page: two fields and "Iniciar sesión".
  No tabs, no queue, no titles, not even for a moment.
- [ ] **(b)** That page has no Create account, Google, Apple or "Get the app". `https://admin-console.pawpi.info/account/signup`
  → 404.
- [ ] **(c)** Your admin email + password → you land on the moderation queue. The nav shows Moderation, Business
  requests, Businesses, Overview, Users, Audit log; "Cerrar sesión" signs you out.
- [ ] **(d)** A non-admin account (e.g. a business account) → "Sin acceso", no console.
- [ ] **(e)** `https://www.pawpi.info/admin/moderation` → redirects to the admin host while `ADMIN_LEGACY_REDIRECT_UNTIL`
  is set; without it, 404. `https://www.pawpi.info/moderation` → 404.
- [ ] **(f)** Signed in as a business on www: `https://pawpi.info` shows the homepage (with "Ir a tu panel de negocio"),
  the panel works, and its top-left "PawPi Negocios" goes back to the homepage.
- [ ] **(g)** File a test report from the app on a test post: the alert email's link opens
  `https://admin-console.pawpi.info/moderation`. After applying 0166, the action you take shows in **Audit log**.
- [ ] After the migrations: Overview shows numbers, Users finds you by your handle, Businesses finds a clinic, Audit log
  shows your sign-in.

## Post-merge integrity check (2026-12-03)

Run after every night-run PR had merged, with two other sessions working in parallel. No feature work, no production
setting touched, no migration applied.

### 1. Main health

Verified on **`f601c1500fe387cffb1a1f76bc5f9a2687f6d6c5`** (main after #927):
- CI run 47030482614 on that commit: web (vitest), web (integration / real Postgres), mobile (jest) all **success**. The
  secret scan runs on pull requests only: it passed on #910, #913, #920, #922–#925 and #927, and a local
  `gitleaks git` over the 16 commits of the last two days found no leaks.
- Locally on that commit: **integration 202 files / 2785 tests pass** (1 skipped, as before); **unit 443 files / 5196
  tests pass**. The unit run exits 1 on this Mac only because of the known slow file `src/observability/autofix-deliver.test.js`
  (~60–90 s here), which trips vitest's worker callback timeout (`Timeout calling "onTaskUpdate"`) with no failing test.
  Without that file: 442/5147, exit 0; that file alone: 49/49. CI does not show it. Nothing on main needed fixing.
- Since then main gained #911 (Android build, mobile files only), #928 and #930 below.

### 2. Migration numbers

On origin/main and every remote branch (41 after `fetch --prune`) and every local worktree: **0166–0169 are unique,
sequential and only the admin console's**. No branch has a migration main lacks, and nothing else claims a number above
0165, so **nothing was renumbered**. The only gap in the whole sequence is 0136 (the pawpi_app password rotation, a
manual step with `verify_0136_pawpi_app_password.sql` and no migration file), on purpose.

There was no guard, so **#928** (merged) adds `anything/apps/web/scripts/migration-numbers.test.js` to the web (vitest)
job. It fails on a duplicate number, an unexplained gap, a badly named file, or a verify file whose migration is gone
(proven by planting a second 0169 and a lone 0171).

### 3. Draft #926

Rebased on main (`f76162fa`), all four CI jobs green, **still a draft** with its label. It is rebased once more after the
merges below. Never merged by me.

### 4. Local gate dry run

The real production build (`npm run build`, then the built server) on 127.0.0.1, against a throwaway embedded Postgres with
**all 168 migrations applied (0166–0169 included)**. Three local test accounts (an admin, a business that owns a published
listing, a plain user), `@example.com` addresses and a random per-run password that never left the scratch folder. Every
request went through `curl` with a `Host:` header and `X-Forwarded-Proto: https`. Gate ON = exactly the production values:
`ADMIN_CONSOLE_HOST=admin-console.pawpi.info`, `ADMIN_CONSOLE_URL=https://admin-console.pawpi.info`,
`ADMIN_LEGACY_REDIRECT_UNTIL=2027-01-02`.

**Gate ON: 43 / 43 PASS.**

| Item | Request | Result |
|---|---|---|
| (a) | admin host `/`, signed out | 302 → `/moderation` (empty body) → 302 → `/signin?callbackUrl=%2Fmoderation` (200) |
| (a) | `/moderation`, `/business-requests`, `/businesses`, `/overview`, `/users`, `/audit-log`, signed out | each 302 → `/signin?callbackUrl=<that page>`, none of the console strings in any body |
| (a) | `/moderation.data` · `/__manifest` · `/assets/entry.client.js`, signed out | 401 · 404 · 404, no console strings |
| (a) | `/signin?lang=es` | 200: exactly 2 fields (email, password), "Iniciar sesión", no `<script>`; `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet`, `Cache-Control: no-store`, CSP `default-src 'none'` + `form-action 'self'` |
| (b) | same page | no Create account / Google / Apple / store links (the only "apple" is the CSS font `-apple-system`) |
| (b) | `/account/signup`, `/account/signin`, `/api/auth/signin/google`, `/api/auth/signin/apple`, `/api/auth/callback/credentials` | all 404 |
| (c) | admin `POST /signin` (CSRF + same origin) | 303 → `/moderation`; cookie `Secure; HttpOnly; SameSite=Lax; Max-Age=43200` (12 h) |
| (c) | admin GET the six console pages | all 200; `/api/admin/me` = owner with all 7 permissions (the nav shows all six sections); `/api/admin/reports` 200 |
| (c) | `POST /signout` | 303 → `/signin?lang=es`, session cookie cleared; `/moderation` then → sign-in again |
| (d) | business `POST /signin` | 403 "Sin acceso", no session cookie, no console strings |
| (d) | a business's www session cookie on the admin host `/moderation` | 403 "Sin acceso", no console strings |
| (d) | wrong password vs unknown email | both 401, identical page apart from the CSRF token |
| (e) | www `/admin/moderation` | 302 → `https://admin-console.pawpi.info/moderation` |
| (e) | www `/moderation` · www `/api/admin/reports` | 404 · 404 |
| (e) | www `/signin` | the public site's ordinary not-found page (200, like any unknown www path), not the admin sign-in |
| (f, server side) | www `/`, `/provider`, signed out and as the business; business `/api/user-profile` | 200, no redirect; business admin probe 404 |
| (g) | user files a report (`POST /api/reports` on www) | 201; alert built for every recipient and **not sent** (no email key: the log shows `EMAIL_API_KEY not set — skipping`) |
| (g) | the alert link, from the same helper with the same env | `https://admin-console.pawpi.info/moderation` |
| (g) | admin dismisses it on the admin host | 200; **Audit log** (`/api/admin/audit-log`) shows `report_dismiss` by the admin, plus the earlier `signin_success`, `signin_no_access` and `signin_failure` rows (no emails stored) |
| lockout | the 11th sign-in within 15 min from one test IP | **429** (the rate limit works; the gate-OFF run then used a second test IP) |

**Gate OFF (no `ADMIN_*` variable): 16 / 16 PASS**, matching `docs/admin-console-host.md`:
- www `/`, `/provider`, `/account/signin` 200; as the business, `/` shows the site with no redirect, `/provider` and its API
  200.
- Legacy www `/admin/moderation` and `/moderation`: signed out → `/signin?callbackUrl=%2Fmoderation`; the admin signs in on
  www (303 → `/moderation`) and gets both pages and the admin API (200).
- The business: `/signin` → 403 "Sin acceso"; `/admin/moderation` → 403 "Sin acceso" **without** being signed out; the
  admin probe answers `{"is_admin":false}` (the panel hides the admin link); signed out, the admin API is 401.
- The alert link with the gate off falls back to `<app origin>/admin/moderation`, as documented.

Not covered locally: (f) in a real browser (clicking "Ir a tu panel de negocio" and the panel's "PawPi Negocios"; the
unit tests cover both links), Cloudflare/Railway in front of the app, and a real email.

**Two findings, fixed in #930** (neither is in production; 0166–0169 are applied nowhere):
1. **`verify_0166.sql` failed in Postgres** (`operator is not unique: text || "char"` on the policy-list row). Pasted into
   the SQL editor it would have errored instead of printing PASS. No test ran the night run's verify files; #930 fixes
   the cast and adds `admin-verify-scripts.integration.test.ts`, which runs verify_0166 (9 rows), 0167 (8), 0168 (9) and
   0169 (6) on every PR.
2. **Report alerts also went to the directory's system account** (2147000001, `role = 'admin'` since 0124 so it can own
   unclaimed listings; no inbox, cannot sign in). Every report added a bell row for it and an email attempt to its
   `@pawpi.system` address. This was already true in production (0114 + 0124). 0168, still unapplied, now excludes it, and
   `verify_0168.sql` has a 9th row for it.

### 5. What the owner does (unchanged order)

1. Apply 0166 → 0167 → 0168 → 0169 in the Supabase SQL editor, each followed by its verify file (9, 8, **9**, 6 rows, all PASS).
2. Railway, service PawPi, one at a time: `ADMIN_CONSOLE_URL=https://admin-console.pawpi.info`, then
   `ADMIN_LEGACY_REDIRECT_UNTIL=2027-01-02`, then **`ADMIN_CONSOLE_HOST=admin-console.pawpi.info` last**. Rollback: delete
   `ADMIN_CONSOLE_HOST`.
3. Checklist (a)–(g) above in a private window, then merge draft #926.
