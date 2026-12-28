import { app, BrowserWindow, dialog, Menu, nativeTheme, net, powerMonitor, protocol, safeStorage, screen, session, shell } from 'electron';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createLock } from './lock.js';

const HOME = 'app://notespace/';
const PAGES = app.isPackaged ? fileURLToPath(new URL('./app', import.meta.url)) : fileURLToPath(new URL('../client/dist-app', import.meta.url));
// Only a development run may point at another server (the tests do)
const SITE = (!app.isPackaged && process.env.NOTESPACE_SITE) || 'https://psnnotes.vercel.app';

// A fixed, secure address: IndexedDB, WebCrypto and page routes need more than file:// gives
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// The sign-in cookie is kept by this process; the page never sees it
async function forwardToServer(request, { pathname, search }) {
  const headers = new Headers(request.headers);
  for (const h of ['origin', 'referer', 'cookie', 'host']) headers.delete(h);
  headers.set('X-Notespace-App', encodeURIComponent(`Windows app on ${hostname()}`));
  try {
    const res = await session.defaultSession.fetch(SITE + pathname + search, {
      method: request.method, headers, credentials: 'include', cache: 'no-store', redirect: 'error',
      ...(request.body && { body: request.body, duplex: 'half' }),
    });
    const out = new Headers(res.headers);
    for (const h of ['set-cookie', 'content-encoding', 'content-length']) out.delete(h);
    return new Response(res.body, { status: res.status, headers: out });
  } catch {
    return Response.error(); // the page sees "no connection"
  }
}

// The PIN is checked here, not in the page. Windows encrypts the file for this Windows user only.
const pinFile = () => join(app.getPath('userData'), 'lock.bin');
let lock;
const openLock = () => createLock({
  read: () => safeStorage.decryptString(readFileSync(pinFile())),
  write: text => writeFileSync(pinFile(), safeStorage.encryptString(text)),
  clear: () => rmSync(pinFile(), { force: true }),
});
const announceLock = () => win.webContents.executeJavaScript("dispatchEvent(new Event('app:lock'))").catch(() => {});

async function serveLock(request, action) {
  if (request.method === 'GET') return Response.json(lock.status());
  const body = await request.json().catch(() => ({}));
  if (action === 'unlock' || action === 'configure') return Response.json(lock[action](body));
  if (action === 'now') { lock.lockNow(); return Response.json(lock.status()); }
  if (action === 'forgot') {
    await session.defaultSession.fetch(SITE + '/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    await session.defaultSession.clearStorageData({ storages: ['cookies'] });
    return Response.json(lock.forget());
  }
  return new Response(null, { status: 404 });
}

function serve(request) {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/device/lock/')) return serveLock(request, url.pathname.slice(13));
  if (url.pathname.startsWith('/api/')) return lock.blocksServer() ? new Response(null, { status: 423 }) : forwardToServer(request, url);
  const file = join(PAGES, decodeURIComponent(url.pathname));
  const isFile = file.startsWith(PAGES + sep) && url.pathname !== '/' && existsSync(file);
  return net.fetch(pathToFileURL(isFile ? file : join(PAGES, 'index.html')).href);
}

const stateFile = () => join(app.getPath('userData'), 'window.json');
function readState() {
  try {
    const s = JSON.parse(readFileSync(stateFile(), 'utf8'));
    // A position on a monitor that is gone would open the window out of sight
    const a = screen.getDisplayMatching(s.bounds).workArea, b = s.bounds;
    const visible = b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 40;
    return visible ? s : { ...s, bounds: { width: b.width, height: b.height } };
  } catch { return { bounds: { width: 1280, height: 820 }, background: '#0a0a0c' }; }
}

let win;
function createWindow() {
  const state = readState();
  const setTheme = (background) => {
    state.background = background;
    nativeTheme.themeSource = parseInt(background.slice(1, 3), 16) < 128 ? 'dark' : 'light';
  };
  setTheme(state.background);
  win = new BrowserWindow({ ...state.bounds, minWidth: 360, minHeight: 560, backgroundColor: state.background, autoHideMenuBar: true, icon: fileURLToPath(new URL('./icon.png', import.meta.url)) });
  if (state.maximized) win.maximize();
  let closing = false;
  win.on('close', async (e) => {
    try { writeFileSync(stateFile(), JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized(), background: state.background })); } catch { /* not worth blocking the close */ }
    // The last typing is saved first; a save that fails or takes too long is the user's choice
    e.preventDefault();
    if (closing) return;
    closing = true;
    const saved = await Promise.race([
      win.webContents.executeJavaScript('window.saveBeforeClose?.() ?? true').catch(() => true),
      new Promise(r => setTimeout(r, 10000, false)),
    ]);
    if (saved || dialog.showMessageBoxSync(win, { type: 'warning', message: 'Your last changes are not saved yet.', detail: 'Check the internet connection, or close and lose them.', buttons: ['Keep open', 'Close anyway'], defaultId: 0, cancelId: 0 }) === 1) win.destroy();
    closing = false;
  });
  // Locks after the chosen time in the background, and at once when Windows itself locks
  let timer;
  win.on('blur', () => {
    lock.away();
    clearTimeout(timer);
    timer = setTimeout(() => { if (lock.back()) announceLock(); }, lock.status().minutes * 60000 + 50);
  });
  win.on('focus', () => { clearTimeout(timer); if (lock.back()) announceLock(); });
  // The page announces its background in <meta name="theme-color">; the title bar follows it
  win.webContents.on('did-change-theme-color', (_e, color) => {
    if (color) { setTheme(color); win.setBackgroundColor(color); }
  });
  // Only our own pages and share links open in the app; web links go to the normal browser
  const openOutside = (url) => {
    if (url.startsWith(SITE + '/shared/')) win.webContents.executeJavaScript(`dispatchEvent(new CustomEvent('app:open', { detail: ${JSON.stringify(url)} }))`).catch(() => {});
    else if (/^(https?|mailto):/.test(url)) shell.openExternal(url);
  };
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => {
    if (e.url.startsWith(HOME)) return;
    e.preventDefault();
    openOutside(e.url);
  });
  win.loadURL(HOME);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.focus(); });
  app.whenReady().then(() => {
    // Nothing in the app needs the camera, location or notifications yet; clipboard is for the Copy buttons
    const allowed = new Set(['clipboard-sanitized-write', 'clipboard-read', 'fullscreen']);
    session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(allowed.has(permission)));
    // The usual menu without the developer tools, which could reach behind the lock screen
    if (app.isPackaged) Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'editMenu' }, { label: 'View', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] }]));
    // Without a title the Save window shows the file's internal blob: address
    session.defaultSession.on('will-download', (_e, item) => item.setSaveDialogOptions({ title: 'Save' }));
    lock = openLock();
    powerMonitor.on('lock-screen', () => { if (lock.lockNow()) announceLock(); });
    protocol.handle('app', serve);
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
