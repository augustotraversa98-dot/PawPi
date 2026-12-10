# Admin console: second factor (authenticator-app code)

Built 2026-12-10, after reviewing a phishing advisory: stolen staff passwords are how attackers get into back-office
systems. The admin console can ban accounts, approve who owns a business and read account metadata, so a password
alone is no longer enough.

Code: `anything/apps/web/src/app/api/utils/adminTotp.js` (TOTP, encryption, recovery codes, storage),
`adminConsoleAuth.js` (the sign-in steps and the guard). Migration `supabase/migrations/0189_admin_totp.sql`
(+ `supabase/verify_0189.sql`). Tests: `adminTotp.test.js`, `adminConsoleAuth2fa.test.js`.

## How it behaves

- **Off** (the sign-in is password only, exactly as before) until **both**: migration 0189 is applied **and**
  `ADMIN_TOTP_KEY` is set on Railway to a 32-byte key. Setting the key before the migration does nothing (a log line
  says so); there is no lockout window.
- **On**, for every console role (owner, moderator, support):
  - `/signin` asks for the password first. A right password does **not** sign in yet: it opens the second step, held
    for 10 minutes in a short-lived encrypted cookie.
  - **Not enrolled yet:** a set-up page shows a QR code (drawn on the server, no script) and the same key as text. Scan
    it with any authenticator app (1Password, Authy, Google Authenticator, Microsoft Authenticator, the iPhone's
    built-in Passwords app...), type the 6-digit code it shows. That switches it on and shows **10 recovery codes, once**.
  - **Enrolled:** type the current 6-digit code, or one of the recovery codes (each works once).
  - A code is accepted for 30 seconds either side of now and never twice. Wrong codes are rate limited (10 per 15
    minutes per sender and per account) and logged in the audit log as `signin_failure`.
  - Admin sessions from before the switch, and sessions from the website's ordinary sign-in, no longer open the console
    or the admin API (`/api/admin/*` answers 401 to them). Sign in again on the admin host.
- The secret is stored encrypted (AES-256-GCM with `ADMIN_TOTP_KEY`); recovery codes only as keyed hashes. The table
  is owner-only under RLS: no admin, and no app query, can read another admin's row.

## Switching it on (owner, once)

1. Approve the **DB migration** run for 0189 in GitHub (Actions, "Review deployments"), or apply
   `0189_admin_totp.sql` in the Supabase SQL editor and run `supabase/verify_0189.sql`: every row must read PASS.
2. On your Mac: `openssl rand -hex 32`. Save the value in your password manager.
3. Railway, service **PawPi**, Variables: add `ADMIN_TOTP_KEY` with that value. Press **Deploy**.
4. Open the admin console, sign in with your password, scan the QR with your authenticator app, type the code.
5. Save the 10 recovery codes in your password manager (not in a note, a screenshot or an email).

## Lost phone

- Sign in with a recovery code instead of the 6-digit code, then reset as below to enrol the new phone.
- **Reset one admin** (also when the recovery codes are lost): Supabase SQL editor, as `postgres`:

  ```sql
  delete from admin_totp
  where user_id = (select id from user_profiles where username = '<their handle>');
  ```

  Their next sign-in shows the set-up page again. Only do this after confirming it is really them (a call, not an
  email or chat message: that is exactly what a phisher would send).
- Never remove `ADMIN_TOTP_KEY` to get back in: that switches the second factor off for everyone.

## Rotating the key

Only if it leaked: see `docs/ops/secret-rotation-runbook.md` section 4.5 (every admin enrols again).
