// The notes kept on this device (the apps only). Every change is stored together with an entry in `outbox`, the list
// of changes the server has not received yet; sync.js sends them. Each account has its own database.
import { flattenTipTap } from '../lib/flattenTipTap.js';
import { sameText, withPreviews } from '../lib/merge.js';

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

// Several changes to one thing are sent as one, at the place of the last: what it needs is sent before it.
// `base` is what the change was made on: the server's count of edits, and the fields as they were.
// `change` names this change; `tried` are the names of earlier ones that may have arrived without an answer.
async function queue(s, op, test) {
  const all = await waiting(s, o => o.type === op.type && test(o));
  for (const { seq } of all) await ask(s.outbox.delete(seq));
  const first = all[0];
  const { seq: _seq, attempted: _attempted, ...merged } = Object.assign({}, ...all, op);
  merged.data = Object.assign({}, ...all.map(o => o.data), op.data);
  if (op.base) {
    const edits = op.base.edits === STALE ? STALE : first ? first.base?.edits : op.base.edits;
    merged.base = Object.assign({}, op.base, ...[...all].reverse().map(o => o.base), { edits });
    merged.tried = all.flatMap(o => [...(o.tried || []), ...(o.attempted ? [o.change] : [])]);
    merged.change = newId();
  }
  await ask(s.outbox.add(merged));
}
const STALE = -1; // never the server's count, so it answers with what it has and the two get compared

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

// `from`: what the editor was showing when this was written. It can be behind what a sync has just stored here.
export const update = (wantedKind, wantedId, data, from) => tx([...new Set([wantedKind, 'notes', 'outbox', 'meta'])], 'readwrite', async s => {
  const { kind, doc } = await find(s, wantedKind, wantedId);
  if (!doc) throw 'Not found';
  // Only what is really different counts as a change: opening a note must not touch its date
  const diff = Object.fromEntries(Object.entries(settle(data)).filter(([k, v]) => v !== undefined && !same(settle(doc[k]), v) && !(from && same(settle(from[k]), v))));
  if (!Object.keys(diff).length) return doc;
  const next = withText({ ...doc, ...diff, updatedAt: now() });
  await ask(s[kind].put(next));
  const base = { edits: doc.edits ?? 0 };
  for (const field of Object.keys(diff)) {
    base[field] = from?.[field] ?? doc[field];
    if (!sameText(settle(base[field]), settle(doc[field]))) base.edits = STALE;
  }
  await queue(s, { type: 'update', kind, id: doc._id, data: diff, base }, o => o.id === doc._id);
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
  const ops = (await ask(s.outbox.getAll())).filter(o => ids.has(o.id));
  // The state each was last seen in: the server keeps all of it if someone wrote in any of them since
  const edits = {};
  let title = '';
  for (const [k, i] of gone) {
    const doc = await ask(s[k].get(i));
    if (i === id) title = doc?.title || '';
    edits[i] = doc?.edits ?? (ops.some(o => o.type === 'create' && o.id === i) ? 1 : 0);
    await ask(s[k].delete(i));
  }
  const changes = ops.filter(o => o.change).flatMap(o => [...(o.tried || []), o.change]);
  for (const op of await waiting(s, () => true)) {
    if (ids.has(op.id)) await ask(s.outbox.delete(op.seq));
    else if (op.type === 'reorder' && op.data.orderedIds.some(i => ids.has(i))) {
      op.data.orderedIds = op.data.orderedIds.filter(i => !ids.has(i));
      await ask(op.data.orderedIds.length ? s.outbox.put(op) : s.outbox.delete(op.seq));
    }
  }
  // Also for something the server may never have seen: a create could have arrived without its answer coming back
  await ask(s.outbox.add({ type: 'delete', kind, id, title, edits, changes }));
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

export const count = () => tx(['outbox'], 'readonly', async s => {
  const all = await ask(s.outbox.getAll());
  const conflicts = all.filter(o => o.conflict).length;
  return { waiting: all.length - conflicts, conflicts };
});

export const nextToSend = skip => tx(['outbox'], 'readwrite', async s => {
  const all = await ask(s.outbox.getAll());
  // The person has to choose first; the preview of such a drawing waits with it
  const undecided = new Set(all.filter(o => o.conflict).map(o => o.id));
  const op = all.find(o => !skip.has(o.seq) && !o.conflict && !(o.type === 'export' && undecided.has(o.id)));
  sending = op?.seq ?? null; // set inside the step, so a change made here meanwhile can't slip into this entry
  if (op && !op.attempted) { op.attempted = true; await ask(s.outbox.put(op)); }
  return op;
});
export const notSent = () => { sending = null; };

// What the server says, with the changes it has not received yet on top
async function rebase(s, kind, fromServer, except) {
  const { share: _share, userId: _user, __v: _v, ...doc } = fromServer;
  const online = { ...NEW[kind], ...doc };
  for (const op of await ask(s.outbox.getAll())) {
    if (op.seq === except) continue;
    if ((op.type === 'update' || op.type === 'export') && op.id === doc._id) Object.assign(doc, op.data);
    // It changed there once more while the person had not chosen yet
    if (op.conflict && op.id === doc._id && op.conflict.edits !== online.edits) await ask(s.outbox.put({ ...op, conflict: online }));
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
  // What was written since is based on this answer
  const fields = { ...NEW[op.kind], ...answer };
  for (const next of await waiting(s, o => o.id === op.id && o.base && !o.conflict)) {
    next.base.edits = answer.edits;
    for (const f of Object.keys(next.data)) {
      if (f in op.data) next.base[f] = fields[f];
      else if (!sameText(settle(next.base[f]), fields[f])) next.base.edits = STALE;
    }
    await ask(s.outbox.put(next));
  }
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

// The server has a newer document than the one this change was made on. Returns false if the person has to choose.
export const compare = (op, answer) => tx([op.kind, 'outbox'], 'readwrite', async s => {
  sending = null;
  const online = { ...NEW[op.kind], ...answer };
  const now = await ask(s.outbox.get(op.seq));
  if (!now) return true; // deleted here meanwhile
  const mine = settle(now.data);
  // Our own change, whose answer got lost: only what was written after it is new
  if ([...(now.tried || []), now.change].includes(online.lastChange)) Object.assign(now.base, online);
  const data = {};
  let clash = false;
  for (const [f, value] of Object.entries(mine)) {
    const base = settle(now.base[f]);
    if (same(value, online[f])) continue;
    if (sameText(value, online[f])) { data[f] = value; continue; }
    if (sameText(value, base)) { // only the preview of a drawing is new here
      if (f === 'content') data[f] = withPreviews(online[f], value, base);
      continue;
    }
    data[f] = value;
    if (!sameText(online[f], base)) clash = true;
  }
  if (clash) await ask(s.outbox.put({ ...now, conflict: online }));
  else if (Object.keys(data).length) await ask(s.outbox.put({ ...now, data, base: { ...Object.fromEntries(Object.keys(data).map(f => [f, online[f]])), edits: online.edits ?? 0 } }));
  else await ask(s.outbox.delete(now.seq));
  if (await ask(s[op.kind].get(op.id))) await ask(s[op.kind].put(await rebase(s, op.kind, answer)));
  return !clash;
});

// Refused, because someone wrote in it since: it comes back with everything in it
export const undoDelete = op => tx(['outbox', 'meta'], 'readwrite', async s => {
  await ask(s.outbox.delete(op.seq));
  sending = null;
  await ask(s.meta.put(0, 'cursor'));
});

// ── The person chooses between two versions ──

const conflictOf = async (s, id) => (await ask(s.outbox.getAll())).find(o => o.conflict && o.id === id);
const FIELDS = ['title', 'content', 'sceneData', 'exportUrl'];
const pickFields = doc => Object.fromEntries(FIELDS.filter(f => doc?.[f] !== undefined).map(f => [f, doc[f]]));

export const conflicts = () => tx([...DOCS, 'outbox'], 'readonly', async s => {
  const out = [];
  for (const o of (await ask(s.outbox.getAll())).filter(x => x.conflict)) {
    const doc = await ask(s[o.kind].get(o.id));
    out.push({ id: o.id, kind: o.kind, title: doc?.title, at: o.conflict.updatedAt });
  }
  return out;
});

export const conflict = id => tx([...DOCS, 'outbox'], 'readonly', async s => {
  const op = await conflictOf(s, id);
  if (!op) return null;
  const doc = await ask(s[op.kind].get(id));
  // A field only one side touched has no base here; what is online then counts as unchanged
  return { id, kind: op.kind, edits: op.conflict.edits, base: settle({ ...pickFields(op.conflict), ...pickFields(op.base) }), mine: settle(pickFields(doc)), online: pickFields(op.conflict), mineAt: doc.updatedAt, onlineAt: op.conflict.updatedAt };
});

const MONTH = 30 * 24 * 3600_000;
export const kept = () => tx(['meta'], 'readwrite', async s => {
  const all = [];
  for (const key of await ask(s.meta.getAllKeys(IDBKeyRange.bound('kept:', 'kept;')))) {
    const entry = await ask(s.meta.get(key));
    if (Date.now() - entry.at > MONTH) await ask(s.meta.delete(key));
    else all.push({ key, ...entry });
  }
  return all.sort((a, b) => b.at - a.at);
});

// `version`: { title, content } of a note or page, or { sceneData, exportUrl } of a drawing
async function addAsNote(s, version, suffix) {
  const add = async (kind, first, data) => {
    const _id = newId();
    await ask(s[kind].put(withText({ ...NEW[kind], ...first, ...data, _id, version: 0, createdAt: now(), updatedAt: now() })));
    await ask(s.outbox.add({ type: 'create', kind, id: _id, data: { ...first, _id } }));
    await ask(s.outbox.add({ type: 'update', kind, id: _id, data, base: { ...NEW[kind], ...first, edits: 0 }, change: newId() }));
    return _id;
  };
  let { title, content } = version;
  if (version.sceneData) {
    const exportUrl = version.exportUrl || null;
    const drawingId = await add('drawings', {}, { sceneData: version.sceneData });
    await ask(s.drawings.put({ ...await ask(s.drawings.get(drawingId)), exportUrl }));
    if (isWaiting(exportUrl)) await ask(s.outbox.add({ type: 'export', kind: 'drawings', id: drawingId, data: { exportUrl } }));
    title = 'Drawing';
    content = { type: 'doc', content: [{ type: 'drawingBlock', attrs: { drawingId, exportUrl } }, { type: 'paragraph' }] };
  } else content = content?.type ? drawingsToImages(content) : { type: 'doc', content: [{ type: 'paragraph' }] };
  title = `${title || 'Untitled'} (${suffix})`;
  return add('notes', { title }, { content });
}

export const restore = key => tx([...DOCS, 'outbox', 'meta'], 'readwrite', async s => {
  const id = await addAsNote(s, await ask(s.meta.get(key)), 'older version');
  await ask(s.meta.delete(key));
  return id;
});

// `chosen`: the fields as they should be. `edits`: the online version the person was looking at.
export const resolve = (id, chosen, { edits, both }) => tx([...DOCS, 'outbox', 'meta'], 'readwrite', async s => {
  const op = await conflictOf(s, id);
  if (!op || op.conflict.edits !== edits) throw 'Changed again';
  const { kind, conflict: online } = op;
  const doc = await ask(s[kind].get(id));
  const mine = pickFields(doc);
  const fields = Object.keys(op.data);
  const final = both ? pickFields(online) : { ...pickFields(online), ...chosen };
  const is = other => fields.every(f => sameText(settle(final[f]), settle(other[f])));
  if (both) await addAsNote(s, mine, 'from this device');
  else for (const [side, version] of [['this device', mine], ['online', online]]) {
    // What was not chosen stays available for 30 days
    if (!is(version) && kind !== 'sections') await ask(s.meta.put({ at: Date.now(), kind, side, name: doc.title, ...pickFields(version) }, `kept:${newId()}`));
  }
  await ask(s.outbox.delete(op.seq));
  const drawing = kind === 'drawings';
  if (drawing) {
    if (is(mine)) final.exportUrl = mine.exportUrl;
    else for (const o of await waiting(s, x => x.type === 'export' && x.id === id)) await ask(s.outbox.delete(o.seq));
  }
  const next = withText({ ...doc, ...final, edits: online.edits, updatedAt: now() });
  await ask(s[kind].put(next));
  const data = Object.fromEntries(fields.filter(f => !same(settle(final[f]), online[f])).map(f => [f, final[f]]));
  if (Object.keys(data).length) {
    await ask(s.outbox.add({ type: 'update', kind, id, data, change: newId(), base: { ...Object.fromEntries(Object.keys(data).map(f => [f, online[f]])), edits: online.edits ?? 0 } }));
  }
  const touched = [id];
  // The note around a drawing shows its preview
  if (drawing && final.exportUrl) for (const k of ['notes', 'pages']) for (const n of await ask(s[k].getAll())) {
    if (!JSON.stringify(n.content ?? '').includes(id)) continue;
    const content = withPreviews(n.content, { type: 'doc', content: [{ type: 'drawingBlock', attrs: { drawingId: id, exportUrl: final.exportUrl } }] });
    if (same(content, n.content)) continue;
    await ask(s[k].put({ ...n, content }));
    await queue(s, { type: 'update', kind: k, id: n._id, data: { content }, base: { edits: n.edits ?? 0, content: n.content } }, o => o.id === n._id);
    touched.push(n._id);
  }
  return touched;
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
    if (doc && ops.some(o => o.type === 'update' && ('content' in o.data || 'sceneData' in o.data))) {
      const _id = await addAsNote(s, pickFields(doc), 'kept from this device');
      if (kind !== 'drawings') await ask(s.meta.put(_id, `moved:${id}`));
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
