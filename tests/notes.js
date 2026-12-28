// Phase 4 checks: simple notes and Section books. The website, Windows and Android tests all run these same steps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doc } from './testServer.js';

const ok = res => { assert.ok(res.status < 300, JSON.stringify(res.data)); return res.data; };

// `ctx()` gives { page, home, user }: a signed-in screen, and the same user's own connection to the server.
// `phone`: a real Android screen. Requests go outside the page, so it cannot delay or block them; the page list is a
// slide-in panel; and pages are reordered from the menu instead of by mouse.
// `app`: a change is on the device first and reaches the server a moment later.
export function notesTests(ctx, { phone = false, app = false } = {}) {
  const newNote = async (title, content = doc('start')) => ok(await ctx().user.post('/notes', { title, content }));
  const newPage = async (sectionId, title, parentId = null) => ok(await ctx().user.post('/pages', { sectionId, title, parentId }));
  const newSection = async title => ok(await ctx().user.post('/sections', { title }));
  const stored = async (kind, id) => ok(await ctx().user.get(`/${kind}/${id}`));
  const textOf = async (kind, id) => (await stored(kind, id)).searchText;
  const until = async (check, what) => {
    for (let i = 0; i < 50; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 100)); }
    assert.fail(what);
  };
  const type = async text => { const { page } = ctx(); await page.locator('.tiptap').click(); await page.keyboard.press('Control+End'); await page.keyboard.insertText(text); };
  const tree = title => ctx().page.locator('[draggable]').filter({ hasText: title });
  const wide = () => (phone ? null : ctx().page.setViewportSize({ width: 1200, height: 800 }));
  const openList = async () => { if (phone && !await ctx().page.locator('[draggable]').count()) await ctx().page.getByRole('button', { name: 'Show sidebar' }).click(); };
  const openPage = async (title, id) => {
    const { page } = ctx();
    await openList();
    await tree(title).click();
    await page.waitForURL(`**/pages/${id}`);
    if (phone) await page.locator('[draggable]').first().waitFor({ state: 'detached' });
  };
  const menu = async (name, item) => {
    const { page } = ctx();
    await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };

  test('opening and clicking into notes and pages changes no dates', async () => {
    const { page, home } = ctx();
    const bodies = [
      {}, doc('plain'), doc('two', 'lines'),
      doc({ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'ends in a heading' }] }),
      doc({ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'ends in a list' }] }] }] }),
      doc({ type: 'drawingBlock', attrs: { drawingId: 'x', exportUrl: null } }),
      doc({ type: 'paragraph', content: [{ type: 'text', text: 'red', marks: [{ type: 'textStyle', attrs: { color: '#ff0000' } }] }] }),
      doc('8'), doc('9'), doc('10'),
    ];
    const notes = await Promise.all(bodies.map((b, i) => newNote(`Dated ${i}`, b)));
    const s = await newSection('Dated book');
    const p = await newPage(s._id, 'Dated page');
    const targets = [...notes.map(n => ['notes', n, `/simple/${n._id}`]), ['pages', p, `/sections/${s._id}/pages/${p._id}`]];
    for (const [, , path] of targets) {
      await page.goto(home + path);
      await page.locator('.tiptap').click({ position: { x: 5, y: 12 } });
      await page.waitForTimeout(1100); // longer than the wait before an autosave
    }
    for (const [kind, before] of targets) assert.equal((await stored(kind, before._id)).updatedAt, before.updatedAt, before.title);
  });

  test('typing and leaving at once keeps the text, and the list already shows it', async () => {
    const { page, home } = ctx();
    const n = await newNote('Leave me');
    await page.goto(`${home}/simple/${n._id}`);
    await page.getByPlaceholder('Title').fill('Left quickly');
    await type(' last words');
    await page.getByRole('button', { name: 'NOTES' }).click();
    await page.getByText('Left quickly').click();
    await page.locator('.tiptap', { hasText: 'last words' }).waitFor();
    if (app) await until(async () => /start last words/.test(await textOf('notes', n._id)), 'The last words were not sent');
    else assert.match(await textOf('notes', n._id), /start last words/);
    await type(' and Back');
    await page.goBack();
    await until(async () => /and Back/.test(await textOf('notes', n._id)), 'Back lost the last words');
  });

  test('switching pages at once saves the first page and never mixes the two', async () => {
    const { page, home } = ctx();
    const s = await newSection('Switching');
    const [a, b] = [await newPage(s._id, 'Page A'), await newPage(s._id, 'Page B')];
    await wide();
    await page.goto(`${home}/sections/${s._id}/pages/${a._id}`);
    await type('only in A');
    await openPage('Page B', b._id);
    await type('only in B');
    await openPage('Page A', a._id);
    await page.locator('.tiptap', { hasText: 'only in A' }).waitFor();
    await until(async () => (await textOf('pages', b._id)).trim() === 'only in B', 'Page B is wrong');
    await until(async () => (await textOf('pages', a._id)).trim() === 'only in A', 'Page A is wrong');
  });

  test('a slow save cannot overwrite newer text', { skip: phone }, async () => {
    const { page, home } = ctx();
    const n = await newNote('Slow');
    let held = false;
    // Before opening the note: the Windows app only lets a test hold requests back after a page load
    await page.route('**/api/notes/*', async route => {
      if (route.request().method() === 'PUT' && !held) { held = true; await new Promise(r => setTimeout(r, 2500)); }
      await route.continue();
    });
    await page.goto(`${home}/simple/${n._id}`);
    await type(' one');
    await until(() => held, 'Nothing was sent');
    await type(' two');
    await page.getByRole('button', { name: 'NOTES' }).click();
    await page.getByText('Slow', { exact: true }).click();
    await page.locator('.tiptap', { hasText: 'one two' }).waitFor();
    await page.unrouteAll({ behavior: 'wait' });
    await until(async () => /start one two/.test(await textOf('notes', n._id)), 'The newer text is not on the server');
  });

  test('a failed save says so, keeps the text and saves by itself later', { skip: phone }, async () => {
    const { page, home } = ctx();
    const n = await newNote('Failing');
    await page.route('**/api/notes/*', route => (route.request().method() === 'PUT' ? route.abort() : route.continue()));
    await page.goto(`${home}/simple/${n._id}`);
    await type(' kept');
    await (app ? page.getByText('1 CHANGE WAITING') : page.getByRole('alert').getByText('NOT SAVED')).waitFor();
    await page.unrouteAll({ behavior: 'wait' });
    await page.getByText(/^SAVED/).waitFor({ timeout: 15000 });
    await until(async () => /start kept/.test(await textOf('notes', n._id)), 'It was not saved later');
  });

  test('simple notes: create, format, rename and delete', async () => {
    const { page, home, user } = ctx();
    await page.goto(`${home}/simple`);
    await page.getByRole('button', { name: 'NEW NOTE' }).click();
    await page.waitForURL(/simple\/[a-f0-9]{24}/);
    const id = page.url().split('/').pop();
    await page.getByPlaceholder('Title').fill('Made here');
    const wanted = [['H1', 'heading'], ['H2', 'heading'], ['H3', 'heading'], ['List', 'bulletList'], ['1. List', 'orderedList']];
    for (const [button, node] of wanted) {
      await page.locator('.tiptap').click();
      await page.keyboard.press('Control+a');
      await page.keyboard.insertText(button);
      await page.getByRole('button', { name: button, exact: true }).click();
      await until(async () => (await stored('notes', id)).content?.content?.[0].type === node, `${button} was not saved`);
      await page.getByRole('button', { name: button, exact: true }).click(); // off again
    }
    await page.waitForTimeout(200); // the toolbar gives the focus back a moment later
    await page.keyboard.press('Control+a');
    for (const b of ['B', 'I', 'U']) await page.getByRole('button', { name: b, exact: true }).click();
    await until(async () => (await stored('notes', id)).content?.content?.[0].content?.[0].marks?.length === 3, 'Bold, italic and underline were not saved');
    await page.getByRole('button', { name: 'NOTES' }).click();
    await menu('Made here', 'Rename');
    await page.getByLabel('Note name').fill('Renamed');
    await page.keyboard.press('Enter');
    await until(async () => (await stored('notes', id)).title === 'Renamed', 'The new name was not saved');
    assert.match(await textOf('notes', id), /1\. List/);
    await menu('Renamed', 'Delete');
    await page.getByRole('button', { name: 'CONFIRM' }).click();
    await page.getByText('Renamed', { exact: true }).waitFor({ state: 'detached' });
    await until(async () => (await user.get(`/notes/${id}`)).status === 404, 'The note was not deleted');
  });

  test('sections and pages: create, sub-page, rename, reorder, drag, hide the list and delete', async () => {
    const { page, home, user } = ctx();
    await wide();
    await page.goto(`${home}/sections`);
    await page.getByRole('button', { name: 'NEW SECTION' }).first().click();
    await page.getByRole('dialog').or(page.locator('body')).locator('input').last().fill('My book');
    await page.keyboard.press('Enter');
    await page.waitForURL(/sections\/[a-f0-9]{24}/);
    const sid = page.url().split('/').pop();
    const pages = async () => ok(await user.get(`/sections/${sid}/pages`));
    const order = async parentId => (await pages()).filter(p => String(p.parentId) === String(parentId)).sort((x, y) => x.order - y.order).map(p => p.title).join();
    const create = async title => { await page.getByPlaceholder('Untitled', { exact: true }).fill(title); await page.getByRole('button', { name: 'CREATE', exact: true }).click(); await until(async () => await page.getByPlaceholder('Page title').inputValue({ timeout: 500 }).catch(() => '') === title, `${title} did not open`); await openList(); await tree(title).waitFor(); };
    if (phone) await page.getByRole('button', { name: 'Show sidebar' }).click(); // still empty
    for (const t of ['One', 'Two', 'Three']) { await page.getByRole('button', { name: 'NEW PAGE' }).first().click(); await create(t); }
    await menu('One', 'New sub-page');
    await create('Inside');
    await page.getByText('PAGE · DEPTH 1').waitFor();
    await until(async () => (await pages()).length === 4, 'Not every page was saved');
    const one = (await pages()).find(p => p.title === 'One');
    assert.equal(await order(one._id), 'Inside');
    await menu('Two', 'Rename');
    await page.getByLabel('Page name').fill('Second');
    await page.keyboard.press('Enter');
    await until(async () => await order(null) === 'One,Second,Three', 'Rename was not saved');
    await menu('Second', 'Move up');
    await until(async () => await order(null) === 'Second,One,Three', 'Move up was not saved');
    if (!phone) {
      await tree('Three').dragTo(tree('Second'), { targetPosition: { x: 60, y: 3 } });
      await until(async () => await order(null) === 'Three,Second,One', 'Dragging was not saved');
      await page.getByRole('button', { name: 'Minimize sidebar' }).click();
      await page.getByRole('button', { name: 'Show sidebar' }).click();
      await page.waitForTimeout(400); // the list slides in, and moving closes an open menu
    }
    await menu('One', 'Delete');
    await page.getByText('and all its sub-pages?').waitFor();
    assert.equal((await pages()).length, 4, 'Deleted before the confirmation');
    await page.getByRole('button', { name: 'CONFIRM' }).click();
    await until(async () => (await pages()).map(p => p.title).sort().join() === 'Second,Three', 'The sub-page was not deleted');
    if (!phone) await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`${home}/sections/${sid}`);
    await page.getByRole('button', { name: 'OPEN PAGES' }).click();
    await tree('Second').click();
    await page.locator('.tiptap').waitFor();
    assert.equal(await tree('Second').count(), 0, 'The page panel stayed open');
    await page.goto(`${home}/sections`);
    await menu('My book', 'Rename');
    await page.locator('.card-rename-input').fill('Our book');
    await page.keyboard.press('Enter');
    await until(async () => ok(await user.get('/sections')).some(s => s.title === 'Our book'), 'The section name was not saved');
    await menu('Our book', 'Delete');
    await page.getByRole('button', { name: 'CONFIRM' }).click();
    await until(async () => !ok(await user.get('/sections')).some(s => s._id === sid), 'The section was not deleted');
  });

  test('a section with 4 levels and 100 large pages stays quick', async () => {
    const { page, home, user } = ctx();
    const s = await newSection('Big book');
    const body = doc(...Array.from({ length: 200 }, (_, i) => `Line ${i} with some ordinary words in it`));
    const levels = [[null], [], [], [], []];
    for (let i = 0; i < 100; i++) {
      const level = i < 10 ? 0 : i < 40 ? 1 : i < 70 ? 2 : 3;
      const p = await newPage(s._id, `P${i}`, levels[level][i % levels[level].length]);
      levels[level + 1].push(p._id);
      ok(await user.put(`/pages/${p._id}`, { content: body }));
    }
    const list = await user.get(`/sections/${s._id}/pages`);
    assert.equal(ok(list).length, 100);
    assert.ok(JSON.stringify(list.data).length < 100_000, 'The page list carries every page\'s text');
    await wide();
    await page.goto(`${home}/sections/${s._id}`);
    if (phone) await page.getByRole('button', { name: 'Show sidebar' }).click();
    await tree('P1').first().waitFor();
    const start = Date.now();
    await tree(/^P0$/).click();
    await page.locator('.tiptap', { hasText: 'Line 199' }).waitFor();
    assert.ok(Date.now() - start < 2000, `Opening a page took ${Date.now() - start} ms`);
  });
}
