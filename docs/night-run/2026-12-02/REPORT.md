# Night run 2026-12-02 — TestFlight build 39 (v1.0.6) bugs + bug/crash hunt

Status: IN PROGRESS (updated after every PR).

## How I read the request
- Autonomous run, no questions: three confirmed build-39 bugs first (one PR each, in order), then a bug/crash hunt.
- Work only in fresh worktrees off `origin/main`; never touch the main checkout, admin code/docs, or other sessions' PRs.
- Merge only my own PRs, squash, after CI is fully green; up to 3 fix attempts; no bypasses.
- "iOS AND Android coverage" = tests that run the changed code with `Platform.OS = "ios"` and `"android"`, plus local
  `npx expo export --platform ios|android` before each merge (CI itself has no separate Android job).
- No builds, no store submissions, no Railway or Supabase changes. Everything here ships in **1.0.7**.

## PRs
| # | Theme | Merged | CI | Platforms verified |
|---|---|---|---|---|
| [#912](https://github.com/augustotraversa98-dot/PawPi/pull/912) | PR 1 — Events "+" crash: screen error boundary, full-width date/time, list hardening | ✅ yes (`2c3e928b`) | green 4/4 | iOS + Android tests, both exports, iOS Simulator walkthrough |

## Bugs
| Bug | Severity | Status | Notes |
|---|---|---|---|
| Events "+" closes the app (build 39) | High | Fixed (#912), device check owed | Not reproducible in the Simulator (dev + production JS, EN + ES, real path). Fixed what is visibly wrong on that path (half-width native pickers) + screen-level error boundary. Owner: share the phone crash log if it still happens. |

## What is left
- PR 2 (1969 date pickers), PR 3 (routine inner-item delete), bug hunt.
