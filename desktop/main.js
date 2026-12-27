import { app, BrowserWindow, nativeTheme, net, protocol, screen, session, shell } from 'electron';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

function serve(request) {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/')) return forwardToServer(request, url);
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
  win.on('close', () => {
    try { writeFileSync(stateFile(), JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized(), background: state.background })); } catch { /* not worth blocking the close */ }
  });
  // The page announces its background in <meta name="theme-color">; the title bar follows it
  win.webContents.on('did-change-theme-color', (_e, color) => {
    if (color) { setTheme(color); win.setBackgroundColor(color); }
  });
  // Only our own pages open in the app; web links go to the normal browser
  const openOutside = (url) => { if (/^(https?|mailto):/.test(url)) shell.openExternal(url); };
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
    protocol.handle('app', serve);
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
