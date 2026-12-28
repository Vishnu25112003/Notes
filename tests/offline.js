// Phase 7 checks: notes on the device and syncing. The Windows and Android tests run these same steps.
import { beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { signIn } from './apps.js';
import { photo } from './media.js';
import { doc, register } from './testServer.js';

const ok = res => { assert.ok(res.status < 300, JSON.stringify(res.data)); return res.data; };

// `ctx()` gives { page, home, user, server, link, reopen }: `link` is the connection (connection.js), `reopen` restarts the app
export const offlineTests = (ctx, { phone = false } = {}) => describe('offline', () => {
  const until = async (check, what) => {
    for (let i = 0; i < 150; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 100)); }
    assert.fail(typeof what === 'function' ? await what() : what);
  };
  // Leaving in the middle of a save makes the page ask first, which stops the test's jump
  const go = async path => { await ctx().page.getByText('SAVING…').waitFor({ state: 'detached' }); await ctx().page.goto(ctx().home + path); };
  const button = name => ctx().page.getByRole('button', { name, exact: true });
  const type = async text => { const { page } = ctx(); await page.locator('.tiptap').click(); await page.keyboard.press('Control+End'); await page.keyboard.insertText(text); };
  const saved = () => ctx().page.getByText(/^SAVED/).waitFor();
  const cut = async () => { ctx().link.mode = 'down'; };
  const waiting = n => ctx().page.getByText(new RegExp(`^${n} CHANGES? WAITING$`)).waitFor({ timeout: 15000 });
  const connect = async () => {
    const { page, link } = ctx();
    link.mode = 'up';
    const now = page.getByRole('status').getByRole('button', { name: 'SYNC NOW' });
    await now.click({ timeout: 3000 }).catch(() => {}); // it may have noticed by itself already
    await page.getByRole('status').waitFor({ state: 'detached', timeout: 20000 });
  };
  const noteOf = async title => ok(await ctx().user.get('/notes')).filter(n => n.title === title);
  const full = async (kind, id) => ok(await ctx().user.get(`/${kind}/${id}`));
  // A sync from now, not the time of an earlier one
  const synced = async () => {
    const { page, link } = ctx();
    link.seen.length = 0;
    await go('/');
    await until(() => link.seen.some(s => s.startsWith('GET /api/sync')), 'It did not sync');
    await page.getByText('SYNCING…').waitFor({ state: 'detached' });
    await page.getByText(/^LAST SYNC/).waitFor({ timeout: 20000 });
  };
  const menu = async (name, item) => {
    await ctx().page.getByRole('button', { name: `Options for ${name}`, exact: true }).click();
    await ctx().page.getByRole('menuitem', { name: item }).click();
  };
  const openList = async () => { if (phone && !await ctx().page.locator('[draggable]').count()) await button('Show sidebar').click(); };
  const addPage = async title => {
    const { page } = ctx();
    await page.getByRole('button', { name: 'NEW PAGE' }).first().click();
    await page.getByPlaceholder('Untitled', { exact: true }).fill(title);
    await button('CREATE').click();
    await until(async () => await page.getByPlaceholder('Page title').inputValue({ timeout: 500 }).catch(() => '') === title, `${title} did not open`);
    await openList();
  };

  beforeEach(() => { ctx().link.mode = 'up'; ctx().page.setDefaultTimeout(12000); });

  test('without a connection: write, draw, add a picture, reorder and delete; all there after a restart, and sent once', async () => {
    const { user, server, link } = ctx();
    const old = ok(await user.post('/notes', { title: 'Old one', content: doc('from before') }));
    const doomed = ok(await user.post('/notes', { title: 'Delete me' }));
    await synced();
    await go('/simple');
    await ctx().page.getByText('Delete me', { exact: true }).waitFor();
    await cut();

    // Edit, create with a picture and a drawing, delete
    await go(`/simple/${old._id}`);
    await type(' and offline');
    await saved();
    await go('/simple');
    await button('NEW NOTE').click();
    await ctx().page.waitForURL(/simple\/[a-f0-9]{24}/);
    const id = ctx().page.url().split('/').pop();
    await ctx().page.getByPlaceholder('Title').fill('Made offline');
    await type('some words');
    await ctx().page.locator('input[type=file]').first().setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: photo(40, 30) });
    await ctx().page.locator('.image-block-wrapper').waitFor();
    await button('Draw').click();
    await ctx().page.locator('.excalidraw canvas.interactive').waitFor({ timeout: 20000 });
    await ctx().page.locator('.excalidraw [data-testid="toolbar-freedraw"]').first().click({ force: true });
    const box = await ctx().page.locator('.excalidraw canvas.interactive').boundingBox();
    await ctx().page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5); await ctx().page.mouse.down(); await ctx().page.mouse.move(box.x + box.width * 0.4 + 60, box.y + box.height * 0.5 + 40, { steps: 5 }); await ctx().page.mouse.up();
    await button('SAVE & CLOSE').click();
    await ctx().page.locator('.drawing-block-wrapper img').waitFor();
    await saved();
    await go('/simple');
    await menu('Delete me', 'Delete');
    await button('CONFIRM').click();
    await ctx().page.getByText('Delete me', { exact: true }).waitFor({ state: 'detached' });

    // A section with pages in a new order
    await go('/sections');
    await button('NEW SECTION').first().click();
    await ctx().page.locator('input').last().fill('Offline book');
    await ctx().page.keyboard.press('Enter');
    await ctx().page.waitForURL(/sections\/[a-f0-9]{24}/);
    const sid = ctx().page.url().split('/').pop();
    if (phone) await button('Show sidebar').click();
    for (const t of ['One', 'Two', 'Three']) await addPage(t);
    await menu('Three', 'Move up');
    await menu('One', 'Delete');
    await button('CONFIRM').click();
    await until(async () => { await openList(); return await ctx().page.locator('[draggable]').count() === 2; }, 'The page was not deleted');

    await ctx().reopen();
    const { page } = ctx();
    await page.getByText('OFFLINE', { exact: true }).waitFor({ timeout: 20000 });
    await go('/simple');
    await page.getByText('Made offline').click();
    await page.locator('.tiptap', { hasText: 'some words' }).waitFor();
    for (const img of ['.image-block-wrapper img', '.drawing-block-wrapper img']) await until(() => page.locator(img).evaluate(i => i.complete && i.naturalWidth > 0), `${img} does not show after a restart`);
    await page.getByTitle('Edit drawing').click();
    await page.locator('.excalidraw canvas.interactive').waitFor({ timeout: 20000 });
    await button('CLOSE').click();
    await go(`/simple/${old._id}`);
    await page.locator('.tiptap', { hasText: 'from before and offline' }).waitFor();
    await go('/simple');
    assert.equal(await page.getByText('Delete me', { exact: true }).count(), 0);
    await go('/sections');
    await page.getByText('Offline book').click();
    await openList();
    await until(async () => (await page.locator('[draggable]').allInnerTexts()).map(t => t.trim()).join() === 'Three,Two', async () => `Wrong pages after a restart: ${await page.locator('[draggable]').allInnerTexts()}`);
    assert.equal((await noteOf('Made offline')).length, 0);

    link.seen.length = 0;
    await go('/');
    await connect();
    const [made, ...more] = await noteOf('Made offline');
    assert.equal(more.length, 0);
    assert.equal(made._id, id);
    await until(async () => (await full('notes', id)).content.content.length >= 3, 'The new note is not complete');
    const stored = await full('notes', id);
    assert.match(stored.searchText, /some words/);
    assert.doesNotMatch(JSON.stringify(stored), /local:/);
    const block = t => stored.content.content.find(b => b.type === t).attrs;
    assert.match(block('imageBlock').src, /^https:/);
    assert.match(block('drawingBlock').exportUrl, /^https:/);
    const drawing = await full('drawings', block('drawingBlock').drawingId);
    assert.equal(drawing.sceneData.elements.length, 1);
    assert.match(drawing.exportUrl, /^https:/);
    assert.equal((await full('notes', old._id)).searchText, 'from before and offline');
    assert.equal((await user.get(`/notes/${doomed._id}`)).status, 404);
    const pages = ok(await user.get(`/sections/${sid}/pages`));
    assert.deepEqual(pages.sort((a, b) => a.order - b.order).map(p => p.title), ['Three', 'Two']);
    assert.equal(link.seen.filter(s => s === 'POST /api/notes').length, 1);
    assert.equal(await server.db.collection('simplenotes').countDocuments({ title: 'Made offline' }), 1);
  });

  test('the connection breaks while sending: nothing twice, nothing lost', async () => {
    const { page, user, link } = ctx();
    link.seen.length = 0;
    await go('/simple');
    await until(() => link.seen.some(s => s.startsWith('GET /api/sync')), 'It did not sync');
    await page.waitForTimeout(500);
    link.mode = 'no answer';
    await button('NEW NOTE').click();
    await page.waitForURL(/simple\/[a-f0-9]{24}/);
    await page.getByPlaceholder('Title').fill('Broken off');
    await type('all of it');
    await saved();
    await until(async () => ok(await user.get('/notes')).some(n => n.title === 'Untitled'), 'The first request did not arrive');
    await page.waitForTimeout(6000); // it tries again meanwhile
    await go('/');
    await connect();
    const found = await noteOf('Broken off');
    assert.equal(found.length, 1);
    assert.match((await full('notes', found[0]._id)).searchText, /all of it/);
    assert.equal((await noteOf('Untitled')).length, 0);
  });

  test('a change on another device appears here, also in the open note, and a deleted one goes', async () => {
    const { page, user } = ctx();
    const n = ok(await user.post('/notes', { title: 'Two devices', content: doc('first') }));
    const gone = ok(await user.post('/notes', { title: 'Soon gone' }));
    await go('/simple');
    await page.getByText('Soon gone').waitFor({ timeout: 15000 });
    await page.getByText('Two devices').click();
    await page.locator('.tiptap', { hasText: 'first' }).waitFor();
    ok(await user.put(`/notes/${n._id}`, { title: 'Two devices, renamed', content: doc('second') }));
    ok(await user.delete(`/notes/${gone._id}`));
    await page.evaluate(() => dispatchEvent(new Event('online'))); // instead of waiting for the next look
    await page.locator('.tiptap', { hasText: 'second' }).waitFor({ timeout: 15000 });
    assert.equal(await page.getByPlaceholder('Title').inputValue(), 'Two devices, renamed');
    await type(' and mine');
    await until(async () => (await full('notes', n._id)).searchText === 'second and mine', 'My change after it was not sent');
    await go('/simple');
    await page.getByText('Two devices, renamed').waitFor();
    assert.equal(await page.getByText('Soon gone').count(), 0);
  });

  test('renaming here and writing there does not lose either', async () => {
    const { page, user } = ctx();
    const n = ok(await user.post('/notes', { title: 'Both', content: doc('old text') }));
    await go('/simple');
    await page.getByText('Both', { exact: true }).waitFor({ timeout: 15000 });
    await cut();
    await menu('Both', 'Rename');
    await page.getByLabel('Note name').fill('Both, renamed here');
    await page.keyboard.press('Enter');
    ok(await user.put(`/notes/${n._id}`, { content: doc('new text from there') }));
    await waiting(1);
    await connect();
    await until(async () => (await full('notes', n._id)).title === 'Both, renamed here', 'The new name was not sent');
    assert.equal((await full('notes', n._id)).searchText, 'new text from there');
    await page.getByText('Both, renamed here').click();
    await page.locator('.tiptap', { hasText: 'new text from there' }).waitFor();
  });

  test('written here but deleted there: the text is kept as a new note', async () => {
    const { page, user } = ctx();
    const n = ok(await user.post('/notes', { title: 'Torn', content: doc('start') }));
    const s = ok(await user.post('/sections', { title: 'Torn book' }));
    const p = ok(await user.post('/pages', { sectionId: s._id, title: 'Torn page' }));
    await synced();
    await go(`/simple/${n._id}`);
    await page.locator('.tiptap', { hasText: 'start' }).waitFor();
    await go(`/sections/${s._id}/pages/${p._id}`);
    await page.locator('.tiptap').waitFor();
    await cut();
    await type('page words');
    await saved();
    await go(`/simple/${n._id}`);
    await type(' precious');
    await saved();
    ok(await user.delete(`/notes/${n._id}`));
    ok(await user.delete(`/sections/${s._id}`));
    await waiting(2);
    await connect();
    await until(async () => (await noteOf('Torn (kept from this device)')).length === 1 && (await noteOf('Torn page (kept from this device)')).length === 1, 'The text is gone');
    const [kept] = await noteOf('Torn (kept from this device)');
    await until(async () => (await full('notes', kept._id)).searchText === 'start precious', 'The kept text is wrong');
    await go('/sections');
    await page.getByRole('button', { name: 'NEW SECTION' }).first().waitFor();
    assert.equal(await page.getByText('Torn book').count(), 0);
  });

  test('search and the last copy of a shared note work without a connection', async () => {
    const { page, user, server } = ctx();
    const friend = await register(server, 'offlineFriend');
    const theirs = ok(await friend.post('/notes', { title: 'From a friend', content: doc('shared words') }));
    ok(await friend.put(`/share/note/${theirs._id}/settings`, { visibility: 'private', permission: 'edit' }));
    ok(await friend.post(`/share/note/${theirs._id}/users`, { username: user.username }));
    const s = ok(await user.post('/sections', { title: 'Search offline' }));
    ok(await user.post('/notes', { title: 'Mango', content: doc('Alphonso from Ratnagiri') }));
    await synced();
    await go('/shared');
    await page.getByText('From a friend').click();
    await page.getByText('CAN EDIT').waitFor();
    await cut();
    await go(`/sections/${s._id}`);
    await page.getByPlaceholder(/Search all notes/).fill('ratnagiri alph');
    await page.getByRole('button', { name: /Mango/ }).click();
    await page.locator('.tiptap', { hasText: 'Alphonso' }).waitFor();
    await go('/shared');
    await page.getByText('From a friend').click();
    await page.locator('.tiptap', { hasText: 'shared words' }).waitFor();
    await page.getByText('VIEW ONLY').waitFor();
    await connect();
  });

  test('notes of one account are never sent with the sign-in of another', async () => {
    const { page, user, server, link } = ctx();
    const other = await register(server, 'someoneElse');
    await synced();
    await cut();
    await go('/simple');
    await button('NEW NOTE').click();
    await page.waitForURL(/simple\/[a-f0-9]{24}/);
    await page.getByPlaceholder('Title').fill('Only mine');
    await saved();
    // As if the app closed after the other one signed in, before it could note the name
    const users = server.db.collection('users');
    const mine = (await users.findOne({ username: user.username })).sessions.find(s => s.app);
    await users.updateOne({ username: user.username }, { $pull: { sessions: { tokenHash: mine.tokenHash } } });
    await users.updateOne({ username: other.username }, { $push: { sessions: mine } });
    link.seen.length = 0;
    link.mode = 'up';
    await ctx().reopen();
    await until(() => link.seen.some(s => s.includes('/session/verify')), 'It never asked who is signed in');
    await ctx().page.waitForTimeout(2500);
    assert.equal(ok(await other.get('/notes')).length, 0);
    assert.equal(link.seen.filter(s => s.startsWith('POST /api/notes')).length, 0);
    await users.updateOne({ username: other.username }, { $set: { sessions: [] } });
    await go('/');
    await ctx().page.evaluate(name => localStorage.setItem('ns_last_user', name), user.username);
    await go('/');
    await ctx().page.getByText('Enter your username').waitFor({ timeout: 20000 });
    await signIn(ctx().page, ctx().home, server, user);
    await until(async () => (await noteOf('Only mine')).length === 1, 'The note was lost');
  });

  test('a picture added elsewhere shows here without a connection', { skip: phone }, async () => {
    const { page, user } = ctx();
    const src = 'https://res.cloudinary.com/demo/image/upload/v9/elsewhere.png';
    let asked = 0;
    await page.route(src, r => { asked++; return r.fulfill({ contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: photo(30, 20) }); });
    const n = ok(await user.post('/notes', { title: 'Old picture', content: doc('see', { type: 'imageBlock', attrs: { src, alt: '', width: '100%' } }) }));
    await synced();
    await button('SYNC NOW').click();
    await until(() => asked > 0, 'It was not fetched');
    await page.waitForTimeout(500);
    await page.unrouteAll({ behavior: 'wait' });
    await page.route(src, r => r.abort());
    await cut();
    await ctx().reopen();
    await go(`/simple/${n._id}`);
    const img = ctx().page.locator('.image-block-wrapper img');
    await until(() => img.evaluate(i => i.complete && i.naturalWidth === 30), 'The picture does not show');
    assert.match(await img.getAttribute('src'), /^blob:/);
  });

  test('a session that ended while offline: the changes stay, and go out after signing in', async () => {
    const { page, home, user, server, link } = ctx();
    const n = ok(await user.post('/notes', { title: 'Expired', content: doc('start') }));
    await synced();
    await go(`/simple/${n._id}`);
    await page.locator('.tiptap', { hasText: 'start' }).waitFor();
    await cut();
    await type(' kept');
    await saved();
    const { sessions } = await server.db.collection('users').findOne({ username: user.username });
    await server.db.collection('users').updateOne({ username: user.username }, { $set: { sessions: sessions.filter(s => !s.app) } });
    link.mode = 'up';
    await page.getByText('Enter your username').waitFor({ timeout: 40000 });
    await signIn(page, home, server, user);
    await until(async () => (await full('notes', n._id)).searchText === 'start kept', 'The change was lost');
  });

  test('a server without syncing gets nothing sent', async () => {
    const { page, user, server, home, link } = ctx();
    const other = await register(server, 'oldServer');
    await go('/');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByText('Enter your username').waitFor();
    link.mode = 'old server';
    link.seen.length = 0;
    await signIn(page, home, server, other);
    await go('/simple');
    await button('NEW NOTE').click();
    await page.waitForURL(/simple\/[a-f0-9]{24}/);
    await page.getByText(/^NOT SYNCED:/).waitFor();
    await page.waitForTimeout(2500);
    assert.equal(link.seen.filter(s => s.startsWith('POST /api/notes')).length, 0);
    link.mode = 'up';
    await until(async () => ok(await other.get('/notes')).length === 1, 'It was not sent later');

    // The next account sees nothing of this one, and signing out with unsent changes asks first
    await go('/');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByText('Enter your username').waitFor();
    await signIn(page, home, server, user);
    await go('/simple');
    await page.getByText('Mango').waitFor({ timeout: 15000 });
    assert.equal(await page.getByText('Untitled', { exact: true }).count(), 0);
  });

  test('signing out with changes that were not sent asks first, then clears this device', async () => {
    const { page, home, user, server, link } = ctx();
    await synced();
    await cut();
    await go('/simple');
    await button('NEW NOTE').click();
    await page.waitForURL(/simple\/[a-f0-9]{24}/);
    await waiting(1);
    await go('/');
    await waiting(1);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByText('1 change on this device did not reach the server').waitFor();
    await button('CANCEL').click();
    await waiting(1);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await button('CONFIRM').click();
    await page.getByText('Enter your username').waitFor();
    assert.equal((await page.evaluate(async () => (await indexedDB.databases()).map(d => d.name))).includes(`notespace-notes:${user.username}`), false);
    // The server hears about it later; the next start must not sign in by itself
    await page.waitForTimeout(2500); // Android takes up to 2 s to store that
    link.mode = 'up';
    await ctx().reopen();
    await ctx().page.getByText('Enter your username').waitFor();
    await until(() => ctx().page.evaluate(() => !localStorage.getItem('ns_sign_out')), 'The server was not told');
    await signIn(ctx().page, home, server, user);
    await synced();
  });
});
