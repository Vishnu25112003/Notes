import { app, BrowserWindow, net, protocol, shell } from 'electron';
import { existsSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIST = fileURLToPath(new URL('../client/dist', import.meta.url));
const HOME = 'app://notespace/';

// A fixed, secure address: IndexedDB, WebCrypto and page routes need more than file:// gives
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function serve(request) {
  const { pathname } = new URL(request.url);
  if (pathname.startsWith('/api/')) return new Response(null, { status: 503 });
  const file = join(DIST, decodeURIComponent(pathname));
  const inside = file.startsWith(DIST + sep) && pathname !== '/' && existsSync(file);
  return net.fetch(pathToFileURL(inside ? file : join(DIST, 'index.html')).href);
}

function createWindow() {
  const win = new BrowserWindow({ width: 1280, height: 820, minWidth: 360, minHeight: 560, backgroundColor: '#0a0a0c', autoHideMenuBar: true });
  // Only our own pages open in the app; web links go to the normal browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => { if (!e.url.startsWith(HOME)) e.preventDefault(); });
  win.loadURL(HOME);
}

app.whenReady().then(() => { protocol.handle('app', serve); createWindow(); });
app.on('window-all-closed', () => app.quit());
