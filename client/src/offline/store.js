// The notes kept on this device (the apps only). Every change is stored together with an entry in `outbox`, the list
// of changes the server has not received yet; sync.js sends them. Each account has its own database.
import { flattenTipTap } from '../lib/flattenTipTap.js';

const DOCS = ['notes', 'sections', 'pages', 'drawings'];
const NEW = { notes: { title: 'Untitled', content: {} }, sections: { title: 'Untitled Section' }, pages: { title: 'Untitled Page', content: {}, parentId: null, order: 0 }, drawings: { pageId: null, sceneData: {}, exportUrl: null } };

const nameOf = username => `notespace-notes:${username}`;
const ask = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const now = () => new Date().toISOString();

let opening = null;
let sending = null; // the outbox entry on its way to the server; it must not change any more

export function openStore(username) {
  opening = new Promise((resolve, reject) => {
    const req = indexedDB.open(nameOf(username), 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const kind of DOCS) db.createObjectStore(kind, { keyPath: '_id' });
      req.transaction.objectStore('pages').createIndex('sectionId', 'sectionId');
      req.transaction.objectStore('drawings').createIndex('pageId', 'pageId');
      db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
      db.createObjectStore('meta');
      db.createObjectStore('images', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).then(async db => { await loadImages(db); return db; });
  opening.catch(() => {});
  navigator.storage?.persist?.().catch(() => {}); // asks the system not to clear it when the disk gets full
  return opening;
}

export async function closeStore({ erase } = {}) {
  const db = await opening?.catch(() => null);
  opening = null;
  for (const url of shown.values()) URL.revokeObjectURL(url);
  shown.clear(); sentAs.clear();
  db?.close();
  if (erase) await ask(indexedDB.deleteDatabase(nameOf(erase)));
}

// Runs `work` as one step: everything in it is stored, or nothing
async function tx(names, mode, work) {
  if (!opening) throw new Error('No notes are open');
  const t = (await opening).transaction(names, mode);
  const done = new Promise((resolve, reject) => { t.oncomplete = resolve; t.onabort = () => reject(t.error || new Error('Not stored')); });
  try {
    const result = await work(Object.fromEntries(names.map(n => [n, t.objectStore(n)])));
    await done;
    return result;
  } catch (e) {
    done.catch(() => {});
    try { t.abort(); } catch { /* already over */ }
    throw e;
  }
}

export const getMeta = key => tx(['meta'], 'readonly', s => ask(s.meta.get(key)));
export const setMeta = (key, value) => tx(['meta'], 'readwrite', s => ask(value === undefined ? s.meta.delete(key) : s.meta.put(value, key)));

// ── Reading ──

const newId = () => Math.floor(Date.now() / 1000).toString(16).padStart(8, '0') + [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
const lean = ({ content: _content, sceneData: _scene, ...rest }) => rest;

// A note rescued under a new ID (see `rescue`) is still found under its old one
async function find(s, kind, id) {
  const doc = await ask(s[kind].get(id));
  if (doc) return { kind, doc };
  const moved = await ask(s.meta.get(`moved:${id}`));
  return moved ? { kind: 'notes', doc: await ask(s.notes.get(moved)) } : { kind };
}

export const get = (kind, id) => tx([...new Set([kind, 'notes', 'meta'])], 'readonly', async s => (await find(s, kind, id)).doc);

export async function list(kind) {
  const docs = await tx([kind], 'readonly', s => ask(s[kind].getAll()));
  return docs.map(lean).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

export async function pagesOf(sectionId) {
  const docs = await tx(['pages'], 'readonly', s => ask(s.pages.index('sectionId').getAll(sectionId)));
  return docs.map(lean).sort((a, b) => a.order - b.order);
}

// Every word must be somewhere in the title or text; title matches come first
export async function search(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const [notes, pages] = await tx(['notes', 'pages'], 'readonly', s => Promise.all([ask(s.notes.getAll()), ask(s.pages.getAll())]));
  const has = (text, w) => text.toLowerCase().includes(w);
  return [...notes.map(d => ['note', d]), ...pages.map(d => ['page', d])]
    .filter(([, d]) => words.every(w => has(`${d.title} ${d.searchText}`, w)))
    .map(([type, d]) => ({ type, d, inTitle: words.every(w => has(d.title, w)) }))
    .sort((a, b) => b.inTitle - a.inTitle || (a.d.updatedAt < b.d.updatedAt ? 1 : -1))
    .slice(0, 40)
    .map(({ type, d }) => ({ type, id: d._id, title: d.title, snippet: d.searchText.slice(0, 120), sectionId: d.sectionId }));
}

// ── Changes made here ──

const withText = doc => ('content' in doc ? { ...doc, searchText: flattenTipTap(doc.content) } : doc);
const waiting = async (s, test) => (await ask(s.outbox.getAll())).filter(op => op.seq !== sending && test(op));

// Several changes to one thing are sent as one, at the place of the last: what it needs is sent before it
async function queue(s, op, test) {
  const [earlier] = await waiting(s, o => o.type === op.type && test(o));
  if (earlier) await ask(s.outbox.delete(earlier.seq));
  await ask(s.outbox.add({ ...op, data: { ...earlier?.data, ...op.data } }));
}

export const create = (kind, data) => tx([kind, 'outbox'], 'readwrite', async s => {
  const _id = newId();
  const doc = withText({ ...NEW[kind], ...data, _id, version: 0, createdAt: now(), updatedAt: now() });
  if (kind === 'pages') {
    const siblings = (await ask(s.pages.index('sectionId').getAll(doc.sectionId))).filter(p => p.parentId === doc.parentId);
    doc.order = siblings.length;
  }
  await ask(s[kind].add(doc));
  await ask(s.outbox.add({ type: 'create', kind, id: _id, data: { ...data, _id } }));
  return doc;
});

export const update = (wantedKind, wantedId, data) => tx([...new Set([wantedKind, 'notes', 'outbox', 'meta'])], 'readwrite', async s => {
  const { kind, doc } = await find(s, wantedKind, wantedId);
  if (!doc) throw 'Not found';
  // Only what is really different counts as a change: opening a note must not touch its date
  const diff = Object.fromEntries(Object.entries(settle(data)).filter(([k, v]) => v !== undefined && !same(settle(doc[k]), v)));
  if (!Object.keys(diff).length) return doc;
  const next = withText({ ...doc, ...diff, updatedAt: now() });
  await ask(s[kind].put(next));
  await queue(s, { type: 'update', kind, id: doc._id, data: diff }, o => o.id === doc._id);
  return next;
});

// The page itself, everything under it, and their drawings
async function family(s, kind, id) {
  const gone = [[kind, id]];
  let pages = [];
  if (kind === 'sections') pages = await ask(s.pages.index('sectionId').getAllKeys(id));
  if (kind === 'pages') {
    const page = await ask(s.pages.get(id));
    const all = page ? await ask(s.pages.index('sectionId').getAll(page.sectionId)) : [];
    for (let level = [id]; level.length;) {
      level = all.filter(p => level.includes(p.parentId)).map(p => p._id);
      pages.push(...level);
    }
  }
  gone.push(...pages.map(p => ['pages', p]));
  for (const p of kind === 'pages' ? [id, ...pages] : pages) {
    gone.push(...(await ask(s.drawings.index('pageId').getAllKeys(p))).map(d => ['drawings', d]));
  }
  return gone;
}

export const remove = (kind, id) => tx([...DOCS, 'outbox'], 'readwrite', async s => {
  const gone = await family(s, kind, id);
  const ids = new Set(gone.map(g => g[1]));
  for (const [k, i] of gone) await ask(s[k].delete(i));
  for (const op of await waiting(s, () => true)) {
    if (ids.has(op.id)) await ask(s.outbox.delete(op.seq));
    else if (op.type === 'reorder' && op.data.orderedIds.some(i => ids.has(i))) {
      op.data.orderedIds = op.data.orderedIds.filter(i => !ids.has(i));
      await ask(op.data.orderedIds.length ? s.outbox.put(op) : s.outbox.delete(op.seq));
    }
  }
  // Also for something the server may never have seen: a create could have arrived without its answer coming back
  await ask(s.outbox.add({ type: 'delete', kind, id }));
});

export const reorder = (sectionId, { parentId, orderedIds }) => tx(['pages', 'outbox'], 'readwrite', async s => {
  for (const [order, id] of orderedIds.entries()) {
    const page = await ask(s.pages.get(id));
    if (page) await ask(s.pages.put({ ...page, order }));
  }
  await queue(s, { type: 'reorder', kind: 'pages', id: sectionId, data: { parentId, orderedIds } }, o => o.id === sectionId && o.data.parentId === parentId);
});

// ── Images: a new one is `local:<id>` until it is uploaded, then its internet address everywhere ──

const shown = new Map(); // image -> address the page can show
const sentAs = new Map(); // local:<id> -> internet address
const LOCAL = /local:[0-9a-f-]{36}/g;

async function loadImages(db) {
  for (const { key, blob, was } of await ask(db.transaction('images').objectStore('images').getAll())) {
    shown.set(key, URL.createObjectURL(blob));
    if (was) sentAs.set(was, key);
  }
}

const saveImage = async (key, blob, was) => {
  await tx(['images'], 'readwrite', async s => { await ask(s.images.put({ key, blob, was })); if (was) await ask(s.images.delete(was)); });
  if (was) sentAs.set(was, key);
  if (!shown.has(key)) shown.set(key, shown.get(was) || URL.createObjectURL(blob));
};

export const publicUrl = src => sentAs.get(src) || src;
export const imageUrl = src => shown.get(publicUrl(src)) || publicUrl(src);
export const hasImage = src => shown.has(src);
export const isWaiting = src => typeof src === 'string' && src.startsWith('local:');
export const keepImage = saveImage;
export const getImage = async key => (await tx(['images'], 'readonly', s => ask(s.images.get(key))))?.blob;
export async function addImage(blob) {
  const key = `local:${crypto.randomUUID()}`;
  await saveImage(key, blob);
  return key;
}

// The same content with the internet address of every image that has one by now
export function settle(value) {
  const text = JSON.stringify(value);
  return text?.includes('local:') ? JSON.parse(text.replace(LOCAL, publicUrl)) : value;
}
export const waitingImages = value => [...new Set(JSON.stringify(value)?.match(LOCAL))];

export const exportDrawing = (id, key) => tx(['drawings', 'outbox'], 'readwrite', async s => {
  const doc = await ask(s.drawings.get(id));
  if (!doc) throw 'Not found';
  await ask(s.drawings.put({ ...doc, exportUrl: key }));
  await queue(s, { type: 'export', kind: 'drawings', id, data: { exportUrl: key } }, o => o.id === id);
});

// ── For sync.js ──

export const countWaiting = () => tx(['outbox'], 'readonly', s => ask(s.outbox.count()));

export const nextToSend = skip => tx(['outbox'], 'readonly', async s => {
  const op = (await ask(s.outbox.getAll())).find(o => !skip.has(o.seq));
  sending = op?.seq ?? null; // set inside the step, so a change made here meanwhile can't slip into this entry
  return op;
});
export const notSent = () => { sending = null; };

// What the server says, with the changes it has not received yet on top
async function rebase(s, kind, fromServer, except) {
  const { share: _share, userId: _user, __v: _v, ...doc } = fromServer;
  for (const op of await ask(s.outbox.getAll())) {
    if (op.seq === except) continue;
    if ((op.type === 'update' || op.type === 'export') && op.id === doc._id) Object.assign(doc, op.data);
    if (op.type === 'reorder' && kind === 'pages' && op.data.orderedIds.includes(doc._id)) doc.order = op.data.orderedIds.indexOf(doc._id);
  }
  return withText({ ...NEW[kind], ...doc });
}
const VISIBLE = ['title', 'content', 'parentId', 'order', 'sceneData', 'exportUrl'];
const looksDifferent = (a, b) => VISIBLE.some(k => !same(settle(a?.[k]), b[k]));

// The server has it: forget the entry and take over the server's copy. True if that changed what is on the screen.
export const wasSent = (op, answer) => tx([...DOCS, 'outbox'], 'readwrite', async s => {
  await ask(s.outbox.delete(op.seq));
  sending = null;
  const before = answer?._id && await ask(s[op.kind].get(op.id));
  if (!before) return false; // deleted here while it was on its way
  const doc = await rebase(s, op.kind, answer);
  await ask(s[op.kind].put(doc));
  return looksDifferent(before, doc);
});

export const missing = (kind, versions) => tx([kind], 'readonly', async s => {
  const out = [];
  for (const [id, version] of versions) if ((await ask(s[kind].get(id)))?.version !== version) out.push(id);
  return out;
});

export const receive = (kind, docs) => tx([kind, 'outbox'], 'readwrite', async s => {
  const changed = [];
  const deleting = new Set((await waiting(s, o => o.type === 'delete')).map(o => o.id));
  for (const fromServer of docs) {
    if (deleting.has(fromServer._id) || deleting.has(fromServer.sectionId)) continue;
    const before = await ask(s[kind].get(fromServer._id));
    const doc = await rebase(s, kind, fromServer);
    await ask(s[kind].put(doc));
    if (!before || looksDifferent(before, doc) || before.updatedAt !== doc.updatedAt) changed.push(doc._id);
  }
  return changed;
});

// The order was refused, because the pages are different on the server by now: fetch them all again
export const giveUpOrder = op => tx(['pages', 'outbox', 'meta'], 'readwrite', async s => {
  await ask(s.outbox.delete(op.seq));
  sending = null;
  for (const page of await ask(s.pages.index('sectionId').getAll(op.id))) await ask(s.pages.put({ ...page, version: -1 }));
  await ask(s.meta.put(0, 'cursor'));
});

// Drawings of a deleted note are gone too, so their pictures stay as images
function drawingsToImages(node) {
  if (node.type === 'drawingBlock') return node.attrs?.exportUrl ? { type: 'imageBlock', attrs: { src: node.attrs.exportUrl, alt: 'Drawing', width: node.attrs.width || '100%' } } : null;
  return node.content ? { ...node, content: node.content.map(drawingsToImages).filter(Boolean) } : node;
}

// Deleted on another device. Text written here that never reached the server is kept as a new simple note.
export const deletedElsewhere = (kind, ids) => tx([...DOCS, 'outbox', 'meta'], 'readwrite', async s => {
  const changed = [];
  for (const id of ids) {
    const doc = await ask(s[kind].get(id));
    const ops = (await ask(s.outbox.getAll())).filter(o => o.id === id);
    if (!doc && !ops.length) continue;
    if (doc && ops.some(o => o.type === 'update' && 'content' in o.data)) {
      const _id = newId();
      const data = { title: `${doc.title} (kept from this device)`, content: drawingsToImages(doc.content) };
      await ask(s.notes.put(withText({ ...data, _id, version: 0, createdAt: doc.createdAt, updatedAt: now() })));
      await ask(s.outbox.add({ type: 'create', kind: 'notes', id: _id, data: { _id, title: data.title } }));
      await ask(s.outbox.add({ type: 'update', kind: 'notes', id: _id, data }));
      await ask(s.meta.put(_id, `moved:${id}`));
      changed.push(_id);
    }
    for (const op of ops) { await ask(s.outbox.delete(op.seq)); if (op.seq === sending) sending = null; }
    await ask(s[kind].delete(id));
    changed.push(id);
  }
  return changed;
});

export const imagesIn = async kinds => {
  const all = await tx(kinds, 'readonly', s => Promise.all(kinds.map(k => ask(s[k].getAll()))));
  return [...new Set(all.flat().flatMap(d => JSON.stringify(d.content ?? '').match(/https:\/\/res\.cloudinary\.com\/[^"\\\s]+/g) || []))];
};
