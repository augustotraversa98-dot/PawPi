# Release — app v1.0.7 (next iOS build, same commit as the next Android build)

**Status: PREPARED, not built, not submitted.** Nothing here submits anything for App Store review: "Submit for Review" is always a
manual button in App Store Connect. Modelled on [`release-1.0.5.md`](release-1.0.5.md). Release notes:
[`app-store-whats-new-1.0.7.md`](app-store-whats-new-1.0.7.md).

## 1. Baseline

| Item | Value |
|---|---|
| Last iOS build | v1.0.6, EAS build **39**, commit `349e935f` (through #893), profile/channel `production`, runtime `1.0.0` ([test-backlog](test-backlog.md)) |
| Last Android build | v1.0.6, versionCode **4**, runtime `1.0.0` |
| Version after this PR | `expo.version` **1.0.7** (was 1.0.6) |
| Runtime after this PR | `{ "policy": "appVersion" }` → new builds get runtime **`1.0.7`** (was the fixed string `1.0.0`) |
| Build number | Remote (`appVersionSource: remote`, `autoIncrement: true`): iOS next is **40** if 39 is the last, Android next is **5** |
| Server / DB | Migration **0170** (`user_profiles.onboarding_focus`) is already applied and verified in production (6 Dec, 7/7 PASS). 0166–0169 are admin-console only. No app-side migration is pending |

### Why 1.0.7 and not another 1.0.6 build
Once a version is live on the App Store, App Store Connect refuses new uploads with the same version string ("train closed"). A new
version string is needed for iOS. Android follows the same `app.json`, so both platforms ship 1.0.7 from the same commit
(Play only needs a higher versionCode; versionName 1.0.7 is fine).

### Why the runtime policy change (do it before the next builds, not after)
With the fixed `"1.0.0"`, one `eas update` reached **every** iOS and Android build ever made, whatever its native contents. With
`appVersion`, builds made from this PR on (iOS 40, Android 5) only take updates published for runtime `1.0.7`. Existing builds keep
runtime `1.0.0` and still receive updates published for `1.0.0`, e.g. the optional #989 hotfix in §6.

### Native delta since build 39 (iOS)
Tree diff `349e935f..main` over `package.json`, `package-lock.json`, `patches/`, `eas.json`: no dependency change. Added:
`patches/react-native-mmkv+3.3.0.patch` (Android CMake only), `app.config.js` (Android-only layer; it also re-nests `locales/*.json`
under `ios`, which should produce the same `InfoPlist.strings` — verify in §5), `primaryColor` in app.json (Android). **iOS native
risk is low; release risk is JS** (~110 mobile PRs, #894–#1002, none device-tested on an iPhone).

## 2. What is in it (mobile-affecting, since build 39)
- New: onboarding focus step + Tracking / Health quick-setup + recap (#1001, #1002); Settings email + Change password (#1000);
  reminder pushes name the dog (#999).
- Security: video-call screen only loads app-issued join URLs (#989, P1 — live 1.0.6 is affected).
- Build-39 bugs: Routines "+" (#909), Events "+" (#912), 1969 pickers (#914), routine item deletes (#915), Reminders crash (#943, #960).
- Night runs 2–7 and QA nights: discard prompts, double taps, Spanish copy, large text, VoiceOver, uploads (#948–#998).
- **Labelled RISKY / needs morning review, now merged:** #964 (routine reminders), #965 + #997 (Edit profile discard), #970 (double tap),
  #974 (notification taps), #975 (DST vet reminders), #976 (iOS sheet headers), #985, #990.

## 3. Commands — run by you, after this PR merges

```bash
git fetch origin
git worktree add ../pawpi-build origin/main          # clean checkout, no local files swept in
cd ../pawpi-build/anything/apps/mobile
npm ci && npm test                                   # all green first
npx expo config --type public | grep -E '"version"|runtimeVersion' -A2   # 1.0.7 and { policy: "appVersion" }
eas whoami                                           # the PawPi owner account
eas build:version:get -p ios                         # expect 39 → this build becomes 40
eas build:version:get -p android                     # expect 4  → this build becomes 5

# Both platforms from the same commit (or -p ios / -p android separately)
eas build -p all --profile production

# iOS: upload to App Store Connect / TestFlight only (not review)
export EXPO_APPLE_ID=…                               # your Apple ID; never committed
eas submit -p ios --profile production --latest
```

Notes:
- `main` must be at the merge of this PR or later; `git log -1` should show it.
- `eas.json` → `build.production.env` supplies the `https://www.pawpi.info` URLs. A local `.env.local` is not uploaded, but don't build
  from a checkout that has a localhost base URL anywhere.
- `eas submit` can sit IN_QUEUE ~40 min with a frozen spinner; poll the submission page instead of re-running.
- Wait for App Store Connect "Processing" to finish before TestFlight shows the build.
- Android upload stays with the Android runbook (`eas submit -p android`, internal track, draft).

## 4. After the build — quick record
| Check | Expected | Result |
|---|---|---|
| iOS version (build) | 1.0.7 (40) | |
| Android versionName / versionCode | 1.0.7 / 5 | |
| Runtime on the EAS build page | `1.0.7` (both platforms) | |
| Built from commit | merge of this PR or later | |

## 5. TestFlight checklist — real iPhone (first iPhone pass for everything since build 39)

Own account and dog, notifications on. Do the ★ items at minimum before Submit for Review.

**Release hygiene**
- [ ] ★ More > Settings footer reads `PawPi v1.0.7 (40)`.
- [ ] ★ Sign in with email, Apple and Google; force-quit and reopen stays signed in.
- [ ] ★ Phone in **Spanish**: first camera prompt appears in Spanish (checks the `app.config.js` locales re-nesting).

**New features**
- [ ] ★ **Onboarding (#1001/#1002):** new test account → add a dog → "What's your focus?" → pick Tracking + Health, set up 2 of 5
      items, mark one vaccine "Already done" → recap lists exactly what you made; "See {dog}'s reminders" opens Health → Today.
      Repeat once with Skip: nothing created, lighter recap. Spanish once.
- [ ] ★ **Settings → Account (#1000):** shows your email; Change password → email arrives → new password works (this phone may sign
      out; that is expected).
- [ ] ★ **Reminder push (#999):** a reminder due in a few minutes shows "<dog> · <reminder>".

**Security (#989)**
- [ ] ★ Open `pawpi://service/telehealth-call?joinUrl=https://example.com` from Notes or Safari: the call screen must **not** load the
      site (shows "Couldn't load the video consult" or returns). If you have a real Daily consult, camera/mic and Leave work.

**Build-39 bugs**
- [ ] ★ Routines: add a second routine (the "+" is above the tab bar); delete one item inside a routine, leave, come back: still gone.
- [ ] ★ Date pickers in Medical Care / Vet appointment never open on 1969.
- [ ] Community → Events "+" doesn't close the app.
- [ ] Reminders & routines opens without "something went wrong".

**Merged RISKY PRs**
- [ ] ★ #974: tap a reminder push and a chat/notification push → each opens the screen where you act on it. With the app signed out,
      a tap stays on Welcome.
- [ ] ★ #970: double-tap a feed post, a notification and a chat → each opens once.
- [ ] #965/#997: Edit profile → change name → swipe back: asks to discard; Save still leaves normally.
- [ ] #964: after editing a few routines, their reminders still fire.
- [ ] #975: vet appointment with "1 day before" keeps its clock time (full DST check needs a DST-zone phone; optional).
- [ ] ★ #976: Pee/Poo tracker, moment composer, vet note sheets: no blank band above the header, header not under the notch.

**Large text (#998 + night runs)** — Settings > Accessibility > Larger Text at the largest non-accessibility size, then one accessibility size:
- [ ] ★ Health → "El día de {dog}" card in Spanish: "¿Te tomás un día de descanso? · Pausar por un tiempo" wraps inside the card,
      no dot left at a line end. Smallest iPhone you have.
- [ ] Medication tabs stay on one line; vomit chips centred.

**Keyboard / forms quick glance**
- [ ] Moment caption, a Health log note and a chat composer stay above the keyboard; a half-filled health form asks before discarding.

## 6. Optional: #989 hotfix for people still on 1.0.6 (iOS-only OTA)

1.0.6 users stay exposed to #989 until they update. If you want them covered before 1.0.7 is approved, follow the plan in the
project file `night-run/morning-verify-2026-12-05.md`: branch from `349e935f` (exactly build 39's code, runtime `1.0.0`), apply only
the video-call part of #989, test, then

```bash
eas update --channel production --platform ios --message "Security: telehealth call loads only app-issued URLs"
```

**Always `--platform ios`.** Android build 4 also runs runtime `1.0.0` and would otherwise receive older JS. Builds made after this
PR (runtime `1.0.7`) are not affected either way. **Never publish an OTA from `main` to runtime 1.0.0.**

## 7. Before Submit for Review
1. ★ items in §5 done on a real iPhone.
2. Paste [`app-store-whats-new-1.0.7.md`](app-store-whats-new-1.0.7.md) EN + ES, deleting any bullet whose check failed.
3. Create (or rename) the **1.0.7** version in App Store Connect, attach build 40, confirm Privacy Policy URL
   `https://www.pawpi.info/privacy`, export compliance "No", reviewer notes unchanged (`app-store-connect-content.md` §10), then Submit.
4. App Privacy: no new data types. #1001 keeps the focus choice server-side in `user_profiles` (linked to the account, app
   functionality only), already covered by "User Content → Other User Content" in [`app-store-privacy-data-map.md`](app-store-privacy-data-map.md); re-check
   if you want to be strict.

## 8. Rollback
- Bad TestFlight build: don't submit it; fix on `main` and rebuild (new build number).
- Bad build live: expedite a fix. JS-only fixes for 1.0.7 can go out as `eas update --channel production --platform ios` built from a
  commit whose `expo.version` is still 1.0.7 (runtime `1.0.7`, reaches only 1.0.7 builds).
