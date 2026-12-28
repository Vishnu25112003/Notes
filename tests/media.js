// Phase 5 checks: images, drawing, AI, search and export. Shared by the website, Windows and phone tests, like notes.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { randomFillSync } from 'node:crypto';
import { doc } from './testServer.js';

const ok = res => { assert.ok(res.status < 300, JSON.stringify(res.data)); return res.data; };
const text = t => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });

// A real PNG of random dots, which cannot be compressed: 3 bytes per dot
export function photo(width, height) {
  const rows = randomFillSync(Buffer.alloc((width * 3 + 1) * height));
  for (let y = 0; y < height; y++) rows[y * (width * 3 + 1)] = 0;
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

// `ctx()` as in notes.js, plus the test `server`. `phone`: requests go outside the page, so it cannot block them.
// `app`: images and drawings are kept on the device first (offline.js has the checks without a connection).
// `exported(press)`: presses a format button and gives back { name, body } of the file it makes.
export function mediaTests(ctx, { phone = false, app = false, exported } = {}) {
  const until = async (check, what) => {
    for (let i = 0; i < 80; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 100)); }
    assert.fail(what);
  };
  const newNote = async (title, content = doc('start')) => ok(await ctx().user.post('/notes', { title, content }));
  const blocks = async id => ok(await ctx().user.get(`/notes/${id}`)).content.content.map(b => b.type);
  const open = async n => { const { page, home } = ctx(); await page.getByText('SAVING…').waitFor({ state: 'detached' }); await page.goto(`${home}/simple/${n._id}`); await page.locator('.tiptap').waitFor(); };
  const button = name => ctx().page.getByRole('button', { name, exact: true });
  const canvasReady = () => ctx().page.locator('.excalidraw canvas.interactive').waitFor({ timeout: 20000 });
  // A line across the middle of the canvas, with the pen
  const draw = async (dy = 0) => {
    const { page } = ctx();
    await page.locator('.excalidraw [data-testid="toolbar-freedraw"]').first().click({ force: true });
    const box = await page.locator('.excalidraw canvas.interactive').boundingBox();
    const [x, y] = [box.x + box.width * 0.3, box.y + box.height * 0.5 + dy];
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(x + i * 8, y + (i % 2) * 12);
    await page.mouse.up();
  };
  const scene = async id => ok(await ctx().user.get(`/drawings/${id}`)).sceneData;
  const newDrawing = async title => { const d = ok(await ctx().user.post('/drawings', {})); return [d._id, await newNote(title, doc('start', { type: 'drawingBlock', attrs: { drawingId: d._id } }))]; };

  test('a large photo is made smaller, added, resized and removed', async () => {
    const { page, server } = ctx();
    const n = await newNote('With photo');
    await open(n);
    const big = photo(3000, 1300);
    assert.ok(big.length > 11e6);
    await page.locator('input[type=file]').first().setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: big });
    await page.locator('.image-block-wrapper').waitFor({ timeout: 30000 });
    await until(async () => (await blocks(n._id)).includes('imageBlock'), 'The image was not saved');
    assert.ok(server.uploads.at(-1) < 10e6, `Sent ${server.uploads.at(-1)} bytes`);
    const handle = await page.getByTitle('Drag to resize').boundingBox();
    await page.mouse.move(handle.x + 11, handle.y + 11);
    await page.mouse.down();
    await page.mouse.move(handle.x - 100, handle.y + 11, { steps: 4 });
    await page.mouse.up();
    await until(async () => { const b = ok(await ctx().user.get(`/notes/${n._id}`)).content.content.find(x => x.type === 'imageBlock'); return parseFloat(b.attrs.width) < 95; }, 'The new size was not saved');
    await page.getByTitle('Remove image').click();
    await button('CONFIRM').click();
    await until(async () => !(await blocks(n._id)).includes('imageBlock'), 'The image was not removed');
  });

  test('a second picture and typing after it do not replace the first', async () => {
    const { page } = ctx();
    const n = await newNote('Two photos');
    await open(n);
    await page.locator('.tiptap p').click(); // a phone only takes typing after a tap
    await page.keyboard.press('End');
    for (const count of [1, 2]) {
      await page.locator('input[type=file]').first().setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: photo(20, 20) });
      await until(async () => await page.locator('.image-block-wrapper').count() === count, `Not ${count} pictures`);
    }
    await page.keyboard.insertText('below');
    await until(async () => { const t = await blocks(n._id); return t.filter(x => x === 'imageBlock').length === 2 && /below/.test(ok(await ctx().user.get(`/notes/${n._id}`)).searchText); }, 'A picture or the text is missing');
  });

  test('without a connection an image is refused with a clear message, and the note stays', { skip: phone || app }, async () => {
    const { page } = ctx();
    const n = await newNote('No connection');
    await page.route('**/api/upload/**', r => r.abort());
    await open(n);
    const said = page.waitForEvent('dialog').then(async d => { await d.accept(); return d.message(); });
    await page.locator('input[type=file]').first().setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: photo(20, 20) });
    assert.match(await said, /No internet connection/);
    await page.unrouteAll({ behavior: 'wait' });
    assert.equal(await page.locator('.tiptap').innerText(), 'start');
  });

  test('a drawing is made, saved with a preview, edited again and deleted', async () => {
    const { page, user } = ctx();
    const n = await newNote('Sketch');
    await open(n);
    await page.locator('.tiptap').click();
    await button('Draw').click();
    await canvasReady();
    await draw();
    await button('SAVE & CLOSE').click();
    await page.locator('.drawing-block-wrapper img').waitFor();
    await until(async () => (await blocks(n._id)).includes('drawingBlock'), 'The drawing is not in the note');
    const id = ok(await user.get(`/notes/${n._id}`)).content.content.find(b => b.type === 'drawingBlock').attrs.drawingId;
    await until(async () => (await scene(id))?.elements?.length === 1, 'The line was not saved');
    await page.getByTitle('Edit drawing').click();
    await canvasReady();
    await page.waitForTimeout(500);
    await draw(60);
    await button('CLOSE').click();
    await page.getByText('Close without saving?').waitFor();
    await button('CANCEL').click();
    await button('SAVE').click();
    await until(async () => (await scene(id)).elements.length === 2, 'The second line was not saved');
    await button('SAVE').waitFor();
    await button('CLOSE').click();
    await page.locator('.excalidraw').waitFor({ state: 'detached' });
    await page.getByTitle('Delete drawing').click();
    await button('CONFIRM').click();
    await until(async () => (await user.get(`/drawings/${id}`)).status === 404, 'The drawing was not deleted');
  });

  test('a picture inside a drawing is still there after saving', async () => {
    const { page, user } = ctx();
    const [id, n] = await newDrawing('Picture in drawing');
    const dataURL = `data:image/png;base64,${photo(8, 8).toString('base64')}`;
    const element = { type: 'image', id: 'pic', fileId: 'f1', status: 'saved', x: 50, y: 50, width: 80, height: 80, version: 1, versionNonce: 1, seed: 1, angle: 0, scale: [1, 1], strokeColor: 'transparent', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid', roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, boundElements: null, updated: 1, link: null, locked: false, isDeleted: false };
    ok(await user.put(`/drawings/${id}`, { sceneData: { elements: [element], appState: {}, files: { f1: { id: 'f1', mimeType: 'image/png', dataURL, created: 1 } } } }));
    await open(n);
    await page.getByTitle('Edit drawing').click();
    await canvasReady();
    await page.waitForTimeout(500);
    await draw(90);
    await button('SAVE & CLOSE').click();
    await page.locator('.excalidraw').waitFor({ state: 'detached' });
    await until(async () => (await scene(id)).elements.length === 2, 'The line was not saved');
    assert.equal((await scene(id)).files.f1.dataURL, dataURL);
  });

  test('a drawing that cannot be loaded says so, and is never replaced by an empty one', { skip: phone || app }, async () => {
    const { page, user } = ctx();
    const [id, n] = await newDrawing('Unreachable');
    ok(await user.put(`/drawings/${id}`, { sceneData: { elements: [], appState: {}, marker: 'keep me' } }));
    await page.route('**/api/drawings/*', r => r.abort());
    await open(n);
    await page.getByTitle('Edit drawing').click();
    await page.getByText('Could not open this drawing').waitFor();
    assert.ok(await button('SAVE').isDisabled());
    await page.unrouteAll({ behavior: 'wait' });
    await button('TRY AGAIN').click();
    await canvasReady();
    await button('CLOSE').click();
    await page.locator('.excalidraw').waitFor({ state: 'detached' }); // nothing changed, so no question
    assert.equal((await scene(id)).marker, 'keep me');
  });

  test('AI answers with SOLVE and by itself; offline nothing is sent and it says why', async () => {
    const { page, server } = ctx();
    const [id, n] = await newDrawing('Sum');
    await open(n);
    await page.getByTitle('Edit drawing').click();
    await canvasReady();
    await page.getByTitle(/Auto solve/).click(); // off
    await draw();
    const before = server.questions;
    await button('SOLVE').click();
    await until(() => server.questions === before + 1, 'SOLVE sent nothing');
    await button('SAVE').click();
    await until(async () => (await scene(id))?.elements?.some(e => e.text === '42'), 'The answer is not on the drawing');
    await page.getByTitle(/Auto solve/).click(); // on
    await draw(80);
    await until(() => server.questions === before + 2, 'Auto mode sent nothing');
    await page.waitForTimeout(500);
    await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { value: false, configurable: true }); dispatchEvent(new Event('offline')); });
    await page.getByText('AI NEEDS INTERNET').waitFor();
    assert.ok(await button('SOLVE').isDisabled());
    await draw(120);
    await page.waitForTimeout(2500); // longer than Auto mode waits
    assert.equal(server.questions, before + 2, 'A question was sent while offline');
    await page.evaluate(() => { delete navigator.onLine; dispatchEvent(new Event('online')); });
    await button('SAVE & CLOSE').click();
    await page.locator('.excalidraw').waitFor({ state: 'detached' });
  });

  test('search finds notes and pages and opens the right one', async () => {
    const { page, home, user } = ctx();
    const s = ok(await user.post('/sections', { title: 'Search book' }));
    const p = ok(await user.post('/pages', { sectionId: s._id, title: 'Tangerine page' }));
    const n = await newNote('Tangerine note', doc('some fruit'));
    if (!phone) await page.setViewportSize({ width: 390, height: 800 }); // the size that had no search before
    await page.getByText('SAVING…').waitFor({ state: 'detached' });
    for (const [title, path] of [['Tangerine page', `/sections/${s._id}/pages/${p._id}`], ['Tangerine note', `/simple/${n._id}`]]) {
      await page.goto(`${home}/sections/${s._id}`);
      await page.getByPlaceholder(/Search all notes/).fill('tangerine');
      await page.getByRole('button', { name: new RegExp(title) }).click();
      await page.waitForURL(`**${path}`);
    }
  });

  test('exports PDF, DOC, Markdown and TXT with the image and drawing', { skip: !exported }, async () => {
    const url = 'https://res.cloudinary.com/demo/image/upload/sample.jpg';
    const n = await newNote('A <b> & c: plan', doc(
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Big heading' }] }, text('Plain words'),
      { type: 'imageBlock', attrs: { src: url, alt: 'pic' } }, { type: 'drawingBlock', attrs: { drawingId: 'x', exportUrl: url, width: '50%' } },
    ));
    await open(n);
    await button('EXPORT').click();
    const get = format => exported(() => ctx().page.getByRole('button', { name: new RegExp(`^\\.${format}`) }).click(), format);
    const [txt, md, word, pdf] = [await get('txt'), await get('md'), await get('doc'), await get('pdf')];
    assert.equal(txt.name, 'A b & c plan.txt');
    assert.match(String(txt.body), /^A <b> & c: plan\s+Big heading\s+Plain words/);
    assert.match(String(md.body), /# Big heading[\s\S]*Plain words/);
    assert.equal(String(md.body).split(url).length - 1, 2, 'Markdown lost a picture');
    assert.match(String(word.body), /A &lt;b&gt; &amp; c: plan<\/h1>/);
    assert.equal(String(word.body).split(url).length - 1, 2, 'DOC lost a picture');
    const sizes = [...String(word.body).matchAll(/ width="(\d+)" height="(\d+)"/g)].map(m => [+m[1], +m[2]]);
    assert.deepEqual(sizes.map(s => s[0]), [600, 300], 'Pictures would run off the page in Word');
    assert.ok(Math.abs(sizes[0][1] - 2 * sizes[1][1]) <= 1 && sizes[0][1] < 600, `Pictures would be squashed in Word: ${sizes}`);
    assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
    assert.ok(pdf.body.length > 10000, `The PDF is only ${pdf.body.length} bytes`);
    return pdf;
  });
}
