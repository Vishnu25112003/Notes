import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { adb, openAndroid, registerSignOutSignIn, signIn } from './apps.js';
import { startConnection } from './connection.js';
import { conflictTests } from './conflicts.js';
import { mediaTests } from './media.js';
import { notesTests } from './notes.js';
import { offlineTests } from './offline.js';
import { sharingTests } from './sharing.js';
import { doc, register, startServer } from './testServer.js';

// Needs a running emulator or a phone with USB debugging, `adb start-server`, and the test app: ./build-android.sh
const HOME = 'https://localhost';
let link, server, user, app, page, device, note, section, sub;
const sh = cmd => adb('shell', cmd);
const back = async () => { await sh('input keyevent 4'); await page.waitForTimeout(500); };
const until = async (check, what) => {
  for (let i = 0; i < 40; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 250)); }
  await device.screenshot({ path: 'output/android-failed.png' });
  assert.fail(what);
};
// Average brightness (0-255) of the screen at a height given as a share of it
async function brightness(share) {
  const raw = await device.shell('screencap'); // 16-byte header, then RGBA
  const [w, h] = [raw.readUInt32LE(0), raw.readUInt32LE(4)];
  const row = 16 + Math.floor(h * share) * w * 4;
  let sum = 0;
  for (let x = 0; x < w / 5; x++) sum += raw[row + x * 4]; // the left part, clear of the white gesture bar
  return sum / (w / 5);
}
const restart = async () => {
  await app.close();
  app = await openAndroid(link.port, { install: false });
  ({ page, device } = app);
};

before(async () => {
  server = await startServer();
  user = await register(server, 'androidUser');
  note = (await user.post('/notes', { title: 'Phone note', content: doc(...Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`)) })).data;
  section = (await user.post('/sections', { title: 'Book' })).data;
  sub = (await user.post('/pages', { sectionId: section._id, title: 'A page with quite a long name', parentId: null })).data;
  link = await startConnection(server.port);
  app = await openAndroid(link.port);
  ({ page, device } = app);
});
after(async () => {
  if (app) {
    await sh('locksettings clear --old 1234').catch(() => {});
    await sh('cmd connectivity airplane-mode disable; wm size reset; wm density reset; settings put system user_rotation 0; settings put system accelerometer_rotation 1');
    await app.close();
  }
  link?.stop();
  await server?.stop();
});

test('opens on the sign-in screen from the bundled files, dark from edge to edge', async () => {
  await page.getByText('Enter your username to continue').waitFor({ timeout: 30000 });
  assert.equal(new URL(page.url()).origin, HOME);
  await page.evaluate(() => document.activeElement.blur()); // closes the light keyboard
  // The page can be ready while the screen is still blank, so check real pixels: status bar, page, bottom bar
  for (const y of [0.01, 0.2, 0.99]) await until(async () => await brightness(y) < 60, `Not dark at ${y}`);
  await device.screenshot({ path: fileURLToPath(new URL('./output/android-app.png', import.meta.url)) });
});
test('encryption and storage are available', async () => {
  assert.ok(await page.evaluate(() => isSecureContext && !!crypto.subtle && !!indexedDB));
});
test('signs up, refuses wrong and used codes, signs out and in again', () => registerSignOutSignIn(page, HOME, server, 'newPhone'));
test('signs in with a code, and stays signed in after a restart', async () => {
  await signIn(page, HOME, server, user);
  assert.equal(await page.evaluate(() => document.cookie), '');
  await restart();
  await page.getByText('Simple Mode').waitFor();
});
notesTests(() => ({ page, home: HOME, user }), { phone: true, app: true });
mediaTests(() => ({ page, home: HOME, user, server }), { phone: true, app: true });
sharingTests(() => ({ page, home: HOME, user, server }), { phone: true, app: true, site: 'http://localhost:5000' });
offlineTests(() => ({ page, home: HOME, user, server, link, reopen: restart }), { phone: true });
conflictTests(() => ({ page, home: HOME, user, link }));
test('typing and leaving the app at once keeps the text', async () => {
  const n = (await user.post('/notes', { title: 'Closing', content: doc('start') })).data;
  await page.goto(`${HOME}/simple/${n._id}`);
  await page.locator('.tiptap').click();
  await page.keyboard.insertText('unsaved ');
  await sh('input keyevent 3'); // Home
  await until(async () => /unsaved/.test((await user.get(`/notes/${n._id}`)).data.searchText), 'The text was not saved');
  await restart();
  await page.getByText('Simple Mode').waitFor();
});
test('light theme reaches the system bars and is remembered', async () => {
  await page.getByRole('button', { name: /theme|light|dark/i }).first().click();
  for (const y of [0.01, 0.99]) await until(async () => await brightness(y) > 200, `Not light at ${y}`);
  await restart();
  await page.getByText('Simple Mode').waitFor();
  for (const y of [0.01, 0.99]) await until(async () => await brightness(y) > 200, `Not light after a restart at ${y}`);
  await page.getByRole('button', { name: /theme|light|dark/i }).first().click();
});
test('Back closes a window first, then goes back, then leaves the app', async () => {
  await page.getByText('Simple Mode').click();
  await page.getByText('Phone note').click();
  await page.getByRole('button', { name: 'SHARE' }).click();
  await page.getByText('SHARE LINK').waitFor();
  await back();
  assert.equal(await page.getByText('SHARE LINK').count(), 0);
  assert.equal(new URL(page.url()).pathname, `/simple/${note._id}`);
  await back();
  assert.equal(new URL(page.url()).pathname, '/simple');
  await back();
  assert.equal(new URL(page.url()).pathname, '/');
  await back();
  await until(async () => !(await sh('dumpsys activity activities | grep -m1 topResumedActivity')).includes('notespace'), 'Back did not leave the app');
  await sh('am start -n com.notespace.app/.MainActivity');
  await page.getByText('Simple Mode').waitFor();
});
test('the keyboard does not cover the line being typed, and rotating keeps the page', async () => {
  await page.goto(`${HOME}/simple/${note._id}`);
  await page.getByText('Line 30', { exact: true }).scrollIntoViewIfNeeded();
  await page.getByText('Line 30', { exact: true }).click();
  await until(async () => (await sh('dumpsys input_method | grep -m1 mInputShown')).includes('true'), 'The keyboard did not open');
  await page.waitForTimeout(700);
  const visible = () => page.evaluate(() => { const r = getSelection().anchorNode.parentElement.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
  await until(visible, 'The keyboard covers the line');
  await sh('input text Typed');
  await page.getByText(/Typed/).waitFor();
  await sh('settings put system accelerometer_rotation 0; settings put system user_rotation 1');
  await until(() => page.evaluate(() => innerWidth > innerHeight || innerWidth > 600), 'The screen did not rotate');
  assert.ok(await page.getByText(/Typed/).count(), 'Rotating lost the page');
  await sh('settings put system user_rotation 0');
  await page.waitForTimeout(800);
});
test('nothing is cut off on a small phone, a large phone and a tablet', async () => {
  const bad = [];
  for (const [name, size, density] of [['small phone', '720x1280', 360], ['large phone', '1440x3120', 560], ['tablet', '1600x2560', 320]]) {
    await sh(`wm size ${size}; wm density ${density}`);
    await page.waitForTimeout(1500);
    for (const path of ['/', '/simple', `/simple/${note._id}`, '/sections', `/sections/${section._id}`, `/sections/${section._id}/pages/${sub._id}`, '/shared', '/vault']) {
      await page.goto(HOME + path);
      await page.waitForTimeout(600);
      const found = await page.evaluate(() => {
        const out = [];
        if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`page is ${document.documentElement.scrollWidth} wide`);
        for (const el of document.querySelectorAll('button, a, input')) {
          const r = el.getBoundingClientRect();
          if (!r.width || r.right <= innerWidth + 1 && r.left >= -1) continue;
          let p = el.parentElement;
          while (p && !/auto|scroll/.test(getComputedStyle(p).overflowX)) p = p.parentElement;
          if (!p || p === document.body || p === document.documentElement) out.push(`"${(el.innerText || el.ariaLabel || el.placeholder || '').slice(0, 30)}" ends at ${Math.round(r.right)}`);
        }
        return out.length ? { width: innerWidth, out } : null;
      });
      if (found) bad.push(`${name} (${found.width}) ${path.replace(/[a-f0-9]{24}/g, 'id')}: ${found.out.join('; ')}`);
    }
    await device.screenshot({ path: fileURLToPath(new URL(`./output/android-${name.replace(' ', '-')}.png`, import.meta.url)) });
  }
  await sh('wm size reset; wm density reset');
  assert.deepEqual(bad, []);
});
test('airplane mode: opens with the right fonts, keeps what is written, and sends it afterwards', async () => {
  const n = (await user.post('/notes', { title: 'Plane', content: doc('start') })).data;
  await page.goto(`${HOME}/simple/${n._id}`);
  await page.locator('.tiptap', { hasText: 'start' }).waitFor();
  await sh('cmd connectivity airplane-mode enable');
  link.mode = 'down'; // the USB connection of the tests goes on in airplane mode
  await page.locator('.tiptap').click();
  await page.keyboard.insertText('in the air ');
  await page.getByText('1 CHANGE WAITING').waitFor();
  await restart();
  await page.getByText(/Notespace/).first().waitFor();
  assert.ok(await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some(x => x.family.includes('Space Grotesk') && x.status === 'loaded');
  }));
  await page.goto(`${HOME}/simple/${n._id}`);
  await page.locator('.tiptap', { hasText: 'in the air' }).waitFor();
  link.mode = 'up';
  await sh('cmd connectivity airplane-mode disable');
  await until(async () => /in the air/.test((await user.get(`/notes/${n._id}`)).data.searchText), 'It was not sent after landing');
});
test('locks with the phone\'s own PIN after a restart, and cancelling keeps it locked', async () => {
  await sh('locksettings set-pin 1234');
  await restart();
  await page.getByText('Notespace is locked').waitFor();
  assert.equal(await page.getByText('Simple Mode').count(), 0);
  const asking = async () => (await sh('dumpsys activity activities | grep topResumedActivity || true')) + (await sh('dumpsys window | grep mCurrentFocus || true'));
  await until(async () => /Biometric|Credential|ConfirmDeviceCredential/i.test(await asking()), 'The phone did not ask for its PIN');
  await page.waitForTimeout(800);
  await device.screenshot({ path: 'output/android-lock.png' });
  await back();
  await page.getByText(/Not unlocked|cancel/i).waitFor({ timeout: 5000 }).catch(back); // the first Back may only close the keyboard
  assert.equal(await page.getByText('Simple Mode').count(), 0);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await until(async () => /Biometric|Credential/i.test(await asking()), 'The phone did not ask again');
  await page.waitForTimeout(800);
  await sh('input text 1234');
  await sh('input keyevent 66');
  await page.getByText('Simple Mode').waitFor({ timeout: 10000 });
});
