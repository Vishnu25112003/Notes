// Opens every screen and takes a picture of it.
//   npm run screens              the website, into reference/ (build it first: npm run build --prefix client)
//   npm run screens -- windows   the Windows app, compared with reference/ (first: npm run build:app --prefix client)
//   npm run screens -- windows phone    only one size, so phone and desktop can run side by side
//   npm run screens -- android   the Android app, pictures only (first: ./build-android.sh)
import { mkdir } from 'node:fs/promises';
import { compare } from './compare.js';
import { openAndroid, openWindows, signIn } from './apps.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { ORIGIN, doc, register, startServer, totp } from './testServer.js';

const TARGET = process.argv[2] || 'web';
const REFERENCE = fileURLToPath(new URL('./reference/', import.meta.url));
const OUT = TARGET === 'web' ? REFERENCE : fileURLToPath(new URL(`./output/${TARGET}/`, import.meta.url));
const CLIENT = fileURLToPath(new URL('../client/', import.meta.url));
const SIZES = TARGET === 'android' ? { device: null } : { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };
if (process.argv[3]) for (const size of Object.keys(SIZES)) if (size !== process.argv[3]) delete SIZES[size];
const PASSWORD = 'violet-Harbor-92-lantern-moss';

const server = await startServer(TARGET === 'web' ? { port: 5000 } : {}); // vite preview sends /api to port 5000
const web = TARGET === 'web' && spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', '4173', '--strictPort'], { cwd: CLIENT, stdio: 'ignore' });
const browser = TARGET === 'web' && await chromium.launch();
const device = TARGET === 'windows' ? await openWindows(`http://localhost:${server.port}`) : TARGET === 'android' ? await openAndroid(server.port) : null;
const BASE = device ? device.home : ORIGIN;
const failures = [];
try {
  for (let i = 0; web && !(await fetch(ORIGIN).then(r => r.ok, () => false)); i++) {
    if (i > 100) throw new Error('The website preview did not start');
    await new Promise(r => setTimeout(r, 200));
  }

  // ── Sample data ──
  const [me, friend] = [await register(server, 'luffyTest'), await register(server, 'namiTest')];
  const h = (level, text) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] });
  const list = (...items) => ({ type: 'bulletList', content: items.map(t => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })) });
  const body = doc(h(1, 'Weekend trip'), 'Leave early and keep the bags light.', h(2, 'Pack'), list('Water', 'Charger', 'Rain jacket'));
  for (const title of ['Ideas', 'Shopping list', 'A much longer note title that has to wrap or shorten']) await me.post('/notes', { title });
  const note = (await me.post('/notes', { title: 'Trip plan', content: body })).data;
  const section = (await me.post('/sections', { title: 'Cooking book' })).data;
  await me.post('/sections', { title: 'Work' });
  const page = async (title, parentId) => (await me.post('/pages', { sectionId: section._id, title, parentId })).data;
  const p1 = await page('Breakfast'); const p2 = await page('Eggs', p1._id); await page('Omelette', p2._id); await page('Dinner');
  await me.put(`/pages/${p1._id}`, { content: body });
  const theirs = (await friend.post('/notes', { title: 'Shared recipe', content: body })).data;
  await friend.put(`/share/note/${theirs._id}/settings`, { visibility: 'private', permission: 'edit', allowClone: true });
  await friend.post(`/share/note/${theirs._id}/users`, { username: 'luffyTest' });
  const locked = (await friend.post('/notes', { title: 'Private' })).data;
  const drawing = (await me.post('/drawings', {})).data;
  const withDrawing = (await me.post('/notes', { title: 'Sketch', content: doc({ type: 'drawingBlock', attrs: { drawingId: drawing._id } }) })).data;

  const cookies = [...me.jar].map(([name, value]) => ({ name, value, domain: 'localhost', path: '/api', httpOnly: true, sameSite: 'Strict' }));
  // The apps have one window: reuse it, and sign in and out through the screen like a person
  const openApp = async (size, theme, signedIn) => {
    const { page: tab } = device;
    await device.resize?.(SIZES[size]);
    await tab.goto(`${BASE}/auth`);
    await tab.evaluate(async ([t, api]) => { localStorage.setItem('theme', t); await fetch(`${api}/api/auth/logout`, { method: 'POST' }).catch(() => {}); }, [theme, TARGET === 'android' ? 'http://localhost:5000' : '']);
    if (signedIn) await signIn(tab, BASE, server, me);
    return { ctx: { close: async () => {} }, tab };
  };
  const openWeb = async (size, theme, signedIn) => {
    const ctx = await browser.newContext({ viewport: SIZES[size], hasTouch: size === 'phone', isMobile: size === 'phone', reducedMotion: 'reduce', serviceWorkers: 'block' });
    await ctx.addInitScript(t => localStorage.setItem('theme', t), theme);
    if (signedIn) await ctx.addCookies(cookies);
    return { ctx, tab: await ctx.newPage() };
  };
  const open = async (size, theme, signedIn) => {
    const { ctx, tab } = await (device ? openApp : openWeb)(size, theme, signedIn);
    tab.setDefaultTimeout(12000);
    await mkdir(`${OUT}${size}-${theme}`, { recursive: true });
    const shot = async (name, go) => {
      try {
        await go();
        await tab.evaluate(() => document.fonts.ready);
        await tab.waitForTimeout(350);
        const path = `${OUT}${size}-${theme}/${name}.png`;
        // Only the apps have it, and it shows the time
        await tab.evaluate(() => document.querySelector('.sync-line')?.style.setProperty('visibility', 'hidden'));
        await (device?.screenshot ? device.screenshot(path) : tab.screenshot({ path }));
      } catch (e) { failures.push(`${size}-${theme}/${name}: ${e.message.split('\n')[0]}`); console.error(failures.at(-1)); }
    };
    const visit = (path, text) => async () => { await tab.goto(BASE + path); await tab.getByText(text).first().waitFor(); };
    const press = name => tab.getByRole('button', { name }).first().click();
    return { ctx, tab, shot, visit, press };
  };

  // ── First run of the vault, so later runs can unlock it ──
  {
    const { ctx, tab, shot, visit } = await open(Object.keys(SIZES).at(-1), 'dark', true);
    await shot('30-vault-setup-1-password', visit('/vault', 'Create your vault'));
    await tab.fill('#setup-pw', PASSWORD); await tab.fill('#setup-pw2', PASSWORD);
    await shot('31-vault-setup-2-recovery', async () => { await tab.getByRole('button', { name: 'Continue' }).click(); await tab.locator('.v-recovery span').first().waitFor(); });
    await tab.fill('#setup-group', await tab.locator('.v-recovery span').last().innerText());
    await shot('32-vault-setup-3-fingerprint', async () => { await tab.getByRole('button', { name: 'Create vault' }).click(); await tab.getByText('Unlock with your fingerprint?').waitFor(); });
    await tab.getByRole('button', { name: 'Skip for now' }).click();
    for (const [title, pw] of [['GitHub', 'password1'], ['Home router', 'password1']]) {
      if (title !== 'GitHub') { await tab.goto(`${BASE}/vault`); await unlock(tab); }
      await tab.getByRole('button', { name: /^New$|Add the first one/ }).first().click();
      await tab.fill('#ed-title', title); await tab.fill('#ed-user', 'luffy'); await tab.fill('#ed-pw', pw);
      await tab.getByRole('button', { name: 'Save' }).click(); await tab.waitForURL(/\/vault\/item\/|\/vault$/);
    }
    await ctx.close();
  }

  async function unlock(tab) {
    await tab.getByText('Vault is locked').waitFor();
    await server.allowCodeReuse('luffyTest');
    await tab.getByLabel('6-digit authenticator code').fill(await totp(me.secret));
    await tab.fill('#unlock-pw', PASSWORD);
    await tab.getByRole('button', { name: 'Unlock', exact: true }).click();
    await tab.locator('nav.v-tabs').waitFor();
  }

  async function notes(size, theme) {
    const out = await open(size, theme, false);
    await out.shot('01-sign-in', out.visit('/auth', 'Enter your username'));
    await out.shot('02-sign-in-code', async () => { await out.tab.fill('input', 'luffyTest'); await out.press(/Continue/); await out.tab.getByText('Authenticator Code').waitFor(); });
    const newPerson = async () => { await out.visit('/auth', 'Enter your username')(); await out.tab.fill('input', 'newPerson'); await out.press(/Continue/); };
    // The apps go straight to the authenticator: their own lock replaces the website's fingerprint step
    if (!device) await out.shot('03-register', async () => { await newPerson(); await out.tab.getByText('Welcome, newPerson').waitFor(); });
    await out.shot('04-register-authenticator', async () => { await (device ? newPerson() : out.press(/Continue/)); await out.tab.getByAltText('TOTP QR Code').waitFor(); });
    await out.ctx.close();

    const { ctx, tab, shot, visit, press } = await open(size, theme, true);
    await shot('10-home', visit('/', 'Simple Mode'));
    await shot('11-add-device', async () => { await press(/Add Device|Lock & devices/); await tab.getByText('This device', { exact: true }).waitFor(); });
    await shot('12-simple-list', visit('/simple', 'Trip plan'));
    await shot('13-note-menu', () => press('Options for Trip plan'));
    await shot('14-note', visit(`/simple/${note._id}`, 'Weekend trip'));
    await shot('15-share', async () => { await press('SHARE'); await tab.getByText('SHARE LINK').waitFor(); });
    await shot('16-export', async () => { await visit(`/simple/${note._id}`, 'Weekend trip')(); await press('EXPORT'); await tab.getByText('Markdown text').waitFor(); });
    await shot('17-note-with-drawing', async () => { await tab.goto(`${BASE}/simple/${withDrawing._id}`); await tab.locator('[data-type="drawingBlock"], .drawing-block, .tiptap').first().waitFor(); });
    await shot('18-drawing', async () => { await tab.getByText('Drawing (click to edit)').click(); await tab.locator('.excalidraw canvas').first().waitFor(); });
    await shot('20-section-list', visit('/sections', 'Cooking book'));
    await shot('21-new-section', () => press('NEW SECTION'));
    await shot('22-section', async () => { await tab.goto(`${BASE}/sections/${section._id}`); await tab.getByText(/Select a page|Breakfast/).first().waitFor(); });
    await shot('23-page', visit(`/sections/${section._id}/pages/${p1._id}`, 'Weekend trip'));
    if (size !== 'desktop') await shot('27-pages-panel', async () => { await visit(`/sections/${section._id}`, 'Select a page')(); await press(/open pages/i); await tab.getByText('Dinner').first().waitFor(); });
    await shot('24-shared-list', visit('/shared', 'Shared recipe'));
    await shot('25-shared-note', visit(`/shared/note/${theirs._id}`, 'Weekend trip'));
    await shot('26-no-access', async () => { await tab.goto(`${BASE}/shared/note/${locked._id}`); await tab.getByRole('button', { name: /request/i }).waitFor(); });
    await ctx.close();
  }
  const runs = Object.keys(SIZES).flatMap(s => ['dark', 'light'].map(t => () => notes(s, t)));
  if (device) for (const run of runs) await run();
  else await Promise.all(runs.map(run => run()));

  // One at a time: each unlock uses the same authenticator
  for (const size of Object.keys(SIZES)) for (const theme of ['dark', 'light']) {
    const { ctx, tab, shot, visit } = await open(size, theme, true);
    await shot('33-vault-locked', visit('/vault', 'Vault is locked'));
    await shot('41-vault-qr', async () => { await tab.getByRole('button', { name: /scan a QR/ }).click(); await tab.getByAltText(/QR code to unlock/).waitFor(); });
    await visit('/vault', 'Vault is locked')();
    await unlock(tab);
    await shot('34-vault-items', () => tab.getByText('GitHub').first().waitFor());
    await shot('35-vault-item', () => tab.getByText('GitHub').first().click());
    for (const [n, tabName] of [['37-vault-shared', /Shared with me/], ['38-vault-health', /Health/], ['39-vault-trash', /Trash/], ['40-vault-settings', /Settings/]]) {
      await shot(n, () => tab.locator('nav.v-tabs').getByRole('link', { name: tabName }).click());
    }
    await shot('36-vault-new-item', async () => { await tab.locator('nav.v-tabs a').first().click(); await tab.getByRole('button', { name: /^New$|Add the first one/ }).first().click(); await tab.locator('#ed-title').waitFor(); });
    await ctx.close();
  }
} finally {
  await browser?.close?.(); await device?.close(); web?.kill?.(); await server.stop();
}
if (TARGET === 'windows') failures.push(...await compare(REFERENCE, OUT, dir => SIZES[dir.split('-')[0]]));
if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
console.log(`Done, ${failures.length} failed. Pictures are in ${OUT}`);
