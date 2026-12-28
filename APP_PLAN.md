# Notespace App: Plan and Todo

Turn the Notespace website into an Android app and a Windows app with the **same design and every feature**, working online and offline.

**Status:** Phases 1 and 2 done. Phase 3 is built and tested; it waits for your OK to deploy the server change. Phase 4 is done. Phases 5, 6 and 7 pass on real Windows and the Android emulator; the few checks left need a phone or the deploy.
**Branch:** `app`. New here? Read `HANDOFF.md` first. The live website and server stay untouched until you approve a deploy.
**Owner's decisions, 28 December 2026:** work is backed up on `app` only. Do not merge it into `main` and do not deploy. The real-Windows checks were done the same day.
**Android first:** since 28 December 2026 the Windows app is paused by the owner's decision. Its state is in `HANDOFF.md`. Until it continues, a gate counts for Android; Windows-only checks stay open.

## Rules

1. Phases are done in order. Tick each item only when it works.
2. Every phase ends with a **Test gate**. The next phase starts only after every test in it passes on **both** Android and Windows (where it applies).
3. A failed test is fixed and the whole gate is run again.
4. Tests use a separate local database, never the live one.
5. Pushing, deploying to the live server and publishing each need your OK first.

Marks: `[ ]` to do · `[x]` done and checked · `[!]` blocked (reason written beside it)

## Progress

| Phase | What | Status |
|---|---|---|
| 0 | Study the website and plan | **Done** |
| 1 | Tools and test setup | **Done** |
| 2 | Same-design app on Android and Windows | **Done** |
| 3 | Sign-in, fingerprint and PIN | Tested; waits for your OK to deploy |
| 4 | Simple notes and Section books (online) | **Done** |
| 5 | Images, drawing, AI, search, export (online) | Built; 2 checks left: see Test gate 5 |
| 6 | Sharing | Built; opening links from other apps waits for the deploy |
| 7 | Offline storage and sync | Built; waits for the database backup and the deploy |
| 8 | Git-style conflicts | Built; goes out with the Phase 7 deploy |
| 9 | Vault with fingerprint fix | To do |
| 10 | Full test and team release | To do |
| 11 | Play Store (later) | To do |

## Decisions

| Topic | Decision |
|---|---|
| Platforms | Android and Windows first. iPhone later |
| Language | Keep the existing React code. **Capacitor** for Android, **Electron** for Windows |
| Design | Exactly the same: colours, fonts, cards, dark/light. Only what a phone needs is added (safe areas, keyboard, Back button) |
| Data | Saved on the device first, then sent to the same server and database when online |
| Conflicts | Git style: compare both versions and choose |
| Sign-in | Same as now: fingerprint on the phone, authenticator code on the PC |
| Staying signed in | 90 days in the apps, renewed with use. The website stays at 7 days |
| App lock | Optional. Android: fingerprint or the phone's own PIN. Windows: a 6-digit Notespace PIN |
| Vault on phone | Fingerprint only for daily use. Master password stays as the backup |
| Vault on PC | As now: authenticator code + master password, or scan a QR with the phone |
| AI solve | Online only |
| Audience | You and your team first, Play Store some months later |

## How saving works

```
You type -> saved on this device at once -> waiting list -> internet? -> server -> database
                                                              no: stays in the list, sent later
```

| Feature | Online | Offline |
|---|---|---|
| Simple notes, sections, pages | Syncs | Read, create, edit, rename, reorder, delete |
| Search | All notes | Everything saved on this device |
| Images | Uploads | Kept on the device, uploaded later. Older images show once downloaded |
| Drawing | Syncs | Draw and save, syncs later |
| AI solve | Works | Switched off, with a short message |
| Shared with me | Read, edit, clone | Read the last saved copy only |
| Share settings, access requests | Works | Needs internet |
| Vault | Full | Read and edit the encrypted copy. Sharing and breach check need internet |
| First sign-in on a device | Works | Needs internet |

---

## Phase 0: Study and plan

- [x] Look through the live site
- [x] Read the sign-in, notes, pages, drawing, sharing, Vault and server code
- [x] List features, problems and offline rules
- [x] You approve this plan

## Phase 1: Tools and test setup

- [x] Install Java and the Android SDK (you approved this)
- [x] Create an Android emulator
- [x] Connect your real phone by USB
- [x] Add Capacitor and Electron to the project
- [x] Set up a local server with its own test database and test users
- [x] Add automatic tests for the current server and website, so later changes can't silently break them
- [x] Take reference screenshots of every website screen: phone and desktop sizes, dark and light

**Test gate 1**
- [x] The website still builds and every screen opens (121 pictures, 0 failed)
- [x] The app opens on Android (emulator) and Windows
- [x] Automatic tests pass against the test database only (23 of 23)

## Phase 2: Same-design app

- [x] Run all existing screens inside both apps
- [x] Bundle the Space Grotesk, JetBrains Mono and Excalidraw fonts (now loaded from the internet)
- [x] App icon, name, splash screen and window size
- [x] Android: no white screen at launch, and dark bars at the top and bottom in dark mode
- [x] Android: safe areas, keyboard not covering the editor, Back button, screen rotation
- [x] Windows: installer, window controls, remembers size, Ctrl+K search
- [x] Dark/light switch remembered
- [x] Phone: the page path at the top of a section page is squashed (already so on the website)
- [x] Security: only our own pages load inside the app; outside links open in the browser

**Test gate 2**
- [x] Every screen matches its reference screenshot, dark and light: Windows compared by computer (121 pictures, at most 0.33% different); Android opened all 66 and checked by eye, since its screen has a different size
- [x] The app opens with correct fonts in airplane mode
- [x] No sideways scrolling or cut-off buttons on a small phone, large phone, tablet and PC

## Phase 3: Sign-in, fingerprint and PIN

- [x] Server: accept the apps. The sign-in token stays out of the page: encrypted by Windows on a PC, in the app's private storage on Android
- [x] Server: 90-day app sessions renewed with use; the website stays at 7 days
- [x] Register: username, then authenticator QR setup. The apps have no fingerprint step here, because the app lock does that job
- [x] On a phone, the authenticator QR can't be scanned from its own screen: added "Open in authenticator app" and "Copy secret"
- [x] Android: one authenticator code the first time on each phone, then the fingerprint opens the app. After signing out, a code is needed again
- [x] Windows sign-in: authenticator code
- [x] The 6-digit code boxes work with a phone keyboard, paste and autofill (done early, in Phase 2)
- [x] Server: also accept the code that has just expired. On the live server a code sent one second late is still refused
- [x] App lock on Android: fingerprint or the phone's own PIN (on by default)
- [x] App lock on Windows: 6-digit PIN with a growing delay after wrong tries (offered once after signing in)
- [x] Forgot PIN: sign in again with the authenticator code
- [x] Lock timing setting: at once, 1, 5 or 15 minutes
- [x] List and remove devices (also on the website), sign out

**Test gate 3**
- [x] Register, sign in, sign out and sign in again on both apps
- [x] Wrong code, reused code, wrong PIN and a cancelled lock prompt are all handled clearly
- [x] The app stays signed in after a restart, and locks at the chosen time (the timing is tested on Windows; on Android only the lock at start is)
- [x] A removed device can't get in
- [x] Website sign-in still works
- [x] A real fingerprint on a real phone (vivo V2355, Android 16, 28 December 2026)
- [ ] **Your OK, then deploy the server change**

## Phase 4: Simple notes and Section books (online)

Simple notes are single pages. Sections work like a book: section, pages, sub-pages, at any depth.

- [x] Simple: list, count, create, open, rename, delete, last-updated time
- [x] Sections: list, create, rename, delete
- [x] Pages: create, sub-pages, rename, delete, move up/down, drag to reorder, breadcrumbs, hide sidebar
- [x] Phone: page list opens as a slide-in panel
- [x] Editor: H1-H3, bold, italic, underline, bullet list, numbered list, colours in existing notes
- [x] Fix: opening a note must not change its date
- [x] Fix: typing just before leaving a note must not be lost
- [x] Clear Saving / Saved / Error status

**Test gate 4** (28 December 2026: passes on the website, a real Android phone, the emulator and real Windows. Not tested on Android: a slow save and a failed save; dragging pages was not tested on the real phone)
- [x] Every action above works on both apps, and the change shows on the website
- [x] Opening 10 notes changes no dates
- [x] Type and leave at once, close the app, or press Back: nothing is lost
- [x] A section with 4 levels and 100 pages stays smooth
- [x] Deleting a page also removes its sub-pages, after a confirmation

## Phase 5: Images, drawing, AI, search, export (online)

- [ ] Images: gallery and camera on the phone, file picker on Windows, resize, remove
- [x] Drawing: create, edit, save, preview in the note, delete, finger and stylus
- [x] AI solve: the SOLVE button and Auto mode, **online only**, with a clear message when offline
- [x] Search across notes and pages, opening the right result
- [x] Export: PDF, DOC, Markdown, TXT. Android uses the save/share sheet because website-style downloads don't work inside an app

**Test gate 5** (28 December 2026: passes on the website, a real Android phone, the emulator and real Windows, with stand-ins for the AI and the image store)
- [x] A photo taken with the phone's camera arrives in the note (the camera and the photo picker both open)
- [x] The real AI answers a sum and a text question, using the live key (`npm run ai` in `tests/`)
- [x] Windows' own Save window when exporting, and the DOC file opened in Word 2013. Fixed on the way: the window's title was an internal address, and pictures ran off the page in Word
- [x] The whole suite on real Windows

- [ ] Large photo, denied permission and lost connection are handled
- [ ] A drawing made on the phone opens correctly on Windows and the website
- [x] AI answers a sum and a text question; nothing is sent while offline
- [x] All four export types open correctly, including images and drawings

## Phase 6: Sharing

- [x] Share a note, page or whole section: private or public, view or edit, allow clone
- [x] Add or remove people by username
- [x] Request access, approve, deny, pending count
- [x] Shared with me: open, edit if allowed, clone, add pages in a shared section
- [x] Share links use the website address, not the app's internal one
- [ ] Tapping a share link opens the app if installed, otherwise the website

**Test gate 6** (two test users. 28 December 2026: passes on the website, the server, real Windows and the Android emulator. Not yet run on the real phone. Links from other apps open the app by themselves only after the website carrying `assetlinks.json` is deployed)
- [x] View-only users can't edit, tested in the app and directly against the server
- [x] Edit users can edit and add pages; the owner sees them
- [x] Removing someone stops their access
- [x] Request, approve and deny all work from both sides
- [ ] Links open correctly from another app

## Phase 7: Offline storage and sync

- [x] Save notes, sections, pages, drawings and images on the device
- [x] The app opens from the device at once, without waiting for the server
- [x] A waiting list for offline changes, sent in order when internet returns
- [x] Server: a version number on every note and page, and a "what changed since last time" request
- [x] Server: remember deletions, so other devices remove them too
- [x] Safe retry: a repeated send never makes a duplicate
- [x] Offline search
- [x] Offline bar, waiting-changes count, last sync time, Sync now button
- [x] Signing out with unsent changes gives a warning, then clears this device's data
- [x] Two accounts on one device never see each other's notes

**Test gate 7**
- [x] In airplane mode: create, edit, reorder, delete, draw and add an image; restart the app; all still there
- [x] Back online: everything reaches the server once, in the right order
- [x] Internet cut in the middle of a sync: no loss and no duplicates
- [x] A change on Windows appears on Android, and the other way round
- [x] Session expired while offline: changes are kept and sent after signing in
- [ ] **Backup of the live database, your OK, then deploy the server change.** Deploy the server before giving anyone an app with Phase 7: against the old server it shows NOT SYNCED and sends nothing

## Phase 8: Git-style conflicts

A conflict happens when the same note changed in two places before syncing.

- [x] The server refuses to overwrite a newer version and returns it
- [x] Conflict screen with **This device** and **Online**: removed text in red, added text in green
- [x] Buttons: **Keep mine**, **Keep online**, **Keep both**
- [x] **Choose part by part**: accept mine or online for each changed paragraph, then preview and save
- [x] Changes in different paragraphs are pre-selected together; you still confirm
- [x] Title, drawing, and edited-here-but-deleted-there conflicts. Written here but deleted there: kept as a new note. Deleted here but written there: it comes back, with a message
- [x] Phone: versions stacked. PC: side by side
- [x] Conflicts wait in a list; other notes keep syncing
- [x] The version you didn't choose is kept for 30 days, on the device where the choice was made (Home, OLDER VERSIONS)

**Test gate 8** (28 December 2026: passes on the Android emulator and real Windows, with the test server acting as the other device)
- [x] Edit the same note on Android and Windows offline, reconnect, and try every button
- [x] The final text is identical on both apps and the website
- [x] Edit against delete, and three devices, lose nothing
- [x] A new conflict during conflict solving is handled

## Phase 9: Vault with fingerprint fix

**Likely reasons the fingerprint struggles now** (from the code; to be confirmed on your phone):
- Sign-in fingerprint and Vault fingerprint are two separate setups. Setting up one doesn't set up the other.
- The Vault one needs a browser feature (PRF) that some phones and browsers don't support.
- The website remembers "this device has a fingerprint" in browser storage. If that is cleared, it asks for the master password again.

**Fix:** the app uses Android's own secure key storage instead of the browser feature.

- [ ] Reproduce the problem on your phone and write down the exact cause
- [ ] First time on a phone: authenticator code + master password once, then turn on fingerprint
- [ ] After that: open the Vault with **fingerprint only**
- [ ] Reveal, copy and delete also use the fingerprint
- [ ] The phone's PIN does not open the Vault. The master password is the backup
- [ ] If fingerprints on the phone change, ask for the master password once and set up again
- [ ] Server: accept the app's fingerprint-protected key as proof
- [ ] Windows: authenticator code + master password, or QR approved by the phone; QR scanner in the app
- [ ] Items: Login, Card/Bank, Wi-Fi/Device, API key/Secure note, custom categories, favourites
- [ ] Password generator, history, strength, health page, breach check
- [ ] Vault sharing with safety code, trash (30 days), auto-lock, clipboard clearing
- [ ] Import, encrypted backup, CSV export, recovery key save (printing needs an app version)
- [ ] Offline Vault and its existing conflict screen
- [ ] Block screenshots and app-switcher previews of the Vault on Android

**Test gate 9**
- [ ] Fingerprint opens the Vault 20 times in a row on a real phone, including after a restart and offline
- [ ] Cancelled, wrong, too many tries, and changed fingerprints all have a way forward
- [ ] An item made on the website opens in the app, and the other way round
- [ ] The server and the logs never receive a readable password
- [ ] A security review of the Vault changes, with serious findings fixed
- [ ] **Your OK, then deploy the server change**

## Phase 10: Full test and team release

- [ ] Run every test gate again on the final versions
- [ ] Test updating from an older version without losing notes or waiting changes
- [ ] Accessibility, speed and battery check
- [ ] Signed APK for Android; Windows installer (Windows may show an "unknown publisher" warning without a paid certificate)
- [ ] Keep the Android signing key safe, with a backup held by you
- [ ] Short install guide for the team

**Test gate 10**
- [ ] Clean install on a real phone and another PC
- [ ] Two or more teammates use it for a week with no lost notes

## Phase 11: Play Store (later)

- [ ] Check Google's current rules at that time
- [ ] Developer account (yours to create and pay for)
- [ ] Privacy policy and data safety form
- [ ] Delete account, in the app and on the website (doesn't exist today)
- [ ] Server plan that doesn't sleep
- [ ] Store text, screenshots, test track, then release

**Test gate 11**
- [ ] The Play test version installs and passes the main tests
- [ ] Deleting an account really removes its data

---

## Problems found in the current site

| Problem | Fixed in |
|---|---|
| Opening a note changes its date | Phase 4 |
| Typing in the last second before leaving can be lost | Phase 4 |
| Two people saving the same note: the last one silently wins | Phase 8 for the apps. Still so on the website, and when editing someone else's shared note |
| Slow first load; the free server sleeps when idle | Phase 7 for notes, Phase 11 for the server |
| Vault fingerprint is unreliable | Phase 9 |
| The code boxes may not work with Android keyboards | Fixed in Phase 2 |
| An authenticator code sent just as it expires is refused | Phase 3 |
| No way to delete an account | Phase 11 |

## How to run the tests

```
npm run build --prefix client        build the website
npm run build:app --prefix client    build the app pages (Windows)
sh tests/build-android.sh            build the Android test app, which talks to the test server only
cd tests
npm test                             server, Windows app and Android app (needs the emulator; never uses a plugged-in phone)
PHONE=<serial> npm run phone         notes and fingerprint checks on your own phone; installs the test app, then removes it
npm run screens                      open every website screen and retake the reference pictures
npm run screens -- windows           the same in the Windows app, compared with the reference pictures
npm run screens -- windows phone     only one size, so two runs can go side by side
npm run screens -- android           the same in the Android app
npm run server                       test server for trying things by hand
```

To make the apps for real use (they talk to the live website):

```
cd desktop && npm run installer                                    desktop/dist/Notespace-Setup-<version>.exe
cd client && npm run build:app && npx cap sync android && cd android && ./gradlew assembleDebug
```

## Later ideas

New features you want to add go here, so they don't delay the first version.
