# Admin console: what comes next (design notes, not built)

Written during the 2026-12-02 night run. These four were deliberately **not** started; each note says what it is, the
smallest useful version, the risks, and what has to be decided first. Built so far: own host + sign-in, server-side
admin check, Moderation, Business requests, Businesses, Overview, Users, Audit log, roles (owner / moderator / support).
See `docs/admin-console-host.md` and `docs/admin-console-roles.md`.

## 1. Second factor for the admin sign-in

**Status: built (TOTP), 2026-12-10.** See `docs/admin-console-2fa.md`. Passkeys were not added: TOTP needs no script on
`/signin` and no CSP change. The notes below are the original design.

**Why:** the console can ban accounts, approve ownership of businesses and see account metadata. A leaked admin password
is today enough to do all of that.

**Smallest useful version:** TOTP (authenticator app) for every account with a console role, on the admin host only.
- `admin_totp` table (user_profiles.id, encrypted secret, created_at, last_used_step), RLS own-row + admin read; secret
  encrypted with a key from a new env var (`ADMIN_TOTP_KEY`), never logged.
- `/signin` asks for the 6-digit code after a correct password, before any session cookie is set (the current flow
  already stops before minting the cookie, so the step slots in there). Same rate limit bucket and audit actions
  (`signin_2fa_failure`).
- Enrolment: a one-time `/setup-2fa` page reachable only with a fresh password check; shows the QR once; requires one
  valid code to finish. Ten single-use recovery codes, hashed (argon2), shown once.
- Owner-only "reset 2FA for X" (audited), so a lost phone is not a lockout.

**Risks:** locking out the only owner (keep recovery codes and a SQL runbook); clock drift (accept ±1 step); replay
(store the last used step).

**Decide first:** TOTP only, or also passkeys (WebAuthn)? Passkeys are stronger and need no code typing, but need a
small client script on `/signin` (today it has none) and a CSP change.

## 2. System health

**Why:** today "is something broken?" means opening Railway, Supabase and Grafana separately.

**Smallest useful version:** a read-only `/health` screen (owner only) with numbers the server already has, no new
infrastructure:
- API: requests and 5xx rate over the last hour, p95 latency (from the existing OpenTelemetry metrics, or a small
  in-process rolling counter if the exporter cannot be queried).
- Database: whether migrations up to the latest number are applied (compare `to_regprocedure` / `to_regclass` probes
  for the newest objects, the same trick the console uses for "not set up yet"), connection-pool use.
- Jobs: last run time of each Railway cron (each job writes one row `job_runs(name, started_at, ok)`).
- Push: share of Expo tickets that failed in the last day (`push_tickets`, 0131, once applied).
- Links out to the real dashboards (Railway, Supabase, Grafana): the console should not reimplement them.

**Risks:** a health page that itself queries heavily on every load (cache 60 s); showing infrastructure details to
roles that do not need them (owner only).

**Decide first:** which three numbers would have told you about the last real incident earliest. Build only those.

## 3. AI cost

**Why:** Smart Entry parsing and vet-document reading call paid models; a bug or an abusive account could run up a bill
before anyone notices.

**Smallest useful version:**
- One row per model call in `ai_usage(created_at, feature, model, input_tokens, output_tokens, est_cost_usd,
  user_profiles.id)` written where the call is made (no prompt or response text, ever).
- `/ai-cost` (owner only): spend today / 7 d / 30 d per feature, top 10 accounts by spend (by handle), and the current
  rate-limit buckets for the paid features (`smart_entry_parse*`, `smart_entry_transcribe*`).
- A daily budget env var per feature; above it, the feature answers "temporarily unavailable" and the owner gets one
  alert email (reusing the moderation alert sender).

**Risks:** prices change (keep the price table in one file with a date); the row itself is personal data linkage
(account + time + feature): keep 90 days, then aggregate.

**Decide first:** the monthly ceiling you are willing to spend per feature, and whether a hit ceiling should block or only
alert.

## 4. Support inbox

**Why:** support requests arrive by email today (support@ address), with no link to the account or history.

**Smallest useful version:** keep email as the channel, add a thin layer in the console:
- Incoming mail to the support address forwarded (Resend inbound or the Google Workspace route) to a webhook that
  stores `support_threads` / `support_messages` (RLS: support + owner read; FORCE RLS; append-only messages).
- `/support` screen (support + owner): open threads, the account it matches by email (shown as handle + link to
  /users, never the raw email in lists), reply from the console (sent through the existing mail sender, from the
  support address), close / reopen, all audited.
- No attachments in the first version (they would need the private bucket + virus scanning).

**Risks:** this is the first console feature that stores message bodies from the public: retention (e.g. 12 months),
the privacy policy and the data map must be updated before it ships; spam (only threads from known accounts, or a
simple filter); the webhook must verify the provider's signature.

**Decide first:** whether support stays in Gmail (cheaper, already works) until volume justifies this, and the retention
period for support messages.
