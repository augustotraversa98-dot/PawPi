# Night run — Smart Entry ("talk to log") parts 1 and 2 — report (2026-11-28)

Smart Entry is built and **off in production**. Owners type (or, in a future build, dictate) a sentence; PawPi proposes records and
reminders; nothing is created until the owner confirms. Steps 1, 2, 3 and 5 and one extra fix are merged; steps 4 and 6 are drafts.

**No SQL, no migration, no new table, no EAS build, no flag or Railway variable changed, no consent version or legal identity
string changed, no App Store setting, no purchase or upgrade UI. No other open PR or branch was touched.**

**No live model or provider call was made, and nothing was run on a phone or Simulator.** Read "Not verified" before turning it on.

## Results

| Step | What | PR | State | CI fix attempts | Left over |
|---|---|---|---|---|---|
| 1 | Backend: status, parse, typical-interval table, `canUseSmartEntry`, tests | [#879](https://github.com/augustotraversa98-dot/PawPi/pull/879) | **merged** | 0 | live model never tried; table needs a human review |
| 2 | Mobile Quick add, review, save (EN/ES) | [#880](https://github.com/augustotraversa98-dot/PawPi/pull/880) | **merged** | 0 | device check; reaches people only in a new build |
| 3 | Mobile voice capture, JavaScript only | [#881](https://github.com/augustotraversa98-dot/PawPi/pull/881) | **merged** | 0 | silent in every build until step 4 ships in one |
| 4 | Native speech packaging | [#882](https://github.com/augustotraversa98-dot/PawPi/pull/882) | **draft, not merged** | 0 | your review; no build made |
| 5 | ElevenLabs transcribe proxy, dormant | [#883](https://github.com/augustotraversa98-dot/PawPi/pull/883) | **merged** | 0 | no app recording path (parked) |
| extra | Fix: reminder dates that would ring wrongly (found re-checking steps 1 and 2) | [#884](https://github.com/augustotraversa98-dot/PawPi/pull/884) | **merged** | 0 | — |
| 6 | Privacy policy and data-map wording | [#885](https://github.com/augustotraversa98-dot/PawPi/pull/885) | **draft, not merged** | 0 | your review; date and consent version undecided |
| 7 | This report, roadmap, test backlog | this PR | docs-only, merged when the checks are green | — | — |

Before each mobile push the full mobile suite passed locally with an empty Jest cache (466 suites; about 35 seconds).

## What changes in app behaviour

**Expected: nothing while the flag is off.**

- **Server (live now):** new routes `/api/smart-entry/status`, `/parse` (and `/transcribe`) answer `404 { disabled: true }`
  before sign-in, database or any provider.
  Checked on production: on 28 November, with version `08ae19f` deployed, `GET status`, `POST parse` and
  `POST transcribe` on `www.pawpi.info` each answered `404 {"disabled":true}`.
- **Installed builds (37 included):** unchanged. They do not have this code. Nothing publishes over-the-air updates automatically
  (no `eas update` in CI or scripts); a manual one would carry Quick add to installed builds, still hidden while the flag is off.
- **The next build:** opening Health or your own pet's profile asks the status route once (answered 404). No button, no layout change.

## How it works once the flag is on

- Entry: "Quick add" on Health and on the selected pet's profile, for the owner and family. Caregivers do not see it.
- The model gets the sentence, today's date, the time zone and the app language. No name, email, account id, pet name or species.
- The server re-checks everything: dates (real, not before the birthday, nothing "given" in the future), and names, doses and
  clinics must be words the owner wrote, otherwise they are removed and asked.
- Reminders: **a Medical Care routine can express a repeating reminder from a given date** (daily to yearly), so confirmed
  reminders are created through the existing routines route, like manual ones. A **one-time** reminder is not offered (see below).
- Logs: counts, latency and outcome only. The sentence is not stored or logged; audio is not stored.

## Found on the way: bugs in the existing manual reminders (not fixed by this run)

Reproduced by running the app's reminder generator on the items the current forms build. Not reproduced on a phone.

1. **A manual vaccine reminder fires every day at 9:00.** The vaccine form has no repeat control, the item keeps
   `frequency: "daily"`, and the generator repeats on `frequency`. A rabies reminder due in 10 months rang on all of the next
   14 days.
2. **Manual flea, deworming and heartworm reminders also fire every day.** The "Repeat interval" choice is saved as
   `repeatInterval`; the generator reads `frequency`, still "daily".
3. **A one-time dated reminder fires a day early in Argentina** (`once` reads the date as UTC): due 3 December rang 2 December.

I proposed these as a separate task. A session started from that card has opened
[#886](https://github.com/augustotraversa98-dot/PawPi/pull/886) (open at the time of writing). This run did not review, change or
merge it; if it merges, re-check the Quick add reminders on the phone.

Quick add writes `frequency` (and `repeatInterval`) correctly, so its reminders do not have 1 or 2. Because of 3 it does not offer
one-time reminders. Editing a Quick add preventive reminder in the manual form and changing only "Repeat interval" will not change
when it rings (bug 2). Files: `components/Health/Reminders/MedicalCareRoutineModal.jsx`, `utils/reminderGenerator.js`.

## Not verified

- **No live call to Anthropic.** The strict tool schema and the prompt were checked against the documentation and by tests, never by
  the API. If the API rejects the request, every Review shows the calm "couldn't read that" message and the server logs
  `model_400`. Also: parsing uses a forced tool call, like the document reader; if `ANTHROPIC_MODEL` on Railway names a model that
  refuses forced tool use (Sonnet 5.5, Opus 5.5), it degrades the same way. I did not read that variable.
- **The 35+ EN/ES sentences are tests of the server's handling, with the model's answer written by hand.** They do not measure how
  well the model understands Argentine Spanish or mixed sentences.
- **No live call to ElevenLabs.** The request follows the documentation page named in #883.
- **Nothing on a device or Simulator:** layout (including the Health header on a small phone), pickers, VoiceOver/TalkBack,
  dictation, permission dialogs, notifications. **No native build**, so step 4 is only verified by autolinking and config output.
- A save whose answer is lost on the network is shown as failed; retrying it could create that item twice.
- Questions at the top of the review screen stay listed after you fill the field in.

## Decisions I made that you may want to change

1. **Ticked by default only for high confidence** (medium and low are off). A typical-interval suggestion is never pre-ticked.
2. **Weight, food, poo, pee and vomit routes take no date.** If the owner said another day, the card says it will be dated today,
   is not ticked, and the said date goes into the note. (Your example "weighed 12.4 kg yesterday" lands here.)
3. Walk and general checks keep the said day; with no time they are saved at 12:00. A past vet visit is saved as completed, no reminder.
4. **No one-time reminders** (bug 3). **No typical suggestion** for an unknown species or product, or a pet under 12 months.
5. A reminder date must be able to ring on that day: after 9:00 not today, and not more than one repeat ahead. A vaccine due within
   a week rings on the day instead of a week before.
6. Caregivers get 403, like Viewers. Quick add on a profile appears only for the selected pet.
7. Limits: parse 20 per 10 minutes and 80 per day; transcribe 10 per 10 minutes and 40 per day.
8. A name the owner did not write is removed, even a fair translation ("antirrábica" is not renamed "Rabies").
9. The app asks for the speech module with `requireOptionalNativeModule` instead of importing the package, so a missing module
   cannot crash. It is probed lazily.
10. Step 4 also adds the package's config plugin (Android needs it to find the recognizer).
11. Added one fix PR (#884) outside your seven steps and merged it on green: without it, steps 1 and 2 on `main` could create
    reminders that ring on the wrong day.
12. Changes to existing tests were additions only: new rate-limit buckets, one permission row, three allow-list entries, one
    keyboard-guard entry, and the new button stubbed in three screen tests.

## Human steps in the morning

Order matters.

### 1. Review the two drafts

- [#882](https://github.com/augustotraversa98-dot/PawPi/pull/882) native packaging (permission texts EN/ES).
- [#885](https://github.com/augustotraversa98-dot/PawPi/pull/885) privacy wording.

### 2. Confirm what the privacy wording says

- New items in §2, §3, §4, §8 and §9; audio and sentence not stored; Anthropic gets text only; ElevenLabs only if switched on.
- Decide the "Last updated" date and whether `PRIVACY_VERSION` moves (neither changed).
- Merge it before the flag is turned on.

### 3. Decide the next build

- A build from `main` has Quick add (typed). For voice, merge #882 first.
- **Before submitting a voice build, update the App Store privacy answers** (audio data decision in
  `docs/app-store-privacy-data-map.md`). Apple refused an upload once for a missing speech-recognition string (#253).

### 4. Turn it on, last

1. Have someone (ideally a vet) review `anything/apps/web/src/app/api/utils/smartEntry/intervals.js`.
2. `ANTHROPIC_API_KEY` is already set. On the Railway web service set **both, together**: `SMART_ENTRY_ENABLED=1` and
   `SMART_ENTRY_ALLOWED_USERS=<your user_profiles.id>` (a comma-separated list of user_profiles ids, never the auth id; `*` =
   everyone). Added after this run (2026-12-02): with the switch on and the list unset or empty, **nobody** gets Smart Entry,
   so the switch alone no longer turns it on for everyone with build 39. Start with your own id; add ids or use `*` later.
   Unset `SMART_ENTRY_ENABLED` to switch off for everyone.
3. `ELEVENLABS_API_KEY` only if you will use the transcribe route (nothing in the app does). Opt out of model training in the
   ElevenLabs account first: its privacy policy allows training on inputs unless you do.
4. Send one sentence straight away and check the Railway log line `[smart-entry] parse {"outcome":"ok",…}`.

## Phone checklist

- [ ] Flag off, new build: no Quick add anywhere; Health looks as before.
- [ ] Flag on: Quick add on Health and on your pet's profile; not for a caregiver.
- [ ] Build **without** #882 (native module absent): no microphone, no ES/EN switch, typing works.
- [ ] Build with #882: first tap on Dictate shows the consent screen; "Not now" records nothing.
- [ ] Mic permission **denied**: explanation, "Open Settings" works, typing still works.
- [ ] Mic permission **granted**: live text, Stop, stops by itself after a pause and at 60 seconds.
- [ ] One entry in Spanish, one in English (switch ES/EN), one **mixed** ("le di la rabies vaccine ayer").
- [ ] Review: edit a field, tick and untick, fill a missing date, Save; check the record where it belongs.
- [ ] A yesterday weight: the "dated today" notice.
- [ ] "Book me a vet" is shown as not added.
- [ ] **Reminder in Health → Today:** "he eats at <10 minutes from now>" appears today. A vaccine reminder with next date tomorrow
      appears tomorrow at 9:00. Edit it in Reminders; delete it and check history stays.
- [ ] Airplane mode: calm message, text kept. Double-tap Save: one copy.
- [ ] VoiceOver reads the microphone, language switch and checkboxes.

## Parked decisions

| Decision | Note |
|---|---|
| Free uses per month | needed for `canUseSmartEntry` |
| Who reviews the typical-interval table | before the flag is turned on; note Bravecto's 1-month and 12-month versions are not told apart |
| Server-side consent record | consent is on the device only; needs a table and SQL |
| Withdrawing voice consent in Settings | today only the phone's permission switch (or signing out) |
| In-app purchase and the Pro upgrade UI | no purchase path; nothing built |
| One-time reminders, and due dates in Today | repeating reminders work through routines; one-time ones need bug 3 fixed. A record's `expires_on` / `next_due` alone still does not feed Today |
| A date on weight and daily-log routes | would remove decision 2 above |
| Mobile ElevenLabs recording path | not built |

## Stopped on

Nothing. No step needed SQL.
