import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

// Needs a built website first: npm run build --prefix client
const desktop = fileURLToPath(new URL('../desktop/', import.meta.url));
let app, browser, page, profile;
before(async () => {
  profile = await mkdtemp(join(tmpdir(), 'ns-desktop-'));
  // Playwright's own Electron launcher fails with this Electron version, so connect over the debugging port
  app = spawn(createRequire(desktop + 'package.json')('electron'), [desktop, `--user-data-dir=${profile}`, '--remote-debugging-port=0']);
  const url = await new Promise((resolve, reject) => {
    app.stderr.on('data', d => { const m = String(d).match(/ws:\/\/\S+/); if (m) resolve(m[0]); });
    app.on('exit', code => reject(new Error(`The app closed with code ${code}`)));
  });
  browser = await chromium.connectOverCDP(url);
  const [context] = browser.contexts();
  page = context.pages()[0] ?? await context.waitForEvent('page');
});
after(async () => {
  await browser?.close();
  if (app && app.exitCode === null) { app.kill(); await new Promise(r => app.once('exit', r)); }
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
});

test('opens on the sign-in screen from the bundled files', async () => {
  await page.getByText('Enter your username to continue').waitFor({ timeout: 20000 });
  assert.equal(new URL(page.url()).protocol, 'app:');
  await page.screenshot({ path: fileURLToPath(new URL('./output/windows-app.png', import.meta.url)) });
});
test('a deep page reloads, and encryption and storage are available', async () => {
  await page.goto('app://notespace/simple/abc');
  await page.getByText('Notespace').first().waitFor();
  assert.ok(await page.evaluate(() => isSecureContext && !!crypto.subtle && !!indexedDB));
});
test('files outside the app cannot be read, and the page has no Node access', async () => {
  const body = await page.evaluate(() => fetch('/..%5C..%5Cdesktop%5Cpackage.json').then(r => r.text()));
  assert.ok(!body.includes('notespace-desktop'));
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
});
test('cannot navigate away to another website', async () => {
  await page.evaluate(() => { location.href = 'https://example.com/'; });
  await page.waitForTimeout(500);
  assert.ok(page.url().startsWith('app://notespace/'));
});
