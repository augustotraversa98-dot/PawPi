# Android: first build, first Play upload, and `eas submit` for later releases

Owner runbook. Nothing here is automated. Commands that need a person are marked **(you)**. Never commit a keystore,
`google-services.json` or a Play service-account JSON: `.gitignore` and `anything/apps/mobile/.easignore` already
exclude `*.jks`, `*.keystore`, `google-services.json` and `google-service-account*.json`.

## 0. State on 2026-12-02 (checked read-only)

| Item | State |
|---|---|
| Package | `com.pawpi.app` (from `app.json`; `app.config.js` adds Android-only settings, iOS unchanged, #906) |
| Profile for Play | `production`: `android.buildType: app-bundle` (.aab), version code auto-incremented by EAS (`appVersionSource: remote`), update channel `production` |
| Installable .apk | No profile makes one (`preview` has no Android `buildType`, so it would also make an .aab). Not needed: test through a Play testing track. |
| EAS Android credentials | **None** (no keystore, no FCM key, no Play service account). The first `eas build` offers to generate the keystore. |
| EAS env vars (production, preview) | **None.** The build gets only the 7 `EXPO_PUBLIC_*` values in `eas.json`, exactly like the live iOS app. |
| Android version code on EAS | Not initialised yet (no Android build has ever run). |
| Manifest (in-memory `expo config --type introspect`) | All 9 blocked permissions carry `tools:node="remove"`: contacts (2), `SYSTEM_ALERT_WINDOW`, `ACTIVITY_RECOGNITION`, `READ_MEDIA_*` (4), `AD_ID`. `pawpi://` deep link registered on `MainActivity`. |

**Decisions for build 1 (owner, 2026-12-02):** no remote push (`GOOGLE_SERVICES_JSON` unset) and no Google Maps key
(`GOOGLE_MAPS_ANDROID_API_KEY` unset; Android shows the "Open in Maps" card). Both come in build 2. Privacy policy §8 is
unchanged until Maps is switched on.

**Sign-in on build 1:** email + password works (WebView of the website's sign-in page; React Native shares the WebView's
cookie store on Android). Google sign-in is the **web** OAuth flow in the system browser that returns on
`pawpi://auth-callback`. It does not use the native Google SDK, so it does **not** need the Play app-signing SHA-1.
The Apple button is iOS-only. Device-test all three on the first install.

**Why the first attempt failed (EAS build `d35d66e2…`, commit `2bc81ef`):** the C++ step `:app:buildCMakeRelWithDebInfo`
stopped in `react-native-mmkv` 3.3.0. Its `android/CMakeLists.txt` sets C++17, but React Native 0.81's headers
(`bridging/Base.h`, `Class.h`) use C++20 `requires` clauses. `react-native-mmkv` comes in through `@anythingai/app`;
PawPi's own code never calls it. Upstream fixed it in 3.3.1 with that same one-line change (17 → 20).
`patches/react-native-mmkv+3.3.0.patch` applies it through `postinstall` (patch-package), and
`scripts/android-cxx-standard.test.js` fails if mmkv or any other library sets C++ below 20 on Android. All other
libraries that compile C++ on Android already use C++20. iOS builds mmkv from its podspec, which never reads that file.

**Why the second attempt failed (EAS build `fbe0e9be…`, commit `9e78752`):** everything compiled, then release lint
(`:app:lintVitalRelease`, 30 `ExtraTranslation` errors) stopped it. `locales/en.json` and `es.json` hold only iOS
Info.plist keys, but Expo copies a locale file's top-level keys to both platforms, so Android got them as
`values-b+en`/`values-b+es` strings with no default-language entry. `app.config.js` now nests each file under `ios`
(Expo's per-platform form): a prebuild before/after gives byte-identical `InfoPlist.strings` and `Info.plist` on iOS,
and empty `values-b+*` files on Android. `app.config.test.js` pins both.

## 1. Before spending a build (free tier: about 15 Android builds a month)

1. Worktree clean and on the latest `main` (`git status --short` prints nothing).
2. The Play Console app exists with package `com.pawpi.app` (it can never change after the first upload).
3. Anything that must be inside the binary is decided (push, Maps key, native modules). JS-only fixes can ship later
   by `eas update`. iOS and Android share the `production` channel and runtime `1.0.0`, so an update reaches both.

Plan: **one** production build for the first upload, plus 1–2 spare for fixes.

## 2. Build (you, interactive terminal)

```bash
cd /Users/augustotraversa/Desktop/Pawpi/pawpi-wt-android && git fetch origin && git switch --detach origin/main && git status --short
```

```bash
cd /Users/augustotraversa/Desktop/Pawpi/pawpi-wt-android/anything/apps/mobile && npx eas-cli build -p android --profile production
```

When asked **"Generate a new Android Keystore?"** answer **Yes**. EAS keeps it; this is the *upload key*.

## 3. Back up the keystore (you)

```bash
cd /Users/augustotraversa/Desktop/Pawpi/pawpi-wt-android/anything/apps/mobile && npx eas-cli credentials -p android
```

Choose `production`, then the keystore, then **Download existing keystore**. Put the `.jks` file and the printed
passwords and alias in the password manager, then delete the local `.jks`. It is git-ignored, but don't leave it in
the project.

## 4. Download the .aab and check it

Print the link to the newest Android build:

```bash
cd /Users/augustotraversa/Desktop/Pawpi/pawpi-wt-android/anything/apps/mobile && npx eas-cli build:list -p android --limit 1 --json --non-interactive | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const b=JSON.parse(s)[0];console.log(b.status,b.appVersion,b.appBuildVersion);console.log(b.artifacts.buildUrl)})'
```

Download it outside the repo (replace `URL`):

```bash
curl -L -o ~/Downloads/pawpi-android.aab "URL"
```

Check the merged manifest with bundletool (needs Java; `brew install bundletool` brings it). This must print nothing:

```bash
bundletool dump manifest --bundle ~/Downloads/pawpi-android.aab | grep -i -E "AD_ID|ACTIVITY_RECOGNITION|READ_MEDIA_|READ_CONTACTS|SYSTEM_ALERT_WINDOW"
```

This must print `com.pawpi.app`:

```bash
bundletool dump manifest --bundle ~/Downloads/pawpi-android.aab --xpath /manifest/@package
```

This prints the version code:

```bash
bundletool dump manifest --bundle ~/Downloads/pawpi-android.aab --xpath /manifest/@android:versionCode
```

## 5. First upload to Play Console: manual (you)

Google's API cannot create an app's first release, so the first .aab is uploaded by hand.

1. Play Console → PawPi → **Test and release → Testing**.
   - The **14-day closed-test requirement** (newer personal developer accounts need at least 12 opted-in testers for
     14 days before production access) counts only **Closed testing**, not Internal testing. Use **Closed testing**
     (the default closed track is "Alpha"), or create a closed track.
   - Internal testing is still useful for a same-day install by you, and both tracks can take the same .aab.
2. **Create new release**. The first time, accept **Play App Signing** with a Google-generated app-signing key. The EAS
   keystore becomes the upload key.
3. Upload `~/Downloads/pawpi-android.aab`, add release notes in EN and ES, then **Save → Review release → Start
   rollout**.
4. **Testers**: add the email list (at least 12 people for the closed test), share the opt-in link, and have each
   tester install from the Play Store. The 14 days count from when testers are opted in.
5. Afterwards: **Test and release → App integrity → App signing**. Copy both SHA-1 fingerprints (app-signing key and
   upload key). The Maps key restriction for build 2 needs them, and so would any native Google sign-in.

## 6. Build 2 (push + Maps): what to set first

- **Push**: create a Firebase project with an Android app `com.pawpi.app` and download `google-services.json` to a
  folder **outside the repo** (for example `~/pawpi-secrets/`). Then:

```bash
cd /Users/augustotraversa/Desktop/Pawpi/pawpi-wt-android/anything/apps/mobile && npx eas-cli env:create --name GOOGLE_SERVICES_JSON --type file --visibility secret --environment production --value ~/pawpi-secrets/google-services.json
```

  Then upload the Firebase **FCM V1** service-account key with `npx eas-cli credentials -p android` (Push
  Notifications: FCM V1).
- **Maps**: create a Maps SDK for Android key in Google Cloud, restricted to `com.pawpi.app` plus both SHA-1s from §5.5.
  Store it as a **sensitive** EAS env var `GOOGLE_MAPS_ANDROID_API_KEY` (production). Update privacy policy §8 (EN +
  ES) and `docs/app-store-privacy-data-map.md` **before** that build ships.

## 7. Later releases with `eas submit` (after the first manual upload)

### 7.1 Create the Play service account (you, once)

1. **Google Cloud Console**: pick (or create) a project for PawPi → **APIs & Services → Library** → enable **Google
   Play Android Developer API**.
2. **IAM & Admin → Service accounts → Create service account** (for example `eas-submit`). It needs no Cloud roles.
3. Open it → **Keys → Add key → Create new key → JSON**. The browser downloads it. Move it to a folder **outside the
   repo**, for example `~/pawpi-secrets/google-service-account.json`, and keep a copy in the password manager.
4. **Play Console → Users and permissions → Invite new users**: paste the service account's email. Grant it **app
   access to PawPi** with **Release apps to testing tracks** (add "Release to production" only when you want `eas submit`
   to reach production) and **View app information**.
   - If your Play Console still shows **Setup → API access**, link the same Cloud project there first.
   - Permissions can take up to 24 hours to apply.

### 7.2 Where the JSON lives

Never in git. There are two options; **A is preferred** (nothing on disk next to the code):

- **A. Store it in EAS.** Upload it once with `npx eas-cli credentials -p android` → Google Service Account → upload
  the key for submissions, then delete the local file. **Then remove the `serviceAccountKeyPath` line** from
  `eas.json` (a one-line PR), because a path that points at a missing file stops `eas submit`.
- **B. Keep the current path.** `eas.json` already points at `./google-service-account.json` inside
  `anything/apps/mobile`. That name is git-ignored (`.gitignore`: `google-service-account*.json`) and EAS-ignored
  (`.easignore`). Copy the file there from `~/pawpi-secrets/` only for the submit, then delete it.

### 7.3 The `eas.json` block (already in `main`, no secret, nothing to add)

```json
"submit": {
  "production": {
    "android": {
      "serviceAccountKeyPath": "./google-service-account.json",
      "track": "internal",
      "releaseStatus": "draft",
      "changesNotSentForReview": false
    }
  }
}
```

- `track`: `internal` | `alpha` (closed testing) | `beta` (open testing) | `production`.
- `releaseStatus: "draft"` is required while the app has never been published. Finish the rollout in Play Console.
- For closed-testing releases, either change `track` to `alpha` or add a second submit profile (for example
  `"closed"`) with `"track": "alpha"` and submit with `--profile closed`.

### 7.4 Submit (you)

Upload the newest Android build from EAS to the track in `eas.json` (as a draft):

```bash
cd /Users/augustotraversa/Desktop/Pawpi/pawpi-wt-android/anything/apps/mobile && npx eas-cli submit -p android --profile production --latest
```

Each upload needs a higher version code; EAS raises it on every production build (`autoIncrement`).
