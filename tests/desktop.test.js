import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openWindows, registerSignOutSignIn, signIn } from './apps.js';
import { mediaTests } from './media.js';
import { notesTests } from './notes.js';
import { sharingTests } from './sharing.js';
import { doc, register, startServer } from './testServer.js';

// Needs the built app pages first: npm run build:app --prefix client
let server, user, app, page, note, section;
const until = async (check, what) => { for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(what); };
const reopen = async () => {
  await app.close({ keepProfile: true });
  app = await openWindows(`http://localhost:${server.port}`, { profile: app.profile });
  page = app.page;
};
before(async () => {
  server = await startServer();
  user = await register(server, 'desktopUser');
  note = (await user.post('/notes', { title: 'From the server' })).data;
  section = (await user.post('/sections', { title: 'Book' })).data;
  app = await openWindows(`http://localhost:${server.port}`);
  page = app.page;
});
after(async () => { await app?.close({ keepProfile: false }); await server?.stop(); });

test('opens on the sign-in screen from the bundled files', async () => {
  await page.getByText('Enter your username to continue').waitFor({ timeout: 20000 });
  assert.equal(new URL(page.url()).protocol, 'app:');
  await page.screenshot({ path: fileURLToPath(new URL('./output/windows-app.png', import.meta.url)) });
});
test('the website fonts come with the app', async () => {
  const outside = [];
  page.on('request', r => { if (/^https?:/.test(r.url())) outside.push(r.url()); });
  await page.reload();
  await page.getByText('Enter your username to continue').waitFor();
  assert.ok(await page.evaluate(async () => {
    await document.fonts.ready;
    return ['Space Grotesk', 'JetBrains Mono'].every(f => [...document.fonts].some(x => x.family.includes(f) && x.status === 'loaded'));
  }));
  assert.deepEqual(outside, []);
});
test('signs up, refuses wrong and used codes, signs out and in again', () => registerSignOutSignIn(page, app.home, server, 'newDesktop'));
test('signs in with a code; the page never sees the cookie; the sign-in survives a restart', async () => {
  await signIn(page, app.home, server, user);
  await page.goto('app://notespace/simple');
  await page.getByText('From the server').waitFor();
  assert.equal(await page.evaluate(() => document.cookie), '');
  await reopen();
  await page.getByText('Simple Mode').waitFor();
});
notesTests(() => ({ page, home: app.home, user }), { app: true });
mediaTests(() => ({ page, home: app.home, user, server }), {
  app: true,
  exported: async press => {
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), press()]);
    return { name: file.suggestedFilename(), body: await readFile(await file.path()) };
  },
});
test('typing and closing the window at once keeps the text', async () => {
  const n = (await user.post('/notes', { title: 'Closing', content: doc('start') })).data;
  await page.goto(`app://notespace/simple/${n._id}`);
  await page.locator('.tiptap').click();
  await page.keyboard.insertText('unsaved ');
  await reopen();
  await until(async () => /unsaved/.test((await user.get(`/notes/${n._id}`)).data.searchText), 'The text was lost');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('app://notespace/');
  await page.getByText('Simple Mode').waitFor();
});
// The built pages carry the live address in share links; a click on a link of the server in use opens in the app
sharingTests(() => ({ page, home: app.home, user, server }), { app: true, site: 'https://psnnotes.vercel.app' });
test('a share link clicked in a note opens inside the app, after the note is saved', async () => {
  const target = (await user.post('/notes', { title: 'Link target', content: doc('found me') })).data;
  const href = `http://localhost:${server.port}/shared/note/${target._id}`;
  const n = (await user.post('/notes', { title: 'Has a link', content: doc({ type: 'paragraph', content: [{ type: 'text', text: 'open this', marks: [{ type: 'link', attrs: { href } }] }] }) })).data;
  await page.goto(`app://notespace/simple/${n._id}`);
  await page.getByPlaceholder('Title').fill('Saved first');
  await page.evaluate(url => { window.open(url); }, href);
  await page.locator('.tiptap', { hasText: 'found me' }).waitFor(); // the owner's link goes to the note itself
  await until(async () => (await user.get(`/notes/${n._id}`)).data.title === 'Saved first', 'The title was lost');
});
test('drawing and closing the window at once keeps the drawing', async () => {
  const d = (await user.post('/drawings', {})).data;
  const n = (await user.post('/notes', { title: 'Closing drawing', content: doc({ type: 'drawingBlock', attrs: { drawingId: d._id } }) })).data;
  await page.goto(`app://notespace/simple/${n._id}`);
  await page.getByTitle('Edit drawing').click();
  await page.locator('.excalidraw canvas.interactive').waitFor();
  await page.waitForTimeout(500);
  await page.locator('.excalidraw [data-testid="toolbar-rectangle"]').first().click({ force: true });
  await page.mouse.move(300, 300); await page.mouse.down(); await page.mouse.move(400, 400, { steps: 3 }); await page.mouse.up();
  await page.locator('.excalidraw .undo-button-container button:not([disabled])').first().waitFor(); // something is drawn
  await reopen();
  await until(async () => (await user.get(`/drawings/${d._id}`)).data.sceneData?.elements?.length === 1, 'The drawing was lost');
  await until(async () => (await user.get(`/notes/${n._id}`)).data.content.content[0].attrs.exportUrl, 'The note has no preview');
  await page.setViewportSize({ width: 1280, height: 800 });
});
test('the theme is remembered after a restart', async () => {
  const theme = () => page.evaluate(() => document.documentElement.getAttribute('data-theme') || document.documentElement.className);
  const first = await theme();
  await page.getByRole('button', { name: /theme|light|dark/i }).first().click();
  const second = await theme();
  assert.notEqual(first, second);
  await reopen();
  await page.getByText('Simple Mode').waitFor();
  assert.equal(await theme(), second);
});
test('the window size is saved on closing and used on opening', async () => {
  const file = join(app.profile, 'window.json');
  await app.close({ keepProfile: true });
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.ok(saved.bounds.width >= 360);
  await writeFile(file, JSON.stringify({ ...saved, maximized: false, bounds: { x: 60, y: 40, width: 900, height: 700 } }));
  app = await openWindows(`http://localhost:${server.port}`, { profile: app.profile });
  page = app.page;
  await page.getByText('Simple Mode').waitFor();
  assert.deepEqual(await page.evaluate(() => [outerWidth, outerHeight]), [900, 700]);
});
test('Ctrl+K goes to search', async () => {
  await page.goto(`app://notespace/sections/${section._id}`);
  await page.getByPlaceholder(/Search all notes/).waitFor();
  await page.keyboard.press('Control+k');
  await page.keyboard.type('server');
  await page.getByRole('button', { name: /From the server/ }).click();
  await page.waitForURL(`**/simple/${note._id}`);
});
test('a deep page reloads, and encryption and storage are available', async () => {
  await page.goto(`app://notespace/simple/${note._id}`);
  await page.reload();
  await page.locator('.tiptap').waitFor();
  assert.ok(await page.evaluate(() => isSecureContext && !!crypto.subtle && !!indexedDB));
});
test('the PC is listed, and another device can be signed out', async () => {
  await page.goto('app://notespace/');
  await page.getByRole('button', { name: 'Lock & devices' }).click();
  await page.getByText(/^Windows app on /).waitFor();
  await page.getByText('This device').waitFor();
  await page.getByRole('button', { name: 'Remove Browser' }).click();
  await page.getByRole('button', { name: 'Yes, remove Browser' }).click();
  await page.getByText('Browser', { exact: true }).waitFor({ state: 'detached' });
  assert.equal((await user.get('/notes')).status, 401);
});
test('a PIN is set, asked for after a restart, and hides everything until then', async () => {
  const type = async (label, pin) => { await page.getByLabel(label, { exact: true }).fill(pin); };
  await page.getByRole('button', { name: 'Set a PIN' }).click();
  await type('New PIN', '246810');
  await type('New PIN again', '135790');
  await page.getByText('not the same').waitFor();
  await type('New PIN', '246810');
  await type('New PIN again', '246810');
  await page.getByRole('button', { name: 'Change PIN' }).waitFor();
  await reopen();
  await page.getByText('Notespace is locked').waitFor();
  await page.screenshot({ path: 'output/windows-lock.png' });
  assert.equal(await page.getByText('Simple Mode').count(), 0);
  assert.equal(await page.evaluate(() => fetch('/api/notes').then(r => r.status)), 423);
  await type('PIN', '111111');
  await page.getByText('Wrong PIN').waitFor();
  await type('PIN', '246810');
  await page.getByText('Simple Mode').waitFor();
});
test('locking keeps the open page, and a forgotten PIN signs out', async () => {
  await page.goto(`app://notespace/simple/${note._id}`);
  await page.locator('.tiptap').click();
  await page.keyboard.type('half typed');
  await page.evaluate(async () => { await fetch('/device/lock/now', { method: 'POST', body: '{}' }); dispatchEvent(new Event('app:lock')); });
  await page.getByText('Notespace is locked').waitFor();
  assert.equal(await page.getByText('half typed').isVisible(), false);
  await page.getByLabel('PIN', { exact: true }).fill('246810');
  await page.getByText('half typed').waitFor();
  await reopen();
  await page.getByRole('button', { name: 'Forgot PIN?' }).click();
  await page.getByRole('button', { name: 'Sign out on this PC' }).click();
  await page.getByText('Enter your username').waitFor();
  assert.equal(await page.evaluate(() => fetch('/api/notes').then(r => r.status)), 401);
  await signIn(page, app.home, server, user);
});
test('files outside the app cannot be read, and the page has no Node access', async () => {
  const body = await page.evaluate(() => fetch('/..%5C..%5Cdesktop%5Cpackage.json').then(r => r.text()));
  assert.ok(!body.includes('notespace-desktop'));
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
});
test('cannot navigate away to another website', async () => {
  // An address no browser opens, so the test does not pop up a real browser window
  await page.evaluate(() => { location.href = 'data:text/html,outside'; });
  await page.waitForTimeout(500);
  assert.ok(page.url().startsWith('app://notespace/'));
});
