# PawPi as a self-improving system (enhancements first): plan

_Written 2026-12-07. Owner: Tats. This is the source of truth for every agent loop that changes PawPi without a person in the
middle (the Grafana autofix workflow, the 6-hourly health sweep, the nightly enhancement run). Agents: read this before acting._

## 1. The goal: enhancements first, fixes only when users are hurt

**Owner's rule (Tats, 2026-12-07): the agents' job is to enhance PawPi. Fixes are kept to the minimum.** Concretely:

- **Agent time goes to enhancements**: faster screens and endpoints, better security posture, smoother design, more complete
  translations, fewer bottlenecks. Each enhancement is a small PR that makes the app better, not a reaction to a ticket.
- **A fix is made only when users are hurt right now**: a P1 alert, `main` red, a failed or crashed deploy, or a real error spike
  in the digest. Everything else that looks "wrong" (a warning, a minor advisor note, a flaky-looking log line) is **not** turned
  into a fix PR or a `needs-human` issue. It is noted once in the weekly report, and a later enhancement lane may pick it up.
- **Fewer fixes over time is the measure of success.** Enhancement lanes favour changes that prevent bugs (tests around fragile
  flows, stricter validation, clearer empty and error states), so the fix loops have less to do each month.
- A person is needed only for decisions that cannot be undone or that change the product: database migrations, secrets, money,
  App Store builds, and anything the safety gate refuses.

Every change is either small, tested and reversible (the machine merges it), or it lands as a ready-to-approve item for Tats
(one tap).

## 2. What already runs today

| Loop | Trigger | What it does | Merges by itself? |
|---|---|---|---|
| **Incident autofix** (`.github/workflows/claude-autofix.yml`) | A P1 Grafana alert, via `/api/internal/grafana-alert` | Claude investigates in a sandbox with a read-only token, proposes the smallest fix; a deterministic gate (`scripts/autofix/gate.mjs`) decides; merge, verify production, auto-revert on failure | Yes, inside the gate (OPERATIONS.md section 17) |
| **Health sweep** (Claude scheduled task, every 6 h at :41) | Clock | Checks CI on main, autofix runs, `needs-human` issues, Railway deploys and HTTP metrics, Supabase advisors; fixes and merges its own PRs when green | Yes, its own PRs + autofix PRs |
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
| L2 | Health sweep | Every 6 h | **Only user-hurting breakage**: main red, failed deploy, P1-level error spike. Minor findings go to the weekly report, not to fix PRs or issues | **Live**; narrowed on 2026-12-07 |
| L3 | **Nightly enhancement run** | Daily 03:00 (Tats's time), one lane per day | Enhancements only, at most 1 PR per night | **Proposed** (needs Tats's yes: it uses plan usage) |
| L4 | Weekly report | Mondays | What merged, what was reverted, open `needs-human`, trend of the digest numbers | Proposed, folded into L3's Monday run |

**L3 enhancement lanes (rotating so each night is small and reviewable; never "fix the backlog"):**

| Day | Lane | Inputs | Typical output |
|---|---|---|---|
| Mon | **Weekly report** + resilience | Digest (168 h), merged/reverted PRs, minor findings noted during the week | Report for Tats; one change that makes a fragile flow sturdier (a guard, a test, a clearer error state) |
| Tue | **Speed** | Digest: slowest routes p95, DB p95, slow screens; Supabase performance advisors | Make one slow screen or endpoint faster (caching, fewer round trips, an index proposal as a migration PR) |
| Wed | **Security hardening** | Supabase security advisors, `bun audit`, CodeQL + Dependabot alerts (once on) | One hardening step (stricter input validation, a patch-level dependency bump, tighter grants as a migration PR) |
| Thu | **Design and UX** | `pawpi-brand-kit/BRAND-GUIDELINES.md`, EN/ES locale parity, screens users visit most | One visible polish: brand consistency, ES copy, empty and loading states, accessibility labels |
| Fri | **Bottlenecks and cost** | Event-loop lag, Grafana usage vs free tier, Railway metrics, bundle size | Remove one bottleneck or shrink one cost (bundle size, query count, metric cardinality) |
| Sat/Sun | Off | | Keeps weekend changes at zero unless an alert fires (L1 still runs) |

### 3.2 Autonomy tiers (what may merge without a person)

| Tier | Examples | Who merges |
|---|---|---|
| **A: auto** | Small enhancements and user-hurting fixes, with tests, inside the autofix gate's limits or (for the sweep and L3) ≤ 300 lines, no migration, no secret, no workflow change; translations; brand polish | The loop, once the 3 required checks are green; then verify the deploy, revert on failure |
| **B: one tap** | Migrations (via the approval-gated workflow, section 5), dependency **major** bumps, anything touching auth, payments, RLS, `scripts/autofix/`, `.github/workflows/` | Opened ready; Tats approves (GitHub app) |
| **C: never by an agent** | Secrets and env vars, paid plans, deleting data, App Store/Play submissions, branch-protection changes, force pushes | Tats only, from a ready-to-paste instruction |

Limits for every loop (L1 enforces these in code today; L2 and L3 adopt them when L3 starts): at most 3 auto-merges per 24 h per loop, none for 24 h after a revert (as the autofix gate already does),
no merges Friday 18:00 to Monday 08:00 except L1, and the kill switch `AUTOFIX_ENABLED=false` stops L1 while pausing the scheduled
tasks stops L2 and L3.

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
| GitHub secret | `GRAFANA_READ_TOKEN` (+ the existing `GRAFANA_URL`) | A trusted step of the autofix workflow that writes the digest **before** the model starts, so the model gets numbers, never the token (follow-up PR; that workflow needs Tats's review per OPERATIONS.md 17.6) |
| Claude cloud environment used by the scheduled tasks | env vars `GRAFANA_URL`, `GRAFANA_READ_TOKEN` | L2 and L3 run the digest directly |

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
3. **Next PR (Tats reviews, because it touches the autofix workflow):** the autofix investigation receives the digest as data.
4. **Then:** the health sweep reads the digest every run; the nightly enhancement run starts with the Tuesday (speed) and
   Thursday (design) lanes only, for two weeks; then all lanes.
5. **After a month:** review the merged and reverted counts. Widen tier A only if no auto-merge was reverted.
