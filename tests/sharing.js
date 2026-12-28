// Phase 6 checks: sharing between two people. Shared by the website, Windows and phone tests, like notes.js.
// The screen is one person; the other one, `friend`, talks to the server directly.
import { describe, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { doc, register } from './testServer.js';

const ok = res => { assert.ok(res.status < 300, JSON.stringify(res.data)); return res.data; };

// `ctx()` as in media.js. `site`: the website address that share links must carry.
export const sharingTests = (ctx, { phone = false, app = false, site } = {}) => describe('sharing', () => {
  let friend;
  before(async () => { friend = await register(ctx().server, 'friendPerson'); });
  const until = async (check, what) => {
    for (let i = 0; i < 60; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 100)); }
    assert.fail(what);
  };
  const button = (name, exact = true) => ctx().page.getByRole('button', { name, exact });
  const go = path => ctx().page.goto(ctx().home + path);
  const said = () => ctx().page.waitForEvent('dialog').then(async d => { await d.accept(); return d.message(); });
  const rights = async (type, id) => ok(await ctx().user.get(`/share/${type}/${id}/settings`));
  const theirs = async (type, title, settings = {}) => {
    const d = ok(await friend.post(type === 'note' ? '/notes' : '/sections', { title, content: doc('start') }));
    ok(await friend.put(`/share/${type}/${d._id}/settings`, settings));
    ok(await friend.post(`/share/${type}/${d._id}/users`, { username: ctx().user.username }));
    return d._id;
  };
  const type = async text => { const { page } = ctx(); await page.locator('.tiptap').click(); await page.keyboard.press('Control+End'); await page.keyboard.insertText(text); };

  test('share a note from the screen: people, view or edit, public, clone, remove', async () => {
    const { page, user } = ctx();
    const n = ok(await user.post('/notes', { title: 'Mine', content: doc('start') }));
    const access = async () => ok(await friend.get(`/share/note/${n._id}`)).status;
    assert.equal(await access(), 'denied');
    await go(`/simple/${n._id}`);
    await button('SHARE').click();
    await page.getByText('SHARE LINK').waitFor();
    assert.equal(await page.locator('input[readonly]').inputValue(), `${site}/shared/note/${n._id}`);
    const name = page.getByPlaceholder('Add by username');
    await name.fill('nobodyHere');
    await button('ADD').click();
    await page.getByText('USER NOT FOUND').waitFor();
    await name.fill('friendPerson');
    await button('ADD').click();
    await page.getByText('@friendPerson').waitFor();
    assert.equal(await access(), 'ok');
    assert.equal((await friend.put(`/share/note/${n._id}/content`, { title: 'Hacked' })).status, 403);
    assert.equal((await friend.put(`/notes/${n._id}`, { title: 'Hacked' })).status, 404);
    await button('EDIT').click();
    await until(async () => (await rights('note', n._id)).permission === 'edit', 'Edit was not saved');
    ok(await friend.put(`/share/note/${n._id}/content`, { content: doc('from a friend') }));
    assert.equal((await friend.post(`/share/note/${n._id}/clone`)).status, 403);
    await button('Enable cloning').click();
    await until(async () => (await rights('note', n._id)).allowClone, 'Clone was not saved');
    ok(await friend.post(`/share/note/${n._id}/clone`));
    await button('Remove access for friendPerson').click();
    await page.getByText('No one has been added yet.').waitFor();
    assert.equal(await access(), 'denied');
    assert.equal((await friend.put(`/share/note/${n._id}/content`, { title: 'Hacked' })).status, 403);
    await button('PUBLIC').click();
    await until(async () => await access() === 'ok', 'Public did not open it');
    await button('PRIVATE').click();
    await until(async () => await access() === 'denied', 'Private did not close it');
  });

  test('requests: the count shows at home; approve one, deny the other', async () => {
    const { page, user } = ctx();
    const [a, b] = [ok(await user.post('/notes', { title: 'Ask A' })), ok(await user.post('/notes', { title: 'Ask B' }))];
    for (const n of [a, b]) ok(await friend.post(`/share/note/${n._id}/request`));
    await go('/');
    await page.getByText('2 ACCESS REQUESTS PENDING').waitFor();
    for (const [n, answer, result] of [[a, 'APPROVE', 'ok'], [b, 'DENY', 'denied']]) {
      await go(`/simple/${n._id}`);
      await button('SHARE', false).first().click();
      await page.getByText('PENDING REQUESTS (1)').waitFor();
      await button(answer).click();
      await page.getByText('PENDING REQUESTS (1)').waitFor({ state: 'detached' });
      assert.equal(ok(await friend.get(`/share/note/${n._id}`)).status, result);
    }
    await go('/');
    await page.getByText('Simple Mode').waitFor();
    await page.waitForTimeout(500);
    assert.equal(await page.getByText(/ACCESS REQUESTS? PENDING/).count(), 0);
  });

  test('asking for a private note, and opening it once the owner agrees', async () => {
    const { page, user } = ctx();
    const n = ok(await friend.post('/notes', { title: 'Private one', content: doc('secret words') }));
    await go(`/shared/note/${n._id}`);
    await button('REQUEST ACCESS').click();
    await page.getByText(/REQUEST SENT/).waitFor();
    assert.equal(await page.getByText('secret words').count(), 0);
    const { requests } = ok(await friend.get(`/share/note/${n._id}/settings`));
    assert.equal(requests[0].username, user.username);
    ok(await friend.post(`/share/note/${n._id}/requests/${requests[0].userId}/approve`));
    await go('/shared');
    await page.getByText('Private one').click();
    await page.locator('.tiptap', { hasText: 'secret words' }).waitFor();
  });

  test('view only cannot type; edit saves; losing edit or all access says so', async () => {
    const { page, user } = ctx();
    const id = await theirs('note', 'Rights');
    await go(`/shared/note/${id}`);
    await page.getByText('VIEW ONLY').waitFor();
    assert.equal(await page.locator('.tiptap').getAttribute('contenteditable'), 'false');
    assert.equal(await button('Draw').count() + await button('Image').count(), 0);
    ok(await friend.put(`/share/note/${id}/settings`, { permission: 'edit' }));
    await page.reload();
    await page.getByText('CAN EDIT').waitFor();
    await type(' mine');
    const text = async () => ok(await friend.get(`/notes/${id}`)).searchText;
    await until(async () => /start mine/.test(await text()), 'The owner does not see the edit');
    ok(await friend.put(`/share/note/${id}/settings`, { permission: 'view' }));
    const message = said();
    await type(' too late');
    assert.match(await message, /view only.*not saved/);
    await page.getByText('VIEW ONLY').waitFor();
    assert.equal(await page.locator('.tiptap').getAttribute('contenteditable'), 'false');
    assert.match(await page.locator('.tiptap').innerText(), /too late/); // can still be copied
    assert.doesNotMatch(await text(), /too late/);
    ok(await friend.put(`/share/note/${id}/settings`, { permission: 'edit' }));
    await page.reload();
    await page.getByText('CAN EDIT').waitFor();
    const { sharedWith } = ok(await friend.get(`/share/note/${id}/settings`));
    ok(await friend.delete(`/share/note/${id}/users/${sharedWith.find(u => u.username === user.username).userId}`));
    await type(' removed');
    await page.getByText('YOUR ACCESS WAS CHANGED BY THE OWNER').waitFor();
    assert.doesNotMatch(await text(), /removed/);
  });

  test('a shared section: read, add a page the owner sees, and clone all of it', async () => {
    const { page, user } = ctx();
    const id = await theirs('section', 'Shared book', { permission: 'edit', allowClone: true });
    const top = ok(await friend.post('/pages', { sectionId: id, title: 'First page' }));
    ok(await friend.post('/pages', { sectionId: id, title: 'Below it', parentId: top._id }));
    await go(`/shared/section/${id}`);
    await page.getByText('2 PAGES').waitFor();
    await button('NEW PAGE').click();
    await page.waitForURL(/\/shared\/page\//);
    await page.getByPlaceholder('Title').fill('From a guest');
    await type('hello owner');
    await until(async () => ok(await friend.get(`/sections/${id}/pages`)).some(p => p.title === 'From a guest'), 'The owner does not see the page');
    await go(`/shared/section/${id}`);
    await button('CLONE').click();
    await page.waitForURL(/\/sections\/[0-9a-f]{24}$/);
    const copy = ok(await user.get(`/sections/${page.url().split('/').pop()}/pages`));
    assert.deepEqual(copy.map(p => p.title).sort(), ['Below it', 'First page', 'From a guest']);
    assert.equal(copy.find(p => p.title === 'Below it').parentId, copy.find(p => p.title === 'First page')._id);
  });

  test('without a connection nothing claims to be deleted, empty or changed', { skip: phone }, async () => {
    const { page, user } = ctx();
    const id = await theirs('note', 'Far away');
    const n = ok(await user.post('/notes', { title: 'Mine offline' }));
    // Set before the page opens: the Windows app only notices a block that is there from the start
    let cut = false;
    await page.route('**/api/share/**', r => (cut ? r.abort() : r.continue()));
    await go(`/simple/${n._id}`);
    await button('SHARE').click();
    await button('PUBLIC').waitFor();
    cut = true;
    await button('PUBLIC').click();
    await page.getByText('Nothing was changed').waitFor();
    assert.equal(await button('PRIVATE').getAttribute('aria-pressed'), 'true');
    await go('/shared');
    // The apps show the list as it was the last time
    await (app ? page.getByText('Shared with me') : page.getByText('Could not load what is shared with you')).waitFor();
    assert.equal(await page.getByText('Nothing shared with you yet').count(), 0);
    await go(`/shared/note/${id}`);
    await page.getByText('Could not open this').waitFor();
    assert.equal(await page.getByText(/deleted/).count(), 0);
    cut = false;
    await button('TRY AGAIN').click();
    await page.locator('.tiptap', { hasText: 'start' }).waitFor();
    await page.unroute('**/api/share/**');
  });
});
