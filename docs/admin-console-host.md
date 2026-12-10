# Admin console host

The admin console (moderation queue, business requests) is served from its own host, **not** from the public
website. This page is the runbook: what the server does, what a person has to set up by hand, how to check it, and how
to switch it off again.

Code: `anything/apps/web/src/app/api/utils/adminHost.js` (the gate), `securityHeaders.js` (the admin CSP),
`__create/index.ts` (where both are registered). Tests: `adminHost.test.js`, `adminHostWiring.test.js`,
`test/integration/admin-host-gate.integration.test.ts`.

## What the server does

Everything is driven by one environment variable on the **PawPi** Railway service:

| Variable | Meaning |
|---|---|
| `ADMIN_CONSOLE_HOST` | The bare host, e.g. `admin-console.pawpi.info`. **Unset = the gate is off** and the server behaves exactly as before. |
| `ADMIN_CONSOLE_URL` | Optional. The origin used in links (alert emails). Defaults to `https://<ADMIN_CONSOLE_HOST>`. |
| `ADMIN_LEGACY_REDIRECT_UNTIL` | Optional `YYYY-MM-DD` (UTC). Until that day, `GET https://www.pawpi.info/admin/moderation` (the link in alert emails sent before the move) answers a 302 to `<ADMIN_CONSOLE_URL>/moderation` instead of 404. Unset = 404. |
| `ADMIN_EMAIL_DOMAINS` | Optional, comma separated, e.g. `pawpi.info` (owner decision 2026-12-10). Only admin accounts whose sign-in email is on one of these domains (exact match, no subdomains) can use the console: others get "No access" at `/signin`, are refused on the console pages, and get 403 from `/api/admin/*`. **Unset = no rule.** Set it only after an admin account on that domain exists and has signed in once, or nobody can get in. Code: `adminEmailDomain.js`. |

With `ADMIN_CONSOLE_HOST` set:

- **Public host (www.pawpi.info and any other host)**: `/admin`, `/admin/*`, `/api/admin/*`, `/moderation` and
  `/business-requests` answer **404** (JSON `{"error":"not_found"}` for `/api/*`, plain `Not Found` otherwise). Not 403,
  not a redirect.
- **Admin host**: serves only the console pages (`/moderation`, `/business-requests`), `/api/admin/*`, its own sign-in
  (`/signin`, `/signout`), the Auth.js session endpoints (`/api/auth/{csrf,session,signout}`) and the static files the pages
  load (`/assets`, `/fonts`, `/images`, favicon, `/__manifest`). Everything else is 404, including the website's
  `/account/*` pages, sign-up, the providers list and every Google / Apple / Microsoft sign-in or callback. `/` redirects to
  `/moderation`.
- **Server-side admin check** (`adminConsoleAuth.js`): the console pages, their `.data` requests and every built file
  (`/assets`, `/fonts`, `/images`, `/__manifest`) are served only after the server has confirmed an admin session
  (`app_is_admin()`). No session: pages redirect to `/signin?callbackUrl=<page>`, the rest is 404/401. A signed-in non-admin
  gets a plain "No access" page and the admin host's session cookie is removed. So a signed-out visitor receives nothing of
  the console, not even its JavaScript.
- **The admin sign-in** (`/signin`): server-rendered, no script, email + password only, EN/ES (`?lang=en|es`, else the
  browser's preference, Spanish by default). Generic errors ("The email or password is incorrect." for any failure),
  10 attempts per 15 minutes per sender and per account (account = the address hashed with `AUTH_SECRET`; Postgres counter,
  0113), CSRF token + same-origin check. Only an account that passes `app_is_admin()` gets a session (at most 12 hours,
  `SameSite=Lax`, host-only); any other valid account sees "No access". `callbackUrl` is reduced to a console path on the
  allowlist (`/moderation` otherwise), so it can never send anyone to another host.
- **With the gate OFF** (`ADMIN_CONSOLE_HOST` unset) the console still lives on every host, and `/signin` + the page check
  run on every host too (built files are not checked there: the public site shares them, so the console's JavaScript is
  only fully private once the gate is on). A business that opens `/moderation` on www sees "No access" and is not signed
  out.
- Every admin-host response carries `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet` and `Cache-Control: no-store`;
  `/robots.txt` is `Disallow: /`.
- The admin host has a stricter CSP than the public site: `default-src 'none'`, scripts only from itself (with the
  per-request nonce), `connect-src 'self'`, `form-action 'self'`, `base-uri 'none'`, images from itself/`data:`/`https:`
  (report thumbnails live on the storage host). No Google Maps, no `https:` connect, no Google sign-in form target.
- **Screens**: `/moderation` (the report queue: tabs, remove / dismiss / ban), `/business-requests` (the
  "this is my business" claims: approve / reject with an optional note, stored as `evidence.decision_note`) and
  `/businesses` (find a listing by name, slug or number: verification status = claim status, and the full history of
  requests on it, by handle; never a request's evidence or note; migration 0169), `/overview` (counts only: new accounts, accounts seen in the app, posts, open reports + the oldest one's age, pending
  business requests; migration 0167), `/users` (search by handle, exact email or account number; account metadata only:
  created, last seen in the app, role, admin, banned, reports against; the email is never shown; 0167) and
  `/audit-log` (read-only: every admin action and every admin-host sign-in attempt, newest first, filter by action and by
  who; table `admin_audit_log`, migration 0166, append-only, owners read; no emails or content are ever stored in it).
  Which sections a person sees depends on their console role (owner / moderator / support, migration 0168,
  `docs/admin-console-roles.md`); every endpoint checks its own permission.
  A non-admin gets a "no access" state and no data (the API answers 403).
- **Alert emails** (new content report) link to `<ADMIN_CONSOLE_URL>/moderation`. While `ADMIN_CONSOLE_HOST` is unset they
  still link to the old `<app origin>/admin/moderation`.
- The host is the **Host header only**. `X-Forwarded-Host` is client-controlled and never decides it.
- This is a separation of surfaces, not the access check. Every admin route still needs a session whose owner passes
  `app_is_admin()` (non-admin: 403; no session: 401).

### Session cookie

Auth.js sets no `Domain` on any of its cookies, so a cookie is **host-only**: signing in on the admin host puts nothing on
www, and a www session is not sent to the admin host (so an admin signs in once per host). A test pins that no cookie
option gets a `Domain`. On the admin host the cookies are also always `SameSite=Lax` (the public host keeps
`SameSite=None` for the mobile WebView).

`AUTH_URL` must stay **unset** (the auth origin follows the request host). `APP_BASE_URL` stays the www origin: password
reset links keep pointing at www; an admin resets the password there and signs in on the admin host.

### The 30-day redirect for old emails

Alert emails sent before the move point at `https://www.pawpi.info/admin/moderation`, which the gate answers with 404.
To keep those links working for a while set `ADMIN_LEGACY_REDIRECT_UNTIL` to a date 30 days out (e.g. `2027-01-09`).
It is safe to allow because it forwards one exact path, GET/HEAD only, to a target built only from
`ADMIN_CONSOLE_URL` / `ADMIN_CONSOLE_HOST` (nothing from the request reaches the `Location`, so no open redirect), carries
no data (the admin host signs in and checks `app_is_admin()` itself), reveals only the admin host's name (already in every
email), never touches `/api/admin/*`, and stops by itself on that date. Remove the variable afterwards.

## Setup by hand (once)

Order matters: **set `ADMIN_CONSOLE_HOST` last**. Until then nothing changes on www. (Apple Guideline 1.2: reports must
stay actionable the whole time.)

1. **Railway**: project `surprising-clarity` -> service **PawPi** -> Settings -> Networking -> **Custom Domain** -> add
   `admin-console.pawpi.info`, port **8080** (same as `www.pawpi.info`). Railway shows a **CNAME target**
   (`<something>.up.railway.app`) and may also show a **TXT** record (`_railway-verify...`).
2. **Cloudflare DNS** (zone `pawpi.info`): add a `CNAME`, name `admin-console`, target = the value Railway showed,
   **Proxied** (orange cloud, like `www`). If Railway showed a TXT record, add it exactly as shown (DNS only).
   SSL/TLS mode stays **Full** (as it is for www). No DNSSEC change.
3. Wait until Railway shows the domain as verified (certificate issued).
4. **Railway variables** on the PawPi service: `ADMIN_CONSOLE_HOST=admin-console.pawpi.info`
   (and optionally `ADMIN_CONSOLE_URL=https://admin-console.pawpi.info`, and `ADMIN_LEGACY_REDIRECT_UNTIL=<date 30 days out>`).
   Redeploy.
5. Do **not** set `AUTH_URL`, do **not** add the admin host to `CORS_ORIGINS` (it only calls its own origin).
6. Sign-in methods on the admin host: **email + password works with no further setup.** Google and Apple sign-in
   are not available there (by design: the admin host has only `/signin`). If the admin account has no password, set one
   first (`/account/forgot-password` on www).

## Morning checklist (turning the gate on)

Everything below is already deployed code; the only production change is the Railway variables. Railway and Cloudflare
domain setup (steps 1-3 above) is already live.

**Before** (2 minutes):

1. Confirm the latest `main` is deployed on the PawPi service (Railway → Deployments → the newest commit is Active).
2. Confirm the admin account has a password: sign in at `https://www.pawpi.info/account/signin` with email + password. If
   it only uses Google/Apple, set a password first (`/account/forgot-password`).

**Set, in this order** (Railway → project `surprising-clarity` → service **PawPi** → Variables):

| # | Variable | Value | Why |
|---|---|---|---|
| 1 | `ADMIN_CONSOLE_URL` | `https://admin-console.pawpi.info` | Links in alert emails. Harmless while the gate is off. |
| 2 | `ADMIN_LEGACY_REDIRECT_UNTIL` | a date 30 days out, e.g. `2027-01-02` | Old email links keep working. Harmless while the gate is off. |
| 3 | `ADMIN_CONSOLE_HOST` | `admin-console.pawpi.info` | **The switch.** Set it last. |

Railway applies the variables with one redeploy (if it asks, choose "Deploy"). Do **not** set `AUTH_URL`, do not touch
`CORS_ORIGINS`, `SMART_ENTRY_ENABLED` or any other variable.

**Check** (5 minutes, private window): run the curl block under "Check it" below, then the manual checklist in
`docs/night-run/2026-12-02/REPORT-admin-console.md`.

**Roll back** (any time, ~2 minutes): delete `ADMIN_CONSOLE_HOST` (leave the other two, they do nothing without it) and let
Railway redeploy. The console is then back on `www.pawpi.info/moderation` (and `/admin/moderation`), behind the same admin
sign-in at `/signin`. Nothing in the database depends on the switch, so there is nothing to undo there.

**After 30 days:** delete `ADMIN_LEGACY_REDIRECT_UNTIL` (the redirect has stopped by itself on that date anyway).

## Check it

```bash
# public host: 404 for everything admin
curl -s -o /dev/null -w "%{http_code}\n" https://www.pawpi.info/api/admin/reports            # 404
curl -s -o /dev/null -w "%{http_code}\n" https://www.pawpi.info/admin/moderation             # 404 (302 while the redirect window is open)
curl -s -o /dev/null -w "%{http_code}\n" https://www.pawpi.info/moderation                   # 404
# admin host: the API answers (401 without a session), the public site does not exist
curl -s -o /dev/null -w "%{http_code}\n" https://admin-console.pawpi.info/api/admin/reports  # 401
curl -s -o /dev/null -w "%{http_code}\n" https://admin-console.pawpi.info/privacy            # 404
curl -sI https://admin-console.pawpi.info/moderation | grep -i -E "x-robots-tag|content-security-policy"
# admin host, signed out: nothing of the console, only the sign-in
curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" https://admin-console.pawpi.info/moderation  # 302 .../signin?callbackUrl=%2Fmoderation
curl -s https://admin-console.pawpi.info/signin | grep -c -i -E "google|apple|create account|crear cuenta"  # 0
curl -s -o /dev/null -w "%{http_code}\n" https://admin-console.pawpi.info/account/signup     # 404
curl -s -o /dev/null -w "%{http_code}\n" https://admin-console.pawpi.info/api/auth/providers # 404
# public host: still the public site
curl -s -o /dev/null -w "%{http_code}\n" https://www.pawpi.info/                             # 200
```

Automated proof of the same table: `src/app/api/utils/adminHostMatrix.test.js` (gate ON/OFF × host × signed out / user /
business / admin) and `test/integration/admin-host-matrix.integration.test.ts` (real server, gate flipped at runtime).

## Switch it off

Unset `ADMIN_CONSOLE_HOST` on Railway and redeploy: the server goes back to serving the admin routes on every host.
