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
| [#915](https://github.com/augustotraversa98-dot/PawPi/pull/915) | PR 3 — deleting one item inside a routine persists immediately (Medical Care, Feeding, Walks, Wellness) | ✅ yes (`71c86da9`) | green 4/4 | iOS + Android end-to-end tests (real RoutinesTab + forms + store), both exports |
| [#914](https://github.com/augustotraversa98-dot/PawPi/pull/914) | PR 2 — date pickers open on 1969: DateField always sends real bounds; guard test for every calendar | ✅ yes (`474bc5f9`) | green 4/4 | iOS + Android tests (75), both exports, **reproduced 1969 in the iOS Simulator before, fixed after** |
| [#912](https://github.com/augustotraversa98-dot/PawPi/pull/912) | PR 1 — Events "+" crash: screen error boundary, full-width date/time, list hardening | ✅ yes (`2c3e928b`) | green 4/4 | iOS + Android tests, both exports, iOS Simulator walkthrough |

## Bugs
| Bug | Severity | Status | Notes |
|---|---|---|---|
| Deleting an item inside a routine comes back (build 39) | High | Fixed (#915) | Medical Care + Feeding were local-only; Walks + Wellness used a raw partial PUT (store/reminders stale, `preferred_day` reset; Wellness re-saved unsaved sibling edits). Vet Appointment already correct; Photo Check areas are a form selection. |
| "Next due" / Vet Appointment calendars open on 1969 (build 39) | High | Fixed (#914) | Root cause: datetimepicker 8.x (New Arch) sends missing min/max as 0 ms; recycled native views keep the previous field's props → max = 1 Jan 1970 UTC (31 Dec 1969 in Buenos Aires). Reproduced + verified in the Simulator. |
| Events "+" closes the app (build 39) | High | Fixed (#912), device check owed | Not reproducible in the Simulator (dev + production JS, EN + ES, real path). Fixed what is visibly wrong on that path (half-width native pickers) + screen-level error boundary. Owner: share the phone crash log if it still happens. |

## What is left
- Bug hunt (in progress).
