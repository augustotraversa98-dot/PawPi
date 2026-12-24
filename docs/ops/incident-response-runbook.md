# Incident response: before, during, after

Written 2026-12-24 to tie together the detection and containment pieces that already exist in the codebase, so
there's one place to look when something looks wrong — not a new system, just a map of what's already built plus
what's genuinely still missing.

## Before: what already watches for trouble, unattended

- **Burst of errors from one sender** (`probeGuard.js`): past a threshold of 4xx/5xx in a short window, that
  sender gets throttled (429s) automatically, and an email goes to the configured admin address(es) naming the
  sender, the count, and — when Cloudflare is fronting the request — the country it claimed to be in. No action
  needed to turn this on; it already runs on every request.
- **Repeated scanner probes** (`.env`, `wp-login.php`, etc. — `probePaths.js`): answered with a plain 404 and
  dropped. Deliberately logs nothing (verified by its own test) — these happen constantly from internet-wide
  scanning and would otherwise be pure noise, not a signal.
- **Admin sign-in attempts** (`adminAudit.js`): every admin-console sign-in (success, failure, or "no such
  account") is written to `app_admin_audit_record`, and a burst of admin login failures triggers its own alert
  email, same as the general probe guard.
- **Per-account sign-in throttling** (`authThrottle.js`): caps password-guessing at any one account regardless of
  how many different addresses the guesses come from.

## During: how to actually kick someone out

What "kick them out" means depends on what happened — pick the narrowest one that actually fits, since each is more
disruptive than the last:

1. **One bad account** (a scraper, a scammer, abusive content): ban it from the admin console (Reports → act on
   the report, or the admin Users page). As of 2026-12-24 this does all three things at once — hides their content,
   kills whatever session they're already signed in with, **and** blocks them from signing back in with the same
   password. Before today's fix it only did the first of those three.
2. **One leaked/stolen session, account itself is fine** (e.g. a user says "I think someone else is in my
   account"): `invalidateUserTokens()` (same mechanism the ban now uses) kills just that account's sessions
   without banning the account. There's no admin-console button for this yet that isn't tied to a ban — worth
   adding if "someone stole my login" turns out to be a real support request you get.
3. **Suspected server-side compromise** (a leaked secret, an infra credential, "something's reading data it
   shouldn't"): this is the one case where per-account tools don't help, because the attacker isn't limited to one
   account. The only thing that invalidates *every* session at once is rotating `AUTH_SECRET` — see
   `secret-rotation-runbook.md` §4.1. There's currently no lighter-weight "log everyone out right now" switch
   short of that; building one (a global revocation epoch checked on every request) is real new code on the
   authentication hot path, not a same-night fix — flag it to Tats if this situation ever actually comes up.

## After: what to check once you've shut the door

Before (or instead of, if nothing looks wrong) rotating anything: `secret-rotation-runbook.md` §14 is a 5-point
persistence check — new/unrecognized admin accounts, an admin's 2FA being reset, payment webhook URLs, API keys,
and outbound-fetch allowlists — written so a compromise can't just wait quietly through a credential rotation and
come back in through a side door. Run it, then follow the rotation runbook's own order (least disruptive first).

Afterwards: re-read the admin audit log for the incident window (`app_admin_audit_record` rows), and re-run the
Supabase Security & Performance advisors (`docs/LAUNCH-CHECKLIST.md`) in case the incident exposed something the
advisors would flag.

## Traps — researched, not yet built

Tats asked specifically about "feeding an intruder false information so we know it's them" (a honeypot). The
closest fit found so far: a hidden form field on a public, no-login page real visitors never touch — the lost-pet
emergency contact form (`/api/public/emergency/tag/[token]/contact`) is the best candidate, since it already has no
login and real strangers filling it out never see or need an extra field. A bot filling in every field (including
a hidden one meant to be invisible to a person) would be a near-certain signal, worth an alert rather than a
block. **Not implemented**: it touches a real page strangers use to help reunite a lost pet with its family, and a
mistake there (the hidden field somehow becoming visible, or a legitimate accessibility tool filling it in) would
break something that matters more than the signal is worth — this needs to be built and looked at on a real
screen, not shipped sight-unseen overnight. Two other ideas from the same research (a decoy admin path, an
alert on first hit of the existing scanner-probe paths) turned out to be redundant with what already exists above,
or to conflict with the deliberate no-logging on those paths — not pursued.
