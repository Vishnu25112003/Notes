import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { signIn } from './apps.js';
import { ORIGIN, register, startServer } from './testServer.js';

// Needs the built website first: npm run build --prefix client
let server, web, browser;
before(async () => {
  server = await startServer({ port: 5000 }); // vite preview sends /api here
  web = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', '4173', '--strictPort'], { cwd: fileURLToPath(new URL('../client/', import.meta.url)), stdio: 'ignore' });
  for (let i = 0; i < 100 && !(await fetch(ORIGIN).then(r => r.ok, () => false)); i++) await new Promise(r => setTimeout(r, 200));
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); web?.kill(); await server?.stop(); });

test('the website signs in for 7 days, has no app lock, and lists its devices', async () => {
  const user = await register(server, 'webPerson');
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  await signIn(page, ORIGIN, server, user);
  const cookie = (await context.cookies()).find(c => c.name === 'ns_session');
  assert.ok(cookie.httpOnly);
  assert.ok(Math.abs((cookie.expires - Date.now() / 1000) / 86400 - 7) < 0.01);
  await page.getByRole('button', { name: '+ Add Device' }).click();
  await page.getByText('This device', { exact: true }).waitFor();
  assert.equal(await page.getByText('App lock').count(), 0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByText('Enter your username').waitFor();
});
