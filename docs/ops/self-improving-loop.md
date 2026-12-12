# PawPi as a self-improving system (enhancements first): plan

_Written 2026-12-07. Owner: Tats. This is the source of truth for every agent loop that changes PawPi without a person in the
middle (the Grafana autofix workflow, the 6-hourly health sweep, the nightly enhancement run). Agents: read this before acting._

## 1. The goal: the machine maintains PawPi, people only decide new features

**Owner's rules (Tats, 2026-12-07):**

- **PawPi has no engineer.** The stack must be run by a marketing person. Nobody reads stack traces, reviews diffs or applies SQL.
- **Bugs, crashes, bottlenecks (current and potential), security gaps and regressions are always prevented, fixed and deployed
  automatically.** No agent asks Tats to approve, review or "look at" a fix. Fixes are not "prompted": they just happen, and Tats
  sees a plain-language summary.
- **Only new features are decided by a person.** Agents may propose a feature idea in the weekly report, but they never build one
  on their own.
- **Prevention beats repair.** The nightly enhancement lanes (section 3.1) look for problems before users hit them: slow queries
  before they time out, fragile flows before they break, dependency risks before they are exploited.

What still needs Tats, and only as one tap with a plain-language explanation: a database migration (it changes live data and
cannot be undone by a revert), anything that costs money or needs a new account or secret, and App Store / Play submissions.
Everything else that the machine cannot do safely by itself is a **gap in the machine**, and the fix is to improve the loop or
its tests, not to hand the problem to Tats.

## 2. What already runs today

| Loop | Trigger | What it does | Merges by itself? |
|---|---|---|---|
| **Incident autofix** (`.github/workflows/claude-autofix.yml`) | A P1 Grafana alert, via `/api/internal/grafana-alert` | Claude investigates in a sandbox with a read-only token, proposes the smallest fix; a deterministic gate (`scripts/autofix/gate.mjs`) decides; merge, verify production, auto-revert on failure | Yes, inside the gate (OPERATIONS.md section 17) |
| **Health sweep** (Claude scheduled task, every 6 h at :41) | Clock | Checks CI on main, autofix runs, `needs-human` issues, Railway deploys and HTTP metrics, Supabase advisors; fixes and merges its own PRs when green | Yes, its own PRs + autofix PRs |
| **Android screens** (`.github/workflows/android-screens.yml`) | Nightly at 04:40 Buenos Aires time, by hand, or a PR labelled `android-screens` | Builds a release APK from main, runs it on an Android emulator (Pixel 6, API 34) and saves EN + ES screenshots of each tab, the bell and the sign-in screens as the run's `android-screens` artifact. Tats has no Android phone, so this is how Android UI changes get seen. Signed-in screens need the `PAWPI_QA_EMAIL` / `PAWPI_QA_PASSWORD` secrets (a QA test account) | No (not a required check). The health sweep checks its newest run: a failed flow (a crash, a screen that never loads) is a bug to fix |
| Grafana alerts, dashboards, synthetics | Always on | 4 live P1 rules, 11 dashboards, 5 synthetic checks, all as code (`observability/`) | n/a |

The main gaps:

1. **The agents are blind to the telemetry.** Only a write-only `GRAFANA_ANNOTATION_TOKEN` exists, so no agent can read Prometheus
   metrics or Loki logs (for example `auth_diag` from `{job="pawpi-client"}`). They only see what Railway shows.
2. **Nobody looks for improvements.** Both loops react to breakage. Nothing goes looking for slow screens, security debt,
   dependency risk, missing translations or design drift.
3. **`main` has no branch protection.** The sweep only merges green PRs because its prompt says so; GitHub itself does not enforce it.
4. **Migrations have no reliable approval path.** Supabase MCP approval prompts get auto-cancelled on the phone, and migrations are
   still pasted into the SQL editor by hand.
5. **No native crash reporting.** `@sentry/react-native` is a local stub, so iOS/Android crashes outside JS are invisible.
6. **Supply-chain signals are off.** Dependabot alerts are disabled and there is no code scanning.

## 3. Target design: sense, decide, act, verify, learn

```
SENSE                         DECIDE                       ACT                          VERIFY                LEARN
Grafana metrics + Loki  ─┐    deterministic rules     ─┐   small PR on a branch    ─┐   CI (3 required     ─┐  weekly report
Railway deploys/HTTP    ─┤    (thresholds, gate.mjs)   │   (≤5 files, ≤80 lines     │   checks)              │  to Tats; new
Supabase advisors       ─┼─▶  + Claude triage         ─┼─▶  for auto-merge)       ─┼─▶ deploy SUCCESS     ─┼─▶ alert/test for
GitHub CI, CodeQL,      ─┤    (what is worth fixing,   │   or a needs-human issue   │   health-deep + the    │  every incident
Dependabot, gitleaks    ─┤    smallest safe change)    │   with a ready fix         │   digest after 1 h     │  that got through
Synthetic checks        ─┘                            ─┘                           ─┘   revert on failure  ─┘
```

### 3.1 The four loops

| # | Loop | Cadence | Scope | Status |
|---|---|---|---|---|
| L1 | Incident autofix | On P1 alert | One alert, one minimal fix (users are hurt) | **Live** |
| L2 | Health sweep | Every 6 h | Finds and fixes bugs, crashes, errors, slow endpoints and bottlenecks (current and emerging) and merges the fixes itself; never asks Tats | **Live** |
| L3 | **Nightly enhancement run** | Weeknights, one lane per day | Enhancements only, at most 1 PR per night | **Live** from 2026-12-08, all lanes (Tats chose this), Mon to Fri at 02:34 Buenos Aires time |
| L4 | Weekly report | Mondays | What merged, what was reverted, open `needs-human`, trend of the digest numbers | Proposed, folded into L3's Monday run |

**L3 enhancement lanes (rotating so each night is small and reviewable; never "fix the backlog"):**

| Day | Lane | Inputs | Typical output |
|---|---|---|---|
| Mon | **Weekly report** + resilience | Digest (168 h), merged/reverted PRs, minor findings noted during the week | Report for Tats; one change that makes a fragile flow sturdier (a guard, a test, a clearer error state) |
| Tue | **Speed** | Digest: slowest routes p95, DB p95, slow screens; Supabase performance advisors | Make one slow screen or endpoint faster (caching, fewer round trips, an index proposal as a migration PR) |
| Wed | **Security hardening** | Supabase security advisors, `bun audit`, CodeQL + Dependabot alerts (once on) | One hardening step (stricter input validation, a patch-level dependency bump, tighter grants as a migration PR) |
| Thu | **Design and UX** | `pawpi-brand-kit/BRAND-GUIDELINES.md`, EN/ES locale parity, screens users visit most, the newest Android screens run (every UI change must also look right on Android) | One visible polish: brand consistency, ES copy, empty and loading states, accessibility labels |
| Fri | **Bottlenecks and cost** | Event-loop lag, Grafana usage vs free tier, Railway metrics, bundle size | Remove one bottleneck or shrink one cost (bundle size, query count, metric cardinality) |
| Sat/Sun | Off | | Keeps weekend changes at zero unless an alert fires (L1 still runs) |

### 3.2 Autonomy tiers (what may merge without a person)

| Tier | Examples | Who merges |
|---|---|---|
| **A: auto (the default)** | Every fix and enhancement: bugs, crashes, performance, bottlenecks, security hardening, dependency patch/minor bumps, translations, design polish, test and alert improvements. Changes to auth, payments or RLS code too, when the full CI suite (including the real-Postgres integration tests) is green | The loop, once the 3 required checks are green; then verify the deploy, revert automatically on failure |
| **B: one tap for Tats** | Database migrations (approval-gated workflow, section 5), anything that costs money or needs a new account or secret, App Store / Play submissions, dependency **major** bumps | Agent prepares everything and explains it in one plain sentence; Tats taps Approve |
| **C: Tats decides** | New features (what to build next) | Tats asks for it; agents build it |
| **Never by an agent** | Deleting user data, force pushes, disabling tests, weakening the safety gates in `scripts/autofix/` or `.github/workflows/` | Nobody: these are not done |

Safety nets instead of human review: every merge is sha-pinned and needs the 3 required checks green; every deploy is verified
and reverted automatically if production gets worse; after a revert, auto-merges pause for 24 h for that loop and the next run
must add the missing test first (a revert is a gap in the tests, not a task for Tats). The kill switch `AUTOFIX_ENABLED=false`
stops L1, and pausing the scheduled tasks stops L2 and L3.

## 4. Reading the telemetry (built in this PR)

`scripts/observability/health-digest.mjs` is a read-only digest of the last N hours from Grafana Cloud:
server requests and 5xx share, routes with 5xx, slowest routes (p95), DB p95 and errors, event-loop lag, health-deep, client
errors by screen and version, API 5xx seen by the app, **`auth_diag`** from both the metric and Loki (`{job="pawpi-client"}`),
slowest screens and telemetry ingest results.

Safety, enforced in code and tests (`anything/apps/web/src/observability/health-digest.test.js`): GET requests only (the HTTP
client has an empty write allow-list), Loki queries are always aggregates so no `install_id` or `session_id` is ever fetched,
the token never appears in output, and one failing query never hides the others.

```bash
GRAFANA_URL=https://<stack>.grafana.net GRAFANA_READ_TOKEN=glsa_... node scripts/observability/health-digest.mjs --hours 6
```

**Where the token lives** (a Grafana service account with the **Viewer** role, named `pawpi-agents-read`):

| Place | Name | Used by |
|---|---|---|
| GitHub secret | `GRAFANA_READ_TOKEN` (+ the existing `GRAFANA_URL`) | The autofix workflow's `snapshot` job (no model) runs the digest and passes the text to the investigation as a job output, so the model gets numbers, never the token. **Live since 2026-12-08** |
| (no token) the scheduled tasks L2 and L3 | `node scripts/observability/fetch-digest.mjs --hours 6` | Dispatches `.github/workflows/health-digest.yml` with a one-time public key; the run prints the digest **sealed** to that key (RSA-OAEP + AES-GCM, `digest-seal.mjs`), and only the session that made the key can open it. Nothing readable lands in the public log, and the session never sees the token |

The digest is never posted to a public issue: the repo is public, so it stays in the agent's session and in private summaries.

## 5. Safe migration path (built in this PR, inert until set up)

Problem: Supabase MCP's approval prompt is cancelled on the phone, and the SQL editor needs a laptop.

Solution: `.github/workflows/db-migrate.yml`, gated by a **GitHub environment with a required reviewer**. Required reviewers are
free on public repositories, and GitHub's mobile app shows a push notification with an **Approve** button.

Flow: an agent opens a migration PR (SQL + `verify_NNNN.sql`, no code that depends on it) and it merges when CI is green (the
integration harness already proves RLS, grants and DEFINER rules on a real Postgres). The push to `main` starts the workflow,
which **waits** for Tats. On approval, per migration: run the verify (all PASS = already applied, skip), apply in one transaction
with `lock_timeout = 5 s`, run the verify again (must be all PASS or the job fails with next steps). The code that needs the
migration merges only after that.

Safety, enforced in code and tests (`anything/apps/web/src/observability/db-migrate.test.js`): no secret outside the approved job;
the run stops unless the environment exists **and** requires a reviewer (GitHub would otherwise create it unprotected); every
migration must ship a verify script; at most 3 per run; only push-to-main and manual triggers, never pull requests.

Not chosen: Supabase Branching (about $0.013 per branch-hour plus per-branch compute, and it would not fix the approval problem);
giving an agent a database URL (no human gate at all).

## 6. Tools and access: what is needed

| Need | Tool | Access | Cost | Status |
|---|---|---|---|---|
| Read metrics + logs | Grafana HTTP API (this PR's digest); optional `mcp-grafana` for interactive sessions | Viewer service-account token | $0 (Free tier) | **Tats: create the token** |
| Migrations with approval | GitHub environment `production-db` | Environment secret = Supabase session-pooler URL | $0 | **Tats: create env + secret** |
| Enforce green CI on main | Branch ruleset on `main`: require the 3 checks, block force-push and deletion | Repo admin | $0 | **Tats: one click** (the loops then cannot merge red even by mistake) |
| Security signals | Dependabot alerts + security updates, CodeQL default setup, secret scanning push protection | Repo settings | $0 for public repos | **Tats: three toggles** |
| Native crash reports | Sentry (Developer plan) replacing the local stub | DSN in EAS env | $0 up to the free quota | Decision for Tats (new third-party processor: privacy policy line) |
| Performance budgets | Lighthouse CI on the public site; Supabase query performance advisors | none new | $0 | L3 Friday lane, later |
| Agent compute | Claude scheduled tasks + the GitHub Action | Max plan OAuth token (exists) | $0 extra; uses plan usage | L3 needs Tats's yes |

## 7. Rollout

1. **Now (this PR):** the read-only digest, the approval-gated migration workflow and this plan.
2. **Tats (about 10 minutes, steps in the PR):** Viewer token; `production-db` environment + secret; branch ruleset; security toggles.
3. **Done 2026-12-08:** Viewer service account `pawpi-agents-read`, `GRAFANA_READ_TOKEN` + `GRAFANA_URL` secrets, `production-db` environment, branch ruleset on main; the autofix investigation receives the digest as data.
4. **Then:** the health sweep reads the digest every run. The nightly enhancement run is live with all lanes (Tats chose this on 2026-12-07).
5. **After a month:** review the merged and reverted counts. Widen tier A only if no auto-merge was reverted.
