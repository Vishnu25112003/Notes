import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { signIn } from './apps.js';
import { readFile } from 'node:fs/promises';
import { mediaTests } from './media.js';
import { notesTests } from './notes.js';
import { sharingTests } from './sharing.js';
import { doc, ORIGIN, register, startServer } from './testServer.js';

// Needs the built website first: npm run build --prefix client
let server, web, browser, notes;
before(async () => {
  server = await startServer({ port: 5000 }); // vite preview sends /api here
  web = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', '4173', '--strictPort'], { cwd: fileURLToPath(new URL('../client/', import.meta.url)), stdio: 'ignore' });
  for (let i = 0; i < 100 && !(await fetch(ORIGIN).then(r => r.ok, () => false)); i++) await new Promise(r => setTimeout(r, 200));
  browser = await chromium.launch();
  const user = await register(server, 'notesPerson');
  const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
  page.setDefaultTimeout(5000);
  await signIn(page, ORIGIN, server, user);
  notes = { page, home: ORIGIN, user, server };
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

notesTests(() => notes);
mediaTests(() => notes, {
  exported: async press => {
    const [file] = await Promise.all([notes.page.waitForEvent('download', { timeout: 30000 }), press()]);
    return { name: file.suggestedFilename(), body: await readFile(await file.path()) };
  },
});

sharingTests(() => notes, { site: ORIGIN });

test('closing the tab with unsaved text asks first, and saves meanwhile', async () => {
  const { page, home, user } = notes;
  const n = (await user.post('/notes', { title: 'Closing', content: doc('start') })).data;
  await page.goto(`${home}/simple/${n._id}`);
  await page.locator('.tiptap').click();
  await page.keyboard.insertText('unsaved ');
  const asked = page.waitForEvent('dialog');
  page.close({ runBeforeUnload: true });
  const dialog = await asked;
  assert.equal(dialog.type(), 'beforeunload');
  await dialog.dismiss();
  await page.getByText(/^SAVED/).waitFor();
  assert.match((await user.get(`/notes/${n._id}`)).data.searchText, /unsaved/);
});

test('a note shared with you: opening changes no date, leaving saves, and a lost connection keeps the text', async () => {
  const { page, home } = notes;
  const owner = await register(server, 'noteOwner');
  const n = (await owner.post('/notes', { title: 'Team note', content: doc('start') })).data;
  await owner.put(`/share/note/${n._id}/settings`, { permission: 'edit' });
  await owner.post(`/share/note/${n._id}/users`, { username: 'notesPerson' });
  const stored = async () => (await owner.get(`/notes/${n._id}`)).data;
  const before = (await stored()).updatedAt;
  await page.goto(`${home}/shared/note/${n._id}`);
  await page.locator('.tiptap').click();
  await page.waitForTimeout(1100);
  assert.equal((await stored()).updatedAt, before);
  await page.route('**/api/share/**', route => route.abort());
  await page.keyboard.insertText('offline ');
  await page.getByRole('alert').getByText('NOT SAVED').waitFor();
  await page.unroute('**/api/share/**');
  await page.keyboard.insertText('team ');
  await page.getByRole('button', { name: 'SHARED' }).click();
  await page.getByText('Team note').click();
  await page.locator('.tiptap', { hasText: 'offline team' }).waitFor();
  assert.match((await stored()).searchText, /offline team/);
});
