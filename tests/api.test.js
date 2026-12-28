import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, doc, register, startServer, totp } from './testServer.js';

let server, ann, bob, eve;
before(async () => {
  server = await startServer();
  [ann, bob, eve] = await Promise.all(['annTest', 'bobTest', 'eveTest'].map(u => register(server, u)));
});
after(() => server?.stop());

const ok = (res, status = 200) => { assert.equal(res.status, status, JSON.stringify(res.data)); return res.data; };

test('uses the throwaway database', () => assert.match(server.db.host, /^(127\.0\.0\.1|localhost)$/));

describe('sign-in', () => {
  test('code works once, wrong code and replay are refused, sign-out ends the session', async () => {
    const u = await register(server, 'signIn1');
    const c = client(server.base);
    const code = await totp(u.secret);
    const wrong = String((Number(code) + 1) % 1e6).padStart(6, '0');
    await server.allowCodeReuse('signIn1');
    ok(await c.post('/auth/login/totp', { username: 'signIn1', code: wrong }), 401);
    ok(await c.post('/auth/login/totp', { username: 'signIn1', code }));
    ok(await client(server.base).post('/auth/login/totp', { username: 'signIn1', code }), 401);
    assert.equal(ok(await c.post('/auth/session/verify')).username, 'signIn1');
    const stolen = c.jar.get('ns_session');
    ok(await c.post('/auth/logout'));
    ok(await client(server.base).get('/notes', { Cookie: `ns_session=${stolen}` }), 401);
  });
  test('session is stored hashed and lasts 7 days on the website', async () => {
    const user = await server.db.collection('users').findOne({ username: 'annTest' });
    assert.ok(!JSON.stringify(user).includes(ann.jar.get('ns_session')));
    assert.ok(!JSON.stringify(user).includes(ann.secret));
    const days = (user.sessions[0].expiresAt - user.sessions[0].createdAt) / 864e5;
    assert.ok(Math.abs(days - 7) < 0.01, `${days} days`);
  });
  test('a code that has just expired still works, an older one does not', async () => {
    const u = client(server.base);
    await server.allowCodeReuse('annTest');
    ok(await u.post('/auth/login/totp', { username: 'annTest', code: await totp(ann.secret, 60) }), 401);
    ok(await u.post('/auth/login/totp', { username: 'annTest', code: await totp(ann.secret, 30) }));
    ok(await u.post('/auth/login/totp', { username: 'annTest', code: await totp(ann.secret, 30) }), 401);
  });
  test('an app stays signed in for 90 days, renewed with use; the website is not renewed', async () => {
    const users = server.db.collection('users');
    const daysLeft = async name => ((await users.findOne({ username: name })).sessions[0].expiresAt - Date.now()) / 864e5;
    const app = await register(server, 'appUser1', { 'X-Notespace-App': 'Android%20Pixel' });
    assert.ok(Math.abs(await daysLeft('appUser1') - 90) < 0.01);
    const aged = { 'sessions.0.lastUsedAt': new Date(Date.now() - 2 * 864e5), 'sessions.0.expiresAt': new Date(Date.now() + 3 * 864e5) };
    await users.updateMany({ username: { $in: ['appUser1', 'bobTest'] } }, { $set: aged });
    const res = await app.get('/notes');
    ok(res); ok(await bob.get('/notes'));
    assert.match(res.headers.getSetCookie()[0], /ns_session=.*Max-Age=7776000/);
    assert.ok(Math.abs(await daysLeft('appUser1') - 90) < 0.01);
    assert.ok(Math.abs(await daysLeft('bobTest') - 3) < 0.01);
  });
  test('devices are listed, and a removed one is signed out', async () => {
    const first = await register(server, 'devices1');
    const second = client(server.base);
    await server.allowCodeReuse('devices1');
    ok(await second.post('/auth/login/totp', { username: 'devices1', code: await totp(first.secret) }, { 'X-Notespace-App': 'Windows%20HOME-PC' }));
    const { sessions } = ok(await first.get('/auth/devices'));
    assert.deepEqual(sessions.map(s => [s.name, s.app, s.current]), [['Browser', false, true], ['Windows HOME-PC', true, false]]);
    ok(await eve.delete(`/auth/devices/session/${sessions[1].id}`), 404);
    ok(await second.get('/notes'));
    ok(await first.delete(`/auth/devices/session/${sessions[1].id}`));
    ok(await second.get('/notes'), 401);
    ok(await first.get('/notes'));
  });
  test('expired session is refused', async () => {
    const u = await register(server, 'expired1');
    await server.db.collection('users').updateOne({ username: 'expired1' }, { $set: { 'sessions.0.expiresAt': new Date(0) } });
    ok(await u.get('/notes'), 401);
  });
  test('bad and taken usernames are refused', async () => {
    const c = client(server.base);
    ok(await c.post('/auth/register/check-username', { username: 'a b' }), 400);
    ok(await c.post('/auth/register/check-username', { username: 'annTest' }), 400);
    ok(await c.post('/auth/login/check', { username: 'nobody1' }), 404);
  });
  test('other websites cannot send changes, and signed-out callers get nothing', async () => {
    ok(await ann.post('/notes', {}, { Origin: 'https://evil.example' }), 403);
    for (const p of ['/notes', '/sections', '/search?q=a', '/share/shared-with-me', '/vault/status']) {
      ok(await client(server.base).get(p), 401);
    }
  });
});

describe('simple notes', () => {
  test('create, list, open, edit, rename, delete', async () => {
    const note = ok(await ann.post('/notes', { title: 'Shopping', content: doc('milk') }), 201);
    assert.ok(ok(await ann.get('/notes')).some(n => n._id === note._id));
    ok(await ann.put(`/notes/${note._id}`, { title: 'Groceries' }));
    const renamed = ok(await ann.get(`/notes/${note._id}`));
    assert.equal(renamed.title, 'Groceries');
    assert.deepEqual(renamed.content, doc('milk'));
    ok(await ann.put(`/notes/${note._id}`, { content: doc('milk', 'eggs') }));
    assert.deepEqual(ok(await ann.get(`/notes/${note._id}`)).content, doc('milk', 'eggs'));
    ok(await ann.delete(`/notes/${note._id}`));
    ok(await ann.get(`/notes/${note._id}`), 404);
  });
  test('nobody else can read, change or delete a private note', async () => {
    const note = ok(await ann.post('/notes', { title: 'Private', content: doc('secret') }), 201);
    ok(await eve.get(`/notes/${note._id}`), 404);
    ok(await eve.put(`/notes/${note._id}`, { title: 'hacked' }), 404);
    await eve.delete(`/notes/${note._id}`);
    assert.equal(ok(await ann.get(`/notes/${note._id}`)).title, 'Private');
  });
});

describe('sections and pages', () => {
  test('tree, reorder, move, and delete with sub-pages', async () => {
    const s = ok(await ann.post('/sections', { title: 'Book' }), 201);
    const page = async (title, parentId) => ok(await ann.post('/pages', { sectionId: s._id, title, parentId }), 201);
    const a = await page('A'), b = await page('B'), c = await page('C');
    const a1 = await page('A1', a._id), a11 = await page('A1.1', a1._id);
    ok(await ann.patch(`/sections/${s._id}/pages/reorder`, { parentId: null, orderedIds: [c._id, a._id, b._id] }));
    const top = ok(await ann.get(`/sections/${s._id}/pages`)).filter(p => !p.parentId).map(p => p.title);
    assert.deepEqual(top, ['C', 'A', 'B']);
    ok(await ann.patch(`/sections/${s._id}/pages/reorder`, { parentId: null, orderedIds: [a1._id] }), 400);
    ok(await ann.patch(`/pages/${b._id}/move`, { parentId: c._id, order: 0 }));
    assert.equal(ok(await ann.get(`/pages/${b._id}`)).parentId, c._id);
    ok(await ann.delete(`/pages/${a._id}`));
    for (const id of [a._id, a1._id, a11._id]) ok(await ann.get(`/pages/${id}`), 404);
    ok(await ann.put(`/sections/${s._id}`, { title: 'Book 2' }));
    ok(await eve.get(`/pages/${c._id}`), 404);
    ok(await eve.post('/pages', { sectionId: s._id, title: 'x' }), 404);
    ok(await ann.delete(`/sections/${s._id}`));
    ok(await ann.get(`/pages/${c._id}`), 404);
  });
});

describe('sync for the apps', () => {
  const id = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
  const sync = async (since = 0, who = ann) => ok(await who.get(`/sync?since=${since}`));
  const versionOf = (list, _id) => list.find(x => x[0] === _id)?.[1];

  test('sending the same new note twice makes one; a taken, invalid or deleted ID is refused', async () => {
    const _id = id();
    ok(await ann.post('/notes', { _id, title: 'Once' }), 201);
    ok(await ann.put(`/notes/${_id}`, { title: 'Edited since' }));
    assert.equal(ok(await ann.post('/notes', { _id, title: 'Once' }), 201).title, 'Edited since');
    assert.equal(ok(await ann.get('/notes')).filter(n => n._id === _id).length, 1);
    ok(await eve.post('/notes', { _id, title: 'Mine now' }), 409);
    for (const bad of ['short', { $ne: null }, 5]) ok(await ann.post('/notes', { _id: bad }), 400);
    ok(await ann.delete(`/notes/${_id}`));
    ok(await ann.post('/notes', { _id, title: 'Back from the dead' }), 410);
  });
  test('every kind of change raises the version; opening and sharing do not', async () => {
    const s = ok(await ann.post('/sections', { title: 'Versions' }), 201);
    const [a, b] = [ok(await ann.post('/pages', { sectionId: s._id, title: 'A' }), 201), ok(await ann.post('/pages', { sectionId: s._id, title: 'B' }), 201)];
    const v = async (kind, _id) => versionOf((await sync()).changed[kind], _id);
    assert.equal(await v('pages', a._id), 1);
    ok(await ann.put(`/pages/${a._id}`, { content: doc('x') }));
    assert.equal(await v('pages', a._id), 2);
    ok(await ann.patch(`/sections/${s._id}/pages/reorder`, { parentId: null, orderedIds: [b._id, a._id] }));
    assert.equal(await v('pages', a._id), 3);
    ok(await ann.put(`/share/page/${a._id}/settings`, { visibility: 'public', permission: 'edit' }));
    ok(await ann.get(`/pages/${a._id}`));
    assert.equal(await v('pages', a._id), 3);
    ok(await eve.put(`/share/page/${a._id}/content`, { title: 'Edited by eve' }));
    assert.equal(await v('pages', a._id), 4);
    ok(await ann.put(`/sections/${s._id}`, { title: 'V2' }));
    assert.equal(await v('sections', s._id), 2);
  });
  test('only what changed since the last time comes back, deletions with all sub-pages and drawings', async () => {
    const s = ok(await ann.post('/sections', { title: 'Feed' }), 201);
    const top = ok(await ann.post('/pages', { sectionId: s._id, title: 'Top' }), 201);
    const under = ok(await ann.post('/pages', { sectionId: s._id, title: 'Under', parentId: top._id }), 201);
    const d = ok(await ann.post('/drawings', { pageId: under._id }), 201);
    // Everything so far moves an hour back, except one note that is changed now
    const past = { $set: { changedAt: new Date(Date.now() - 3600_000) } };
    for (const c of ['simplenotes', 'sections', 'pages', 'drawings']) await server.db.collection(c).updateMany({}, past);
    const { cursor } = await sync();
    const n = ok(await ann.post('/notes', { title: 'New one' }), 201);
    const now = await sync(cursor);
    assert.deepEqual(now.changed, { notes: [[n._id, 1]], sections: [], pages: [], drawings: [] });
    ok(await ann.delete(`/pages/${top._id}`));
    const { deleted } = await sync(cursor);
    for (const p of [top, under]) assert.ok(deleted.pages.includes(p._id));
    assert.ok(deleted.drawings.includes(d._id));
    ok(await ann.post('/pages', { sectionId: s._id, title: 'Orphan', parentId: top._id }), 404);
    ok(await ann.delete(`/sections/${s._id}`));
    assert.ok((await sync(cursor)).deleted.sections.includes(s._id));
  });
  test('nobody gets another person\'s documents, and who has access is not sent', async () => {
    const n = ok(await ann.post('/notes', { title: 'Only mine', content: doc('text') }), 201);
    assert.equal(versionOf((await sync(0, eve)).changed.notes, n._id), undefined);
    assert.deepEqual(ok(await eve.post('/sync/docs', { kind: 'notes', ids: [n._id] })), []);
    const [mine] = ok(await ann.post('/sync/docs', { kind: 'notes', ids: [n._id] }));
    assert.deepEqual(mine.content, doc('text'));
    assert.equal(mine.share, undefined);
    for (const body of [{ kind: 'users', ids: [n._id] }, { kind: 'notes', ids: [{ $ne: 1 }] }, { kind: 'notes', ids: 'x' }]) ok(await ann.post('/sync/docs', body), 400);
    ok(await client(server.base).get('/sync'), 401);
  });
  test('an edit made on an old state is refused with the newer document; reordering and previews are no edits', async () => {
    const n = ok(await ann.post('/notes', { title: 'Base' }), 201);
    const first = ok(await ann.put(`/notes/${n._id}`, { content: doc('phone'), baseEdits: 1, change: 'c1' }));
    assert.deepEqual([first.edits, first.lastChange], [2, 'c1']);
    const { current } = ok(await ann.put(`/notes/${n._id}`, { content: doc('PC'), baseEdits: 1, change: 'c2' }), 409);
    assert.deepEqual([current.content, current.lastChange, current.edits, current.share, current.userId], [doc('phone'), 'c1', 2, undefined, undefined]);
    ok(await ann.put(`/notes/${n._id}`, { title: 'From the website' }));
    const now = ok(await ann.get(`/notes/${n._id}`));
    assert.deepEqual([now.edits, now.lastChange, now.searchText], [3, null, 'phone']);
    ok(await eve.put(`/notes/${n._id}`, { title: 'x', baseEdits: 1 }), 404);
    // Two at the same moment: only one gets in
    const both = await Promise.all(['a', 'b'].map(title => ann.put(`/notes/${n._id}`, { title, baseEdits: 3 })));
    assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
    const s = ok(await ann.post('/sections', { title: 'S' }), 201);
    const [a, b] = [ok(await ann.post('/pages', { sectionId: s._id }), 201), ok(await ann.post('/pages', { sectionId: s._id }), 201)];
    ok(await ann.patch(`/sections/${s._id}/pages/reorder`, { parentId: null, orderedIds: [b._id, a._id] }));
    assert.equal(ok(await ann.put(`/pages/${a._id}`, { title: 'A', baseEdits: 1 })).edits, 2);
    ok(await ann.put(`/share/page/${a._id}/settings`, { visibility: 'public', permission: 'edit' }));
    ok(await eve.put(`/share/page/${a._id}/content`, { content: doc('eve') }));
    ok(await ann.put(`/pages/${a._id}`, { title: 'A2', baseEdits: 2 }), 409);
  });
  test('a delete is refused when anything below was written elsewhere since', async () => {
    const s = ok(await ann.post('/sections', { title: 'Del' }), 201);
    const top = ok(await ann.post('/pages', { sectionId: s._id }), 201);
    const under = ok(await ann.post('/pages', { sectionId: s._id, parentId: top._id }), 201);
    const known = { [s._id]: 1, [top._id]: 1, [under._id]: 1 };
    ok(await ann.put(`/pages/${under._id}`, { content: doc('new'), change: 'mine' }));
    const del = (kind, _id, edits, changes = [], who = ann) => who.post('/sync/delete', { kind, id: _id, edits, changes });
    ok(await del('sections', s._id, known), 409);
    ok(await del('pages', top._id, known), 409);
    ok(await ann.get(`/pages/${under._id}`));
    ok(await del('sections', s._id, known, [], eve), 404);
    ok(await del('sections', s._id, known, ['mine']));
    ok(await ann.get(`/pages/${under._id}`), 404);
    for (const bad of [['users', s._id], ['notes', { $ne: 1 }]]) ok(await del(...bad, {}), 400);
    ok(await ann.post('/sync/delete', { kind: 'notes', id: s._id }), 400);
  });
  test('documents from before versions existed are sent once, and count from there', async () => {
    const n = ok(await ann.post('/notes', { title: 'Old' }), 201);
    await server.db.collection('simplenotes').updateOne({ title: 'Old' }, { $unset: { version: '', changedAt: '', edits: '' } });
    assert.equal(versionOf((await sync()).changed.notes, n._id), 0);
    assert.equal(ok(await ann.put(`/notes/${n._id}`, { title: 'Old, edited', baseEdits: 0 })).edits, 1);
    assert.equal(versionOf((await sync(Date.now() - 5000)).changed.notes, n._id), 1);
  });
});

describe('drawings, search and AI', () => {
  test('drawing saves its scene and stays private', async () => {
    const d = ok(await ann.post('/drawings', {}), 201);
    ok(await ann.put(`/drawings/${d._id}`, { sceneData: { elements: [{ id: 'x' }] } }));
    assert.equal(ok(await ann.get(`/drawings/${d._id}`)).sceneData.elements[0].id, 'x');
    ok(await eve.get(`/drawings/${d._id}`), 404);
    ok(await ann.delete(`/drawings/${d._id}`));
    ok(await ann.get(`/drawings/${d._id}`), 404);
  });
  test('search finds note and page text, only your own', async () => {
    ok(await ann.post('/notes', { title: 'Fruit', content: doc('papaya smoothie') }), 201);
    const s = ok(await ann.post('/sections', { title: 'S' }), 201);
    const p = ok(await ann.post('/pages', { sectionId: s._id, title: 'Trees' }), 201);
    ok(await ann.put(`/pages/${p._id}`, { content: doc('papaya tree') }));
    assert.deepEqual(ok(await ann.get('/search?q=papaya')).map(r => r.type).sort(), ['note', 'page']);
    assert.deepEqual(ok(await eve.get('/search?q=papaya')), []);
  });
  test('AI solve rejects an empty picture', async () => { ok(await ann.post('/solve', {}), 400); });
});

describe('sharing', () => {
  const shared = async (title, settings) => {
    const n = ok(await ann.post('/notes', { title, content: doc('hello') }), 201);
    if (settings) ok(await ann.put(`/share/note/${n._id}/settings`, settings));
    return n._id;
  };
  test('added person can view, edit only when allowed, and loses access when removed', async () => {
    const id = await shared('Team');
    assert.equal(ok(await bob.get(`/share/note/${id}`)).status, 'denied');
    const { sharedWith } = ok(await ann.post(`/share/note/${id}/users`, { username: 'bobTest' }));
    assert.equal(ok(await bob.get(`/share/note/${id}`)).status, 'ok');
    ok(await bob.put(`/share/note/${id}/content`, { title: 'no' }), 403);
    ok(await ann.put(`/share/note/${id}/settings`, { permission: 'edit' }));
    ok(await bob.put(`/share/note/${id}/content`, { content: doc('from bob') }));
    assert.deepEqual(ok(await ann.get(`/notes/${id}`)).content, doc('from bob'));
    ok(await bob.put(`/share/note/${id}/settings`, { visibility: 'public' }), 403);
    ok(await ann.delete(`/share/note/${id}/users/${sharedWith[0].userId}`));
    assert.equal(ok(await bob.get(`/share/note/${id}`)).status, 'denied');
    ok(await bob.put(`/share/note/${id}/content`, { title: 'no' }), 403);
  });
  test('sharing and opening are not edits: the date stays', async () => {
    const id = await shared('Dated');
    const date = async () => ok(await ann.get(`/notes/${id}`)).updatedAt;
    const before = await date();
    ok(await ann.put(`/share/note/${id}/settings`, { visibility: 'public', permission: 'edit' }));
    assert.equal(ok(await bob.get(`/share/note/${id}`)).status, 'ok');
    ok(await ann.post(`/share/note/${id}/users`, { username: 'eveTest' }));
    assert.equal(await date(), before);
    ok(await bob.put(`/share/note/${id}/content`, { title: 'Edited' }));
    assert.notEqual(await date(), before);
  });
  test('request, approve and deny access', async () => {
    const id = await shared('Ask');
    ok(await bob.post(`/share/note/${id}/request`));
    ok(await eve.post(`/share/note/${id}/request`));
    const { requests } = ok(await ann.get(`/share/note/${id}/settings`));
    const idOf = u => requests.find(r => r.username === u).userId;
    ok(await ann.post(`/share/note/${id}/requests/${idOf('bobTest')}/approve`));
    ok(await ann.delete(`/share/note/${id}/requests/${idOf('eveTest')}`));
    assert.equal(ok(await bob.get(`/share/note/${id}`)).status, 'ok');
    assert.equal(ok(await eve.get(`/share/note/${id}`)).status, 'denied');
  });
  test('public link and clone', async () => {
    const id = await shared('Public', { visibility: 'public' });
    assert.equal(ok(await bob.get(`/share/note/${id}`)).status, 'ok');
    assert.ok(ok(await bob.get('/share/shared-with-me')).some(x => x.id === id));
    ok(await bob.post(`/share/note/${id}/clone`), 403);
    ok(await ann.put(`/share/note/${id}/settings`, { allowClone: true }));
    const copy = ok(await bob.post(`/share/note/${id}/clone`), 201);
    assert.equal(ok(await bob.get(`/notes/${copy.id}`)).title, 'Public');
  });
  test('shared section: read its pages, add pages only with edit access', async () => {
    const s = ok(await ann.post('/sections', { title: 'Shared book' }), 201);
    const p = ok(await ann.post('/pages', { sectionId: s._id, title: 'One' }), 201);
    ok(await ann.post(`/share/section/${s._id}/users`, { username: 'bobTest' }));
    assert.equal(ok(await bob.get(`/share/section/${s._id}`)).pages.length, 1);
    assert.equal(ok(await bob.get(`/share/page/${p._id}`)).status, 'ok');
    ok(await bob.post(`/share/section/${s._id}/pages`, { title: 'Two' }), 403);
    ok(await ann.put(`/share/section/${s._id}/settings`, { permission: 'edit' }));
    ok(await bob.post(`/share/section/${s._id}/pages`, { title: 'Two' }), 201);
    assert.equal(ok(await ann.get(`/sections/${s._id}/pages`)).length, 2);
    ok(await eve.post(`/share/section/${s._id}/pages`, { title: 'x' }), 403);
  });
});

describe('vault gate', () => {
  test('being signed in is not enough to read vault data', async () => {
    const b64 = n => Buffer.alloc(n, 7).toString('base64');
    const box = { iv: b64(12), ct: b64(48) };
    const u = await register(server, 'vaultUser');
    assert.equal(ok(await u.get('/vault/status')).setup, false);
    ok(await u.get('/vault/items'), 404);
    ok(await u.post('/vault/setup', {
      kdf: { alg: 'argon2id', salt: b64(16), m: 65536, t: 3, p: 1 },
      wrappedKeyPwd: box, wrappedKeyRecovery: box, ecdhPublicKey: b64(65), wrappedEcdhPrivate: box,
    }), 201);
    ok(await u.get('/vault/items'));
    ok(await u.post('/vault/lock'));
    ok(await u.get('/vault/items'), 403);
    ok(await u.get('/vault/meta'), 403);
    await server.allowCodeReuse('vaultUser');
    ok(await u.post('/vault/stepup/totp', { code: await totp(u.secret) }));
    ok(await u.get('/vault/items'));
  });
});
