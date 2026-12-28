// Phase 8 checks: the same thing changed in two places. The Windows and Android tests run these same steps.
import { beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { doc } from './testServer.js';

const ok = res => { assert.ok(res.status < 300, JSON.stringify(res.data)); return res.data; };

// `ctx()` as in offline.js; `user` works on the server like a second device
export const conflictTests = ctx => describe('conflicts', () => {
  const until = async (check, what) => {
    for (let i = 0; i < 150; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 100)); }
    assert.fail(what);
  };
  const go = async path => { await ctx().page.getByText('SAVING…').waitFor({ state: 'detached' }); await ctx().page.goto(ctx().home + path); };
  const button = name => ctx().page.getByRole('button', { name, exact: true });
  const read = async (kind, id) => ok(await ctx().user.get(`/${kind}/${id}`));
  const texts = async id => (await read('notes', id)).content.content.map(b => b.content?.[0]?.text || '');
  const kept = async (title, suffix) => ok(await ctx().user.get('/notes')).filter(n => n.title === `${title} (${suffix})`);
  const syncNow = async () => { ctx().link.mode = 'up'; await ctx().page.evaluate(() => dispatchEvent(new Event('online'))); };
  const say = (part, side) => ctx().page.getByRole('group', { name: part }).getByRole('button', { name: side });
  // Changes paragraph `at` here without a connection, and the note there as `there`
  const disagree = async (title, lines, at, typed, there) => {
    const { page, user, link } = ctx();
    link.mode = 'up';
    const n = ok(await user.post('/notes', { title, content: doc(...lines) }));
    await go(`/simple/${n._id}`);
    await page.locator('.tiptap p', { hasText: lines[at] }).click();
    link.mode = 'down';
    await page.keyboard.press('End');
    await page.keyboard.insertText(typed);
    await page.getByText('1 CHANGE WAITING').waitFor();
    ok(await user.put(`/notes/${n._id}`, there));
    await syncNow();
    await page.getByText('1 CHANGED IN TWO PLACES').waitFor();
    return n._id;
  };
  const choose = async title => { await button('CHOOSE').click(); await ctx().page.getByRole('button', { name: new RegExp(`${title}.*CHOOSE`) }).click(); await button('KEEP MINE').waitFor(); };

  beforeEach(() => { ctx().link.mode = 'up'; ctx().page.setDefaultTimeout(12000); });

  test('part by part: one-sided changes are chosen beforehand, then preview and save', async () => {
    const { page, user } = ctx();
    const id = await disagree('Parts', ['one', 'two', 'three'], 0, ' mine', { content: doc('one online', 'two', 'three online') });
    // Others go on syncing meanwhile, and nothing was overwritten
    const other = ok(await user.post('/notes', { title: 'Not in the way' }));
    await go(`/simple/${other._id}`);
    await page.locator('.tiptap').click();
    await page.keyboard.insertText('still syncs');
    await until(async () => (await read('notes', other._id)).searchText === 'still syncs', 'Another note was held up');
    assert.deepEqual(await texts(id), ['one online', 'two', 'three online']);
    await choose('Parts');
    assert.equal(await button('PREVIEW').isDisabled(), true);
    assert.equal(await say('Part 2 of 2', 'ONLINE').getAttribute('aria-pressed'), 'true');
    assert.equal(await say('Part 1 of 2', 'THIS DEVICE').locator('ins').innerText().then(t => t.trim()), 'mine');
    await say('Part 1 of 2', 'THIS DEVICE').click();
    await button('PREVIEW').click();
    await page.locator('.tiptap', { hasText: 'one mine' }).waitFor();
    await button('SAVE').click();
    await until(async () => (await texts(id)).join() === 'one mine,two,three online', 'The merged note did not arrive');
    await page.getByText('IN TWO PLACES').waitFor({ state: 'detached' });
    await page.locator('.tiptap', { hasText: 'one mine' }).waitFor();
    // Both versions that were not taken as they were are still there
    await go('/conflicts');
    await until(async () => await page.getByRole('button', { name: /Restore Parts/ }).count() === 2, 'The other versions were not kept');
    await page.getByRole('button', { name: /Restore Parts/ }).first().click();
    await until(async () => (await kept('Parts', 'older version')).length === 1, 'The older version did not become a note');
  });

  test('keep mine, keep online, keep both', async () => {
    const { page } = ctx();
    for (const [name, here, copies] of [['KEEP MINE', 'text here', 0], ['KEEP ONLINE', 'there', 0], ['KEEP BOTH', 'there', 1]]) {
      const id = await disagree(name.toLowerCase(), ['text'], 0, ' here', { content: doc('there') });
      await choose(name.toLowerCase());
      await button(name).click();
      await page.getByText('IN TWO PLACES').waitFor({ state: 'detached' });
      await until(async () => (await texts(id)).join() === here, `${name}: wrong text`);
      await until(async () => (await kept(name.toLowerCase(), 'from this device')).length === copies, `${name}: wrong number of copies`);
      if (copies) await until(async () => (await read('notes', (await kept(name.toLowerCase(), 'from this device'))[0]._id)).searchText === 'text here', 'The copy is wrong');
      await page.locator('.tiptap', { hasText: here }).waitFor();
    }
  });

  test('a title changed in two places; and one changed again while choosing', async () => {
    const { page, user, link } = ctx();
    const n = ok(await user.post('/notes', { title: 'Name', content: doc('x') }));
    await go(`/simple/${n._id}`);
    await page.locator('.tiptap', { hasText: 'x' }).waitFor();
    link.mode = 'down';
    await page.getByPlaceholder('Title').fill('Name here');
    await page.getByText('1 CHANGE WAITING').waitFor();
    ok(await user.put(`/notes/${n._id}`, { title: 'Name there' }));
    await syncNow();
    await choose('Name here');
    ok(await user.put(`/notes/${n._id}`, { title: 'Name third', content: doc('x', 'third device') }));
    await button('KEEP MINE').click(); // it does not know yet, so the server refuses once more
    await until(async () => await page.getByText('Changed in two places').count() || await page.getByText('CHANGED IN TWO PLACES').count(), 'The third change was overwritten');
    assert.equal((await read('notes', n._id)).title, 'Name third');
    await go(`/conflicts/${n._id}`);
    await say('Part 1 of 1', 'ONLINE').locator('ins', { hasText: 'third' }).waitFor();
    // Now with the screen open: it notices by itself
    ok(await user.put(`/notes/${n._id}`, { title: 'Name fourth' }));
    await syncNow();
    await page.getByText('It was changed online again').waitFor();
    await button('KEEP MINE').click();
    await until(async () => (await read('notes', n._id)).title === 'Name here', 'My title did not arrive');
    assert.deepEqual(await texts(n._id), ['x', 'third device']);
  });

  test('typing in the very moment a change arrives overwrites nothing', async () => {
    const { page, user } = ctx();
    const n = ok(await user.post('/notes', { title: 'Same moment', content: doc('start') }));
    await go(`/simple/${n._id}`);
    await page.locator('.tiptap p', { hasText: 'start' }).click();
    await page.keyboard.press('End');
    ok(await user.put(`/notes/${n._id}`, { title: 'Renamed there', content: doc('start there') }));
    // Typed first, and the sync comes before the 0.9 s until it is stored
    await page.keyboard.insertText(' here');
    await syncNow();
    await page.getByText('1 CHANGED IN TWO PLACES').waitFor();
    await until(async () => await page.getByPlaceholder('Title').inputValue() === 'Renamed there', 'The new title is not shown');
    assert.deepEqual(await texts(n._id), ['start there']);
    assert.equal((await read('notes', n._id)).title, 'Renamed there');
    await choose('Renamed there');
    await button('KEEP ONLINE').click();
    await page.locator('.tiptap', { hasText: 'start there' }).waitFor();
  });

  test('deleted here but written there: it comes back, with everything below it', async () => {
    const { page, user, link } = ctx();
    const s = ok(await user.post('/sections', { title: 'Trip' }));
    const top = ok(await user.post('/pages', { sectionId: s._id, title: 'Plan' }));
    const under = ok(await user.post('/pages', { sectionId: s._id, title: 'Hotels', parentId: top._id }));
    await go('/sections');
    await page.getByText('Trip').waitFor();
    link.mode = 'down';
    await button('Options for Trip').click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await button('CONFIRM').click();
    await page.getByText('Trip', { exact: true }).waitFor({ state: 'detached' });
    ok(await user.put(`/pages/${under._id}`, { content: doc('booked') }));
    await syncNow();
    await page.getByText(/“Trip” was changed on another device/).waitFor();
    await page.getByText('Trip', { exact: true }).waitFor();
    await button('OK').click();
    assert.equal((await read('pages', under._id)).searchText, 'booked');
    await go(`/sections/${s._id}/pages/${under._id}`);
    await page.locator('.tiptap', { hasText: 'booked' }).waitFor();
    // With nothing new there, the same delete goes through
    await go('/sections');
    await button('Options for Trip').click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await button('CONFIRM').click();
    await until(async () => (await user.get(`/pages/${under._id}`)).status === 404, 'The second delete did not arrive');
  });

  test('a drawing changed in two places: both can be kept', async () => {
    const { page, user, link } = ctx();
    const line = (id, x) => ({ id, type: 'rectangle', x, y: 100, width: 80, height: 60, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: 'a0' });
    const d = ok(await user.post('/drawings', { sceneData: { elements: [line('base', 100)] } }));
    const n = ok(await user.post('/notes', { title: 'Sketch', content: doc('see', { type: 'drawingBlock', attrs: { drawingId: d._id, exportUrl: null, width: '100%' } }) }));
    await go(`/simple/${n._id}`);
    await page.getByTitle('Edit drawing').click();
    const canvas = page.locator('.excalidraw canvas.interactive');
    await canvas.waitFor({ timeout: 20000 });
    link.mode = 'down';
    await page.locator('.excalidraw [data-testid="toolbar-freedraw"]').first().click({ force: true });
    const b = await canvas.boundingBox();
    await page.mouse.move(b.x + b.width * 0.4, b.y + b.height * 0.5); await page.mouse.down(); await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.6, { steps: 5 }); await page.mouse.up();
    await button('SAVE & CLOSE').click();
    await page.getByText(/CHANGES? WAITING/).waitFor();
    ok(await user.put(`/drawings/${d._id}`, { sceneData: { elements: [line('base', 100), line('there', 300)] } }));
    await syncNow();
    await choose('Drawing');
    await button('KEEP BOTH').click();
    await until(async () => (await kept('Drawing', 'from this device')).length === 1, 'My drawing is gone');
    assert.deepEqual((await read('drawings', d._id)).sceneData.elements.map(e => e.id), ['base', 'there']);
    const [copy] = await kept('Drawing', 'from this device');
    await until(async () => (await read('notes', copy._id)).content.content?.length, 'The copy is empty');
    const { drawingId } = (await read('notes', copy._id)).content.content[0].attrs;
    const { elements } = (await read('drawings', drawingId)).sceneData;
    assert.deepEqual(elements.map(e => e.type), ['rectangle', 'freedraw']);
  });
});
