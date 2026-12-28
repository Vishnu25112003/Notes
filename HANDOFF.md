# Handoff: Notespace apps

Written 27 December 2026, updated 28 December 2026. Read this first, then `APP_PLAN.md` (the full plan, with ticks and test gates).

## Goal

Turn the Notespace website into an **Android app and a Windows app** with the same design and every feature, working online and offline. First for the owner and their team, later on the Play Store.

## Where things are

- Branch **`app`**. It is not merged into `main`, and should not be until the owner says so.
- The live website and server still run the old code. Nothing here is deployed.

| Phase | Status |
|---|---|
| 1 Tools and tests | Done |
| 2 Same-design app on Android and Windows | Done |
| 3 Sign-in, app lock, devices | Tested, including a real fingerprint. Waits for the deploy (below) |
| 4 Simple notes and Section books | Done. Passes on the website, Android and real Windows |
| 5 Images, drawing, AI, search, export | Built, started before the Phase 3 and 4 gates closed, at the owner's request. Checks left: see Test gate 5 |
| 6 Sharing | Built, started early at the owner's request. Checks left: see Test gate 6 |
| 7 Offline storage and sync | Built, started early at the owner's request. Waits for a backup of the live database and the deploy |
| 8 Choosing between two versions | Built. Goes out with the Phase 7 deploy |
| 9 to 11 | Not started. **Next: Phase 9 on Android** (Vault with fingerprint) |

## Windows app: paused

Owner's decision, 28 December 2026: **finish the Android app first**, then come back to Windows.

- **Works, tested on real Windows:** phases 2 to 8, that is sign-in, PIN lock, devices, notes, Section books, images, drawing, AI, search, export, sharing, offline storage, sync and choosing between two versions. When it was paused, the last commit was `4ee4935` (Phase 7); Phase 8 came with the Android work.
- **Installer:** `desktop/dist/Notespace-Setup-0.1.0.exe` was built **before** Phase 7 and was never run. Build a new one with `npm run installer` in `desktop/`, after the server is deployed.
- **Still to do on Windows:** run the installer; Phase 9 (Vault with authenticator code and master password, or a QR approved by the phone); Phase 10 (final installer, test on another PC).
- The screens are shared with Android, so Android work also changes the Windows app. Keep running `desktop.test.js` and `offline.test.js`, so nothing breaks while it waits.

## What to do next

1. **Finish Phase 3**
   - Deploy the server change, after the owner's OK. It is backward compatible with the website. Until then, the apps don't get 90-day sign-ins or the device list from the live server.
2. **Phase 4 is done.** Good to know:
   - Autosave is in `client/src/hooks/useAutosave.js`. It saves 0.9 s after a change, at once when the note is left or the app goes to the background, one save at a time, and tries again every 5 s after a failure.
   - The Windows app waits for the last save before it closes, and asks if the save fails (`desktop/main.js`).
   - On the website, text is still lost if the note is left while there is no connection. The apps keep it (Phase 7).
   - The page list no longer carries every page's text. This small server change goes out with the Phase 3 deploy; the apps and website work with or without it.
3. **Finish Phase 5:** the checks listed under Test gate 5 in `APP_PLAN.md`.
   - Files and photos: `client/src/lib/files.js`; Android's share sheet: `AppFiles.java`; drawing: `DrawingCanvas.jsx`; PDF look: `PDF_STYLES` in `client/src/utils/exportNote.js`.
   - The reference pictures were retaken on 28 December 2026; the Windows app matches them (at most 0.26% different).
   - Known limits: on the website, search matches whole words only; a DOC file loads its pictures from the internet; an open drawing is not saved by itself when the phone app is closed from the recent apps.
4. **Finish Phase 6:** `npm run phone` runs the sharing and share-link checks (remove the owner's own Notespace from the phone first, with their OK).
   - Share links: `listenForLinks` in `client/src/lib/platform.js`; Android's link setting is in `AndroidManifest.xml`; the Windows app only opens links clicked inside it.
   - `client/public/.well-known/assetlinks.json` holds the fingerprint of the debug key on the computer that built the app on 28 December 2026. Add the real signing key's fingerprint in Phase 10 and remove the debug one.
5. **Close Phase 7:** back up the live database, get the owner's OK, deploy the server. **The server goes first:** an app with Phase 7 shows no notes from an older server, and sends it nothing.
   - The apps read and write only the device: `client/src/offline/store.js` (notes, images and the waiting list, one IndexedDB database per account). `client/src/offline/sync.js` sends and fetches. The files in `client/src/api` choose between device and server; the website always uses the server.
   - Server: `lib/syncable.js` (versions, and creating with an ID the app chose, so a repeat makes no duplicate), `controllers/syncController.js`, `models/Deletion.js`.
   - It syncs at start, after each change, when the app or the connection comes back, and every 30 s while on the screen.
   - A new image is `local:<id>` until it is uploaded. The server never gets such an address.
   - Text written here in a note that was deleted elsewhere comes back as a new simple note, "… (kept from this device)".
   - Known limits: DOC and Markdown export wait until new pictures are uploaded; PDF works. If Android kills the app within 2 seconds of an offline sign-out, the next start signs in again; the notes were already erased from the device.
6. **Phase 8 is built.** Good to know:
   - Every change waiting in the app remembers what it was based on (`base` in `store.js`). The server refuses it with a 409 if someone wrote in the note since (`storeEdit` in `lib/syncable.js`, by the `edits` count).
   - Changes to different things, such as a title here and the text there, are merged without asking. Otherwise the change waits as a conflict and everything else keeps syncing.
   - Comparing is in `client/src/lib/merge.js`; the screen is `client/src/pages/Conflicts.jsx`.
   - Known limits: the website, and editing someone else's shared note, still work as "the last one wins". They replace what is online, but an app that changed the same note notices it. Versions that were not chosen are kept only on that device, and signing out removes them.
7. **Then Phase 9, Android first.** It starts with a check on the owner's own phone: why the Vault fingerprint fails now.

## Rules agreed with the owner

- One phase at a time. The next phase starts only after every test in the gate passes.
- Same design as the website. No new UI library or design change without asking.
- Tests never touch the live database.
- Merging, deploying and publishing need the owner's OK.
- To make a test version to share: `sh tests/build-android.sh live` builds `tests/output/Notespace.apk`, which uses the live website and real accounts. On 28 December 2026 the owner signed in with it on their own phone and made a note. It is still installed there, so `npm run phone` refuses to run until they remove it.
- Cloudflare, in front of Render, answers plain programs such as `curl` with 429. That is not an app error.

## How it is built

One React codebase in `client/` makes the website and both apps. `npm run build:app` makes the app pages in `client/dist-app`.

| Part | Where |
|---|---|
| Website and app screens | `client/src` |
| App or website? Android or Windows? | `client/src/lib/platform.js` |
| Android app (Capacitor) | `client/android`; app lock in `AppLock.java` |
| Windows app (Electron) | `desktop/main.js`; PIN lock in `desktop/lock.js` |
| Lock screen and settings | `client/src/components/common/LockGate.jsx`, `DevicesModal.jsx`, `client/src/lib/lock.js` |
| Server sessions and devices | `server/src/lib/session.js`, `server/src/controllers/authController.js` |
| Tests | `tests/` |

- The apps call the server from their native side, not from the page, so the sign-in token stays out of the page.
- App requests carry the `X-Notespace-App` header. They get 90-day sessions, renewed with use. The website stays at 7 days.
- Android lock: fingerprint or the phone's own PIN. Windows lock: a 6-digit PIN, with a growing delay after 3 wrong tries.

## Set up a new PC

Needs Node.js, and for Android JDK 21 plus the Android SDK (platform 37) with an emulator.

```
npm install --prefix client
npm install --prefix server
npm install --prefix desktop
npm install --prefix tests
```

For Android, set `JAVA_HOME` and `ANDROID_HOME`, or put the SDK path in `client/android/local.properties`.

The server needs its own `server/.env`, which is not in Git. Get the values from the owner; `render.yaml` lists the names. The tests don't need it.

Commands for tests and real builds are at the end of `APP_PLAN.md`.

## Last test results (28 December 2026, on the owner's Windows PC)

Nothing failed: server, lock and comparing 38, website 26, real Windows 37 (2 skipped on purpose), Windows offline 11, Windows conflicts 6, Android emulator 44 (7 more are skipped on Android on purpose). A change made in the real Windows app also reached the real Android app and back by itself, within about 30 s.

Not checked yet:
- running the Windows installer itself
- the 1, 5 and 15 minute lock delay on Android

## Good to know

- `tests/notes.js` (Phase 4) and `tests/media.js` (Phase 5) and `tests/sharing.js` (Phase 6) hold the checks that the website, Windows and Android tests share. `tests/offline.js` (Phase 7) is shared by Windows and Android; `tests/connection.js` cuts the connection for it. `tests/conflicts.js` (Phase 8) is shared the same way.
- The Windows tests also run on Linux: `cd tests && env -u WAYLAND_DISPLAY XDG_SESSION_TYPE=x11 xvfb-run -a node --test desktop.test.js`.
- Some terminals set `ELECTRON_FORCE_IS_PACKAGED`, which makes the Windows app use the live website. The tests remove it; do the same when starting the app by hand against a test server.
- `npm test` uses only the emulator `emulator-5554`, never a plugged-in phone, because it changes the PIN, screen size and airplane mode. For a personal phone use `PHONE=<serial> npm run phone`; it needs `ANDROID_HOME`, and the phone unlocked to allow the install. The emulator tests install a separate test app that talks to the test server.
- After changing app code, run `sh tests/build-android.sh` before the Android tests, or they test the old build.
- Sign-up is limited to 20 requests per hour per address, so the server tests can register only a few users.
- The free server sleeps when idle. The first request can take 30 seconds or more.
- File downloads and printing from the page don't work inside the Android app. Export uses the share sheet; Vault printing (Phase 9) still needs an app version.
- Other known problems and the phase that fixes each one: see "Problems found in the current site" in `APP_PLAN.md`.
