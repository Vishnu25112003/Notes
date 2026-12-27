# Handoff: Notespace apps

Written 27 December 2026. Read this first, then `APP_PLAN.md` (the full plan, with ticks and test gates).

## Goal

Turn the Notespace website into an **Android app and a Windows app** with the same design and every feature, working online and offline. First for the owner and their team, later on the Play Store.

## Where things are

- Branch **`app`**. It is not merged into `main`, and should not be until the owner says so.
- The live website and server still run the old code. Nothing here is deployed.

| Phase | Status |
|---|---|
| 1 Tools and tests | Done |
| 2 Same-design app on Android and Windows | Done |
| 3 Sign-in, app lock, devices | Built and tested, 2 checks left (below) |
| 4 to 11 | Not started |

## What to do next

1. **Finish Phase 3**
   - Test a real fingerprint on a real Android phone. The emulator test used the phone PIN.
   - Deploy the server change, after the owner's OK. It is backward compatible with the website. Until then, the apps don't get 90-day sign-ins or the device list from the live server.
2. **Start Phase 4:** simple notes and Section books. Begin with the two autosave bugs in `client/src/hooks/useAutosave.js`:
   - Opening a note counts as an edit, so its date changes.
   - The last ~0.9 seconds of typing are lost when leaving a note.

## Rules agreed with the owner

- One phase at a time. The next phase starts only after every test in the gate passes.
- Same design as the website. No new UI library or design change without asking.
- Tests never touch the live database.
- Merging, deploying and publishing need the owner's OK.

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

## Last test results (Phase 3)

49 of 49 passed: lock and server 25, Windows 13, Android emulator 10, website sign-in 1.

Not checked yet:
- a real fingerprint
- running the Windows installer itself
- the 1, 5 and 15 minute lock delay on Android

## Good to know

- Android tests use only the emulator `emulator-5554`, never a plugged-in phone. They install a separate test app that talks to the test server.
- After changing app code, run `sh tests/build-android.sh` before the Android tests, or they test the old build.
- Sign-up is limited to 20 requests per hour per address, so the server tests can register only a few users.
- The free server sleeps when idle. The first request can take 30 seconds or more.
- File downloads and printing from the page don't work inside the Android app. Export (Phase 5) and Vault printing (Phase 9) need an app version.
- Other known problems and the phase that fixes each one: see "Problems found in the current site" in `APP_PLAN.md`.
