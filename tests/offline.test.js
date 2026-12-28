// The Windows app without a connection, and syncing. Android runs the same checks in android.test.js.
import { after, before } from 'node:test';
import { openWindows, signIn } from './apps.js';
import { startConnection } from './connection.js';
import { offlineTests } from './offline.js';
import { register, startServer } from './testServer.js';

let server, link, user, app;
const open = profile => openWindows(`http://localhost:${link.port}`, { profile });
before(async () => {
  server = await startServer();
  link = await startConnection(server.port);
  user = await register(server, 'offlineUser');
  app = await open();
  await app.page.setViewportSize({ width: 1200, height: 800 });
  await signIn(app.page, app.home, server, user);
});
after(async () => { await app?.close({ keepProfile: false }); link?.stop(); await server?.stop(); });
offlineTests(() => ({
  page: app.page, home: app.home, user, server, link,
  reopen: async () => { await app.close({ keepProfile: true }); app = await open(app.profile); await app.page.setViewportSize({ width: 1200, height: 800 }); },
}));
