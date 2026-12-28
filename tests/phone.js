// `PHONE=<serial from adb devices> npm run phone`: the Phase 4 checks and the fingerprint lock on a real, plugged-in phone.
// Safe for a personal phone: it only installs, uses and removes the test app. android.test.js is for the emulator only,
// because it changes the screen PIN, screen size and airplane mode.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { _android } from 'playwright';
import { APP, signIn } from './apps.js';
import { mediaTests } from './media.js';
import { notesTests } from './notes.js';
import { sharingTests } from './sharing.js';
import { doc, register, startServer } from './testServer.js';

const serial = process.env.PHONE;
const exe = join(process.env.ANDROID_HOME, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const adb = async (...args) => (await promisify(execFile)(exe, ['-s', serial, ...args])).stdout;
const HOME = 'https://localhost';
let server, user, device, page, awake, installed = false;

const open = async () => {
  await adb('shell', `am start -W -n ${APP}/.MainActivity`);
  page = await (await device.webView({ pkg: APP }, { timeout: 30000 })).page();
  page.setDefaultTimeout(10000);
};
const unlock = async why => {
  await page.getByText(/Notespace is locked|Simple Mode|Enter your username/).first().waitFor();
  if (!await page.getByText('Notespace is locked').count()) return false;
  console.log(`>>> TOUCH THE FINGERPRINT SENSOR (${why})`);
  await page.getByText('Notespace is locked').waitFor({ state: 'detached', timeout: 90000 });
  return true;
};
const restart = async () => { await adb('shell', `am force-stop ${APP}`); await open(); };

before(async () => {
  assert.ok(serial, 'Set PHONE to the serial from `adb devices`');
  assert.ok(!(await adb('shell', 'pm', 'list', 'packages', APP)).includes(APP), 'Notespace is already on this phone. Remove it yourself first: this test would delete its data');
  // Behind the lock screen the app draws nothing, so every step would fail
  const locked = async () => !/mWakefulness=Awake/.test(await adb('shell', 'dumpsys power | grep mWakefulness=')) || /mIsShowing=true/.test(await adb('shell', 'dumpsys window | grep mIsShowing= || true'));
  const unlocked = async () => {
    if (await locked()) console.log('>>> UNLOCK THE PHONE');
    for (let i = 0; await locked(); i++) { assert.ok(i < 900, 'The phone stayed locked'); await new Promise(r => setTimeout(r, 1000)); }
  };
  await unlocked();
  // Counts as a touch, so the screen does not turn off halfway; no phone setting is changed
  awake = setInterval(() => adb('shell', 'input keyevent KEYCODE_WAKEUP').catch(() => {}), 8000);
  server = await startServer();
  user = await register(server, 'phoneUser');
  console.log('>>> If the phone asks, allow the installation');
  await adb('install', fileURLToPath(new URL('./output/notespace-test.apk', import.meta.url)));
  installed = true;
  await unlocked();
  await adb('reverse', 'tcp:5000', `tcp:${server.port}`);
  device = (await _android.devices()).find(d => d.serial() === serial);
  await open();
  await signIn(page, HOME, server, user);
});
after(async () => {
  clearInterval(awake);
  await device?.close();
  if (installed) { await adb('uninstall', APP); await adb('reverse', '--remove', 'tcp:5000').catch(() => {}); } // it may be gone already
  await server?.stop();
});

notesTests(() => ({ page, home: HOME, user }), { phone: true });

// The file that went to the share sheet, read from the test app's own folder; then Back closes the sheet
const exported = async (press, format) => {
  await press();
  for (let i = 0; i < 60; i++) {
    const name = (await adb('shell', `run-as ${APP} ls cache/export 2>/dev/null || true`)).trim();
    const sheet = /chooser|resolver/i.test(await adb('shell', 'dumpsys window | grep mCurrentFocus || true'));
    if (name.endsWith(`.${format}`) && sheet) {
      const { stdout: body } = await promisify(execFile)(exe, ['-s', serial, 'exec-out', `run-as ${APP} cat 'cache/export/${name}'`], { encoding: 'buffer', maxBuffer: 50e6 });
      await adb('shell', 'input keyevent 4');
      await page.waitForTimeout(700);
      return { name, body };
    }
    await new Promise(r => setTimeout(r, 300));
  }
  assert.fail(`The share sheet did not open for ${format}`);
};
mediaTests(() => ({ page, home: HOME, user, server }), { phone: true, app: true, exported });

test('typing and leaving the app at once keeps the text', async () => {
  const n = (await user.post('/notes', { title: 'Closing', content: doc('start') })).data;
  await page.goto(`${HOME}/simple/${n._id}`);
  await page.locator('.tiptap').click();
  await page.keyboard.insertText('unsaved ');
  await adb('shell', 'input keyevent 3'); // Home
  await new Promise(r => setTimeout(r, 1500));
  assert.match((await user.get(`/notes/${n._id}`)).data.searchText, /unsaved/);
});

sharingTests(() => ({ page, home: HOME, user, server }), { phone: true, app: true, site: 'http://localhost:5000' });

test('a share link from another app opens the note, with the app open or closed', async () => {
  const n = (await user.post('/notes', { title: 'Linked', content: doc('found me') })).data;
  const view = () => adb('shell', `am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d https://psnnotes.vercel.app/shared/note/${n._id} ${APP}`);
  await page.goto(`${HOME}/`);
  await page.getByText('Simple Mode').waitFor();
  await view();
  await page.locator('.tiptap', { hasText: 'found me' }).waitFor();
  await adb('shell', `am force-stop ${APP}`);
  await view();
  page = await (await device.webView({ pkg: APP }, { timeout: 30000 })).page();
  page.setDefaultTimeout(10000);
  await page.locator('.tiptap', { hasText: 'found me' }).waitFor();
});

test('Image opens the photo picker and the camera, and a photo taken arrives in the note', async () => {
  const n = (await user.post('/notes', { title: 'Camera', content: doc('start') })).data;
  await page.goto(`${HOME}/simple/${n._id}`);
  const inFront = async () => (await adb('shell', 'dumpsys window | grep mCurrentFocus || true')).trim();
  const until = async (check, what, seconds = 10) => {
    for (let i = 0; i < seconds * 2; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 500)); }
    assert.fail(`${what}. In front: ${await inFront()}`);
  };
  const choose = async item => { await page.getByRole('button', { name: 'Image', exact: true }).click(); await page.getByRole('menuitem', { name: item }).click(); };
  const away = async () => { const w = await inFront(); return w.includes('Window{') && !w.includes(APP); };
  const home = async () => (await inFront()).includes(APP);
  for (const item of ['Choose a photo', 'Take a photo']) {
    await choose(item);
    await until(away, `${item} opened nothing`);
    console.log(`${item} opens ${await inFront()}`);
    await new Promise(r => setTimeout(r, 1500));
    // One Back only: a second one, pressed while the camera is still closing, would leave Notespace itself
    await adb('shell', 'input keyevent 4');
    await until(home, `Back did not leave: ${item}`);
  }
  assert.equal(await page.locator('.image-block-wrapper').count(), 0, 'Cancelling added a picture');
  await choose('Take a photo');
  await until(away, 'The camera did not open again');
  await new Promise(r => setTimeout(r, 2500));
  await adb('shell', 'input keyevent 27'); // the shutter
  await new Promise(r => setTimeout(r, 4000));
  // The "use this photo" button differs per phone, so look for it by name
  const nodes = (await adb('exec-out', 'uiautomator dump /dev/tty || true')).match(/<node [^>]*>/g) || [];
  const names = nodes.map(x => ({ name: ['resource-id', 'content-desc', 'text'].map(k => x.match(` ${k}="([^"]*)"`)?.[1].replace(/^.*:id\//, '')).join(' ').trim(), box: x.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)?.slice(1).map(Number) }));
  const yes = names.find(x => /\b(ok|done|confirm|accept|use photo)\b|btn_done|done_button|_ok|_confirm/i.test(x.name));
  if (yes) await adb('shell', `input tap ${(yes.box[0] + yes.box[2]) >> 1} ${(yes.box[1] + yes.box[3]) >> 1}`);
  else console.log(`>>> TAKE A PHOTO if needed, then tap OK or the tick. Buttons seen: ${names.map(x => x.name).filter(Boolean).join(' | ')}`);
  await until(() => page.locator('.image-block-wrapper').count(), 'No photo arrived', 120);
  console.log(`The photo was sent with ${server.uploads.at(-1)} bytes`);
  assert.ok(server.uploads.at(-1) > 20000 && server.uploads.at(-1) < 10e6);
});

test('after a restart the app is locked, shows nothing, and the fingerprint opens it', async () => {
  await restart();
  await page.getByText('Notespace is locked').waitFor();
  assert.equal(await page.getByText('Simple Mode').count(), 0);
  assert.ok(await unlock('opens the app'));
  await page.getByText('Simple Mode').waitFor();
});
