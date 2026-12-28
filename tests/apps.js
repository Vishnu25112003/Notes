// Starts the real apps for the tests and hands back their page
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _android, chromium } from 'playwright';
import { totp } from './testServer.js';

const desktop = fileURLToPath(new URL('../desktop/', import.meta.url));
export const APP = 'com.notespace.app';
// The tests change screen size, rotation and airplane mode, so they only ever use the emulator, never a plugged-in phone
const SERIAL = 'emulator-5554';
// Our own adb service: other programs restart the shared one, and this one ignores USB devices
const PORT = 5038;
// Only build-android.sh makes this one; the normal build talks to the live website, so tests never install it
const apk = fileURLToPath(new URL('./output/notespace-test.apk', import.meta.url));

export async function openWindows(site = 'http://localhost:1', { profile } = {}) {
  const ownProfile = !profile;
  profile ??= await mkdtemp(join(tmpdir(), 'ns-desktop-'));
  const env = { ...process.env, NOTESPACE_SITE: site };
  delete env.ELECTRON_FORCE_IS_PACKAGED; // some terminals set it, and a packaged app talks to the live website
  // Playwright's own Electron launcher fails with this Electron version, so connect over the debugging port
  const app = spawn(createRequire(desktop + 'package.json')('electron'), [desktop, `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--force-device-scale-factor=1'], { env });
  const url = await new Promise((resolve, reject) => {
    app.stderr.on('data', d => { const m = String(d).match(/ws:\/\/\S+/); if (m) resolve(m[0]); });
    app.on('exit', code => reject(new Error(`The app closed with code ${code}`)));
  });
  const browser = await chromium.connectOverCDP(url);
  const [context] = browser.contexts();
  // The first page object can be replaced while the window is still opening
  let page;
  for (let i = 0; !page && i < 100; i++) {
    page = context.pages().find(p => p.url().startsWith('app:'));
    if (!page) await new Promise(r => setTimeout(r, 100));
  }
  await page.waitForLoadState();
  let cdp;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  return {
    page, home: 'app://notespace', profile,
    // Phone size also gets touch and hidden scrollbars, like the phone pictures of the website
    async resize({ width, height }) {
      const phone = width < 600;
      cdp ??= await context.newCDPSession(page);
      await page.setViewportSize({ width, height });
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: phone });
      await cdp.send('Emulation.setScrollbarsHidden', { hidden: true });
    },
    async close({ keepProfile = !ownProfile } = {}) {
      const gone = app.exitCode === null && new Promise(r => app.once('exit', r));
      // Without /F this presses the window's X, so the app saves its state like it does for a person
      if (gone) process.platform === 'win32' ? spawn('taskkill', ['/PID', app.pid]) : app.kill();
      if (gone && !await Promise.race([gone.then(() => true), new Promise(r => setTimeout(r, 5000))])) { app.kill(); await gone; }
      await browser.close().catch(() => {});
      if (!keepProfile) await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

// `serverPort`: the test server on this PC, reachable from the device as localhost:5000
export async function openAndroid(serverPort, { install = true } = {}) {
  await adb('--one-device', 'no-usb-device', 'start-server');
  let device;
  for (let i = 0; !device && i < 20; i++) { // a fresh service needs a moment to find the emulator
    if (i) await new Promise(r => setTimeout(r, 500));
    // A service left from an earlier run doesn't notice an emulator started after it
    if (i === 4) { await adb('kill-server'); await adb('--one-device', 'no-usb-device', 'start-server'); }
    device = (await _android.devices({ port: PORT })).find(d => d.serial() === SERIAL);
  }
  if (!device) throw new Error(`${SERIAL} is not running`);
  if (install) { await device.shell(`pm uninstall ${APP}`); await device.installApk(apk); }
  if (serverPort) await adb('reverse', 'tcp:5000', `tcp:${serverPort}`);
  await device.shell(`am force-stop ${APP}`);
  await device.shell(`am start -W -n ${APP}/.MainActivity`);
  const page = await (await device.webView({ pkg: APP }, { timeout: 60000 })).page();
  return {
    device, page, home: 'https://localhost',
    screenshot: path => device.screenshot({ path }),
    close: () => device.close(),
  };
}

// Signs in through the screen, like a person
export async function signIn(page, home, server, user) {
  await page.goto(`${home}/`);
  await page.evaluate(() => localStorage.setItem('ns_pin_offered', '1')); // the lock tests cover that window
  await page.getByText(/Enter your username|Simple Mode/).first().waitFor();
  if (await page.getByText('Simple Mode').count()) return;
  await page.fill('input', user.username);
  await page.getByRole('button', { name: /Continue/ }).click();
  await page.getByText('Authenticator Code').waitFor();
  await server.allowCodeReuse(user.username);
  // The server refuses a code the moment its 30 seconds are over, so don't start with one about to expire
  const left = 30000 - Date.now() % 30000;
  if (left < 4000) await page.waitForTimeout(left + 200);
  await page.locator('input').first().focus();
  await page.keyboard.insertText(await totp(user.secret)); // arrives as text without key presses, like from a phone keyboard
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.getByText('Simple Mode').waitFor().catch(async () => { throw new Error(`Sign-in did not finish. The screen says: ${await page.innerText('body')}`); });
}

// Signs up through the screen, then checks wrong and reused codes on the way back in. Starts and ends signed out.
export async function registerSignOutSignIn(page, home, server, username) {
  const send = async (code, button) => { await page.getByLabel('6-digit code').fill(code); await page.getByRole('button', { name: button }).click(); };
  await page.goto(`${home}/auth`);
  await page.fill('input', username);
  await page.getByRole('button', { name: /Continue/ }).click();
  const secret = (await page.getByText(/^[A-Z2-7]{32}$/).innerText()).trim();
  const code = await totp(secret);
  await send(code, /Confirm/);
  await page.waitForURL(`${home}/`);
  await page.evaluate(() => localStorage.setItem('ns_pin_offered', '1'));
  await page.reload();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByText('Enter your username').waitFor();
  await page.fill('input', username);
  await page.getByRole('button', { name: /Continue/ }).click();
  await send(code, 'Sign In'); // already used at sign-up
  await page.getByText('Invalid TOTP code').waitFor();
  await send(String((Number(code) + 1) % 1e6).padStart(6, '0'), 'Sign In');
  await page.getByText('Invalid TOTP code').waitFor();
  await page.getByRole('button', { name: /Different user/ }).click();
  await signIn(page, home, server, { username, secret });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByText('Enter your username').waitFor();
}

export function adb(...args) {
  const exe = join(process.env.ANDROID_HOME || join(process.env.LOCALAPPDATA, 'Android/Sdk'), 'platform-tools/adb.exe');
  return new Promise((resolve, reject) => {
    const p = spawn(exe, ['-P', PORT, '-s', SERIAL, ...args]); let out = '';
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
    p.on('exit', code => (code ? reject(new Error(out)) : resolve(out)));
  });
}
