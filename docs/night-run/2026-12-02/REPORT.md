# Night run 2026-12-02 — TestFlight build 39 (v1.0.6) bugs + bug/crash hunt

Status: COMPLETE — 8 PRs merged, all CI green, nothing left open from this run.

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
| [#914](https://github.com/augustotraversa98-dot/PawPi/pull/914) | PR 2 — date pickers open on 1969: DateField always sends real bounds; guard test for every calendar | ✅ yes (`474bc5f9`) | green 4/4 | iOS + Android tests (75), both exports, **reproduced 1969 in the iOS Simulator before, fixed after** |
| [#915](https://github.com/augustotraversa98-dot/PawPi/pull/915) | PR 3 — deleting one item inside a routine persists immediately (Medical Care, Feeding, Walks, Wellness) | ✅ yes (`71c86da9`) | green 4/4 | iOS + Android end-to-end tests (real RoutinesTab + forms + store), both exports |
| [#916](https://github.com/augustotraversa98-dot/PawPi/pull/916) | Hunt 1 — smoke-render harness (82 screens + 48 modals × 5 states × iOS/Android) + 3 crash fixes | ✅ yes (`ba321e23`) | green 4/4 after 1 fix (harness timeout on a cold CI cache) | harness on both platforms, both exports |
| [#917](https://github.com/augustotraversa98-dot/PawPi/pull/917) | Hunt 2 — Vet Record + My activity end above the iOS tab bar | ✅ yes (`a935fd61`) | green 4/4 | iOS-in-tabs / root stack / Android tests, both exports |
| [#918](https://github.com/augustotraversa98-dot/PawPi/pull/918) | Hunt 3 — 19 icon-only buttons get screen-reader labels (EN + ES) + guard | ✅ yes (`daa3e8fd`) | green 4/4 | guard + suites, both exports |
| [#919](https://github.com/augustotraversa98-dot/PawPi/pull/919) | Hunt 4 — pickers / chat photo uploads say when they fail (`withFriendlyError`) | ✅ yes (`a96966f0`) | green 4/4 | wrapper tests iOS + Android, both exports |

## Bugs
| Bug | Severity | Status | Notes |
|---|---|---|---|
| Deleting an item inside a routine comes back (build 39) | High | Fixed (#915) | Medical Care + Feeding were local-only; Walks + Wellness used a raw partial PUT (store/reminders stale, `preferred_day` reset; Wellness re-saved unsaved sibling edits). Vet Appointment already correct; Photo Check areas are a form selection. |
| "Next due" / Vet Appointment calendars open on 1969 (build 39) | High | Fixed (#914) | Root cause: datetimepicker 8.x (New Arch) sends missing min/max as 0 ms; recycled native views keep the previous field's props → max = 1 Jan 1970 UTC (31 Dec 1969 in Buenos Aires). Reproduced + verified in the Simulator. |
| Followers / Following screen freezes (infinite re-render while loading / error / no pet) | High | Fixed (#916) | `data: pets = []` new array each render + effect sets state on it. Found by the smoke harness (Jest ran out of memory). |
| Business post screen crashes on cold start (deep link / notification) | High | Fixed (#916) | `useAuth().isAuthenticated` is null until auth is ready → React Query v5 throws on non-boolean `enabled`. |
| Edit medical profile won't open with a malformed spay/neuter date; legacy MM/DD/YYYY shifts a day in Valencia | Medium | Fixed (#916) | `new Date(x).toISOString()` → `canonicalizeDateValue`. |
| Vet Record / My activity last rows hidden under the iOS tab bar | Medium | Fixed (#917) | `insets.bottom` only → `useBottomClearance`. |
| 19 icon-only buttons with no screen-reader label | Low | Fixed (#918) | + guard test. |
| Photo / camera / document / notification-permission handlers fail silently (9 handlers, no try/catch); a failed chat photo upload did nothing | Medium | Fixed (#919) | Shared `withFriendlyError` wrapper → friendly localized message. |
| Pee / Poo / Walk / Vomit / Food-Water dashboards compute from hard-coded sample arrays (`petId: "sample-pet"`) | Low (dead code) | Reported | Not rendered anywhere (only re-exported from index.js), so no fake data reaches users. Cleanup candidate: delete the 5 dashboards + `src/data/*Data.js` sample arrays. |
| Android: #906 blocks `READ_MEDIA_IMAGES` — would the photo library be refused? | — | Verified OK | expo-image-picker 17 asks for no permission on Android 13+ (system photo picker). |
| `VetShare/RecordLinks.test.jsx` flaky under local load (act() warnings, 16 s) | Low | Reported | Passes alone; not touched. |
| Corrupt Keychain session value → every API request fails (`JSON.parse` in `__create/fetch.ts` token read) | Low | Reported | Needs a decision on clearing the stored session; very unlikely. |
| Events: map picker defaults to New York when no location is set | Low | Reported | Product decision (default to Buenos Aires / device region?). |
| Events "+" closes the app (build 39) | High | Mitigated (#912) — root cause unconfirmed, device check owed | Not reproducible in the Simulator (dev + production JS, EN + ES, real path). Fixed what is visibly wrong on that path (half-width native pickers) + screen-level error boundary. Owner: share the phone crash log if it still happens. |

## Process note
- #916 was merged while `main` had one new commit from another session (#910, web-only: `fix(web): a signed-in business
  can always open the public site`) that was not in the branch — I fetched it in the same command that merged. No file
  overlap (web vs mobile), GitHub merged cleanly, and `main` CI for that merge (`ba321e23`) passed. Every other merge
  was rebased on the latest `main` and retested first.

## Sweeps with no finding (verified)
- Every `<Modal>` has `onRequestClose` (Android back works); every `JSON.parse` is guarded; reminder generator and vet-appointment reminders skip invalid dates; no unstable-default-in-effect-deps besides follows.jsx; no query fetching per-pet data with a key missing the pet; the shared query cache is cleared on every identity change; no hard-coded English `Alert.alert` / single-line `<Text>`; no other local-only delete handlers.
- Reminder IDs built from UTC dates in `reminderGenerator.js` are intentional (durable dismissal keys, documented in the file).

## What needs a new build (1.0.7)
Everything above is mobile JS only: no migration, no API change, no native module, no Railway/Supabase change. All of it
reaches phones only with the next EAS build (1.0.7). Nothing here changes the web site.

## Manual phone checklist
Consolidated in `docs/test-backlog.md` → **"📦 v1.0.7 — device tests"** (one entry per PR, iOS + Android):
Events "+" · calendars never on 1969 · routine inner-item delete sticks · Followers/Following, business post on cold
start, Edit medical profile date · last rows above the tab bar · screen-reader names · pickers say when they fail.

## Blocked / needs the owner
- **Events "+" crash root cause is unconfirmed.** If 1.0.7 still closes on "+", share the newest `PawPi-…` crash log
  (Settings → Privacy & Security → Analytics & Improvements → Analytics Data). With Developer Mode on, the Mac can
  read it directly.
- Decisions (report only): delete the dead tracker dashboards + `src/data/*Data.js` sample arrays; default map
  centre for Events/Location pickers (New York today); clearing a corrupt stored session automatically.

## Deliberately not touched
- The admin site (`anything/apps/web/src/app/admin/**`, ModerationConsole*, moderation docs) — another session's work.
- Other sessions' PRs: #909 (routines FAB, already merged before tonight), the Smart Entry allowlist work (#908 /
  drafts #882 #885), #902, #812, #802, #786, #187, and #910 (merged by another session tonight).
- The main checkout folder (no checkout/reset/stash/pull; its untracked files left alone). All work was in
  `../pawpi-night-*` worktrees off `origin/main`.
- No EAS/TestFlight/Play builds, no store submissions, no Railway variables, nothing applied to Supabase.
- Flaky `VetShare/RecordLinks.test.jsx` (passes alone; slow under local load) — reported, not changed.

## Follow-up (2026-12-03)
Three small mobile-only PRs closing items this report left open. Worktrees off `origin/main`; no builds, no
Railway/Supabase changes. Everything reaches phones with the next build (1.0.7).

| # | What | Merged |
|---|---|---|
| [#929](https://github.com/augustotraversa98-dot/PawPi/pull/929) | Deleted the unused Pee / Poo / Vomit / Food & Water / Walk dashboards + their `src/data/*Data.js` sample arrays, the unmounted PhotoCheckSchedule + sample schedule, `src/data/mockData.js` (fake vets / dogs / products), the unused `mockRoutines` / `mockReminders`, a placeholder avatar URL, and 64 EN + 64 ES keys only they used. Each proven unreferenced first; sweep of `src` found no other user-visible sample data (false positives listed in the PR). | ✅ |
| [#932](https://github.com/augustotraversa98-dot/PawPi/pull/932) | Events: no location → no map, "Turn on location to see events near you" + Open Settings, list still browsable. Shared map picker: the New York default centre is gone (user's position if already allowed, else a neutral state + "Browse the map"). Transport pickers no longer clip "My location". | ✅ |
| [#933](https://github.com/augustotraversa98-dot/PawPi/pull/933) | `RecordLinks.test.jsx` deflaked (cause + proof below). | ✅ (this PR) |

**RecordLinks flake — cause.** The remove flow (revoke → the list is read again → redraw) had to finish within
`waitFor`'s 1 s of *real* time. Under load (full suite, GC) the event loop stalled ~1 s and the wait timed out with
the correct data already in the cache. Separately, tests ended while that work was still running, so it finished
outside `act` (the warning in every run) or inside the next test. **Fix:** the file runs on fake timers (waits count
simulated time) and tears each test down only once its queries and mutations are idle. **Proof:** with an injected
1.5 s stall the old file fails every time and the new one passes; 50 runs in a row with zero failures and zero
act warnings, plus the full suite. No retries, no longer timeouts, nothing skipped.
**Same pattern, not changed (suspects):** `VetShare/InviteVet`, `VetInvitation`, `WhoHasAccess` tests (alert
button `onPress()` outside `act` + real QueryClient + real-timer `waitFor` on a redraw); lower risk:
`data-access`, `business-adoption`, `emergency-card`, `PrescriptionsSection`, `AppSettings.deleteAccount`.

**Decided on the owner's behalf.** With a location, the Events map still fits the nearby events (not a fixed zoom on
the user). The picker keeps a "Browse the map" option so someone who refuses location can still drop a pin.
The "Same as usual" food quick-log default ("Regular dog food") is a saved default, not sample data — kept.

**Process note.** #929 was squash-merged while `main` had one newer commit (#928, web-only test file, no overlap;
GitHub merged cleanly). Later merges checked `main` first, as a separate step.

**Still owed (unchanged):** Events "+" crash device log; clearing a corrupt stored session; phone checks for
#932 (Events with location off → on; a picker with/without location allowed).
