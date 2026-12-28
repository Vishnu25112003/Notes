// Sends the changes made on this device and fetches what changed elsewhere (the apps only)
import { useEffect, useRef, useSyncExternalStore } from 'react';
import api from '../api/client.js';
import { blobToBase64 } from '../lib/files.js';
import * as store from './store.js';

const EVERY = 30_000; // how often to look for changes made elsewhere while the app is on the screen
const RETRY = [2000, 5000, 15_000, 30_000];
const PATHS = { notes: '/notes', sections: '/sections', pages: '/pages', drawings: '/drawings' };

let user = null;
let halted = false; // the account changed: the sync that is still running must not send or fetch any more
let halt = null;
let checked = false; // the server confirmed that the sign-in it will use belongs to `user`
let running = null;
let again = null;
let timer;
let failures = 0;
let state = { waiting: 0, conflicts: 0, notice: null, last: null, syncing: false, problem: null }; // problem: null | 'offline' | what the server said
const listeners = new Set();
const set = next => { state = { ...state, ...next }; listeners.forEach(l => l()); };

export const useSyncState = () => useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => state);

const announce = ids => { if (ids.length) window.dispatchEvent(new CustomEvent('notes:changed', { detail: new Set(ids) })); };
// Calls `fn` with the IDs of notes, pages, sections and drawings that a sync changed on this device
export function useSynced(fn) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const on = e => latest.current(e.detail);
    window.addEventListener('notes:changed', on);
    return () => window.removeEventListener('notes:changed', on);
  }, []);
}

// ── Whose notes ──

export function startSync(username) {
  if (user === username) return;
  const previous = running;
  stopSync();
  user = username;
  checked = false;
  failures = 0;
  set({ waiting: 0, conflicts: 0, notice: null, last: null, problem: null });
  const ready = Promise.resolve(previous).then(() => store.closeStore()).then(() => store.openStore(username));
  opened = ready.then(async () => {
    if (user !== username) return;
    set({ ...await store.count(), last: await store.getMeta('last') || null });
    sync();
  }).catch(() => set({ problem: 'The notes on this device could not be opened' }));
}
let opened = Promise.resolve();

// The notes stay on the device: after signing in again, what was not sent yet is sent
export function stopSync() {
  user = null;
  clearTimeout(timer);
  halted = true;
  halt?.();
}

export async function eraseDevice() {
  const username = user;
  stopSync();
  await running;
  await opened;
  await store.closeStore({ erase: username });
}

// ── Syncing ──

// A request that ends when the account changes, or when no answer comes: the free server needs up to a minute to wake up
function request(send, seconds = 90) {
  if (halted) return Promise.reject(new Error('Stopped'));
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('No answer')), seconds * 1000);
    stopped.catch(reject);
    send().then(resolve, reject).finally(() => clearTimeout(t));
  });
}
let stopped;

export function sync({ sendOnly = false } = {}) {
  if (!user) return Promise.resolve(false);
  if (running) { again = { sendOnly: sendOnly && (again?.sendOnly ?? true) }; return running; }
  clearTimeout(timer);
  const owner = user;
  halted = false;
  stopped = new Promise((_resolve, reject) => { halt = () => reject(new Error('Stopped')); });
  stopped.catch(() => {});
  set({ syncing: true });
  running = (async () => {
    let ok = false;
    try {
      await opened;
      if (!checked) {
        const me = await request(() => api.post('/auth/session/verify', null, raw));
        // Someone else's sign-in, or none: these notes must not be sent with it
        if (me.username !== owner) { window.dispatchEvent(new Event('auth:expired')); throw new Error('Stopped'); }
        checked = true;
      }
      // A server from before syncing existed answers this with an error; then nothing must be sent to it
      if (await store.getMeta('cursor') === undefined) await fetchChanges();
      let refused = await send();
      if (!sendOnly) await fetchChanges();
      while (again) {
        const { sendOnly: only } = again;
        again = null;
        refused = await send();
        if (!only) await fetchChanges();
      }
      const last = Date.now();
      await store.setMeta('last', last);
      failures = 0;
      ok = true;
      set({ last, problem: refused });
      if (!sendOnly) fetchImages();
    } catch (e) {
      failures++;
      if (halted) return false;
      const unreachable = e.isAxiosError || e.message === 'No answer';
      if (!unreachable) console.error('Sync failed:', e);
      set({ problem: e.response ? `The server answered ${e.response.status}` : unreachable ? 'offline' : 'Something went wrong on this device' });
    } finally {
      store.notSent();
      const counts = halted ? {} : await store.count().catch(() => ({}));
      running = null;
      set(user === owner ? { syncing: false, ...counts } : { syncing: false });
      clearTimeout(timer);
      if (user) timer = setTimeout(tick, ok ? EVERY : RETRY[Math.min(failures, RETRY.length) - 1]);
    }
    // Something changed here while this was finishing
    const more = again;
    again = null;
    return more && ok ? sync(more) : ok;
  })();
  return running;
}
const tick = () => { if (document.hidden) timer = setTimeout(tick, EVERY); else sync(); };

window.addEventListener('online', () => sync());
window.addEventListener('offline', () => { if (user) set({ problem: 'offline' }); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });

const raw = { raw: true }; // errors with their status, see api/client.js

async function deliver(op) {
  const path = PATHS[op.kind];
  const run = stopped;
  // An upload that ends after its sync was given up must not go on: by now someone else may be signed in
  const still = () => { if (halted || run !== stopped) throw new Error('Stopped'); };
  if (op.type === 'create') return api.post(path, op.data, raw);
  if (op.type === 'delete') return api.post('/sync/delete', { kind: op.kind, id: op.id, edits: op.edits, changes: op.changes }, raw);
  if (op.type === 'reorder') return api.patch(`/sections/${op.id}/pages/reorder`, op.data, raw);
  if (op.type === 'export') {
    const key = op.data.exportUrl;
    const blob = await store.getImage(key);
    if (!blob) return null; // the picture is lost, which must not hold up everything after it
    const drawing = await api.post(`${path}/${op.id}/export`, { pngBase64: await blobToBase64(blob) }, raw);
    still();
    await store.keepImage(drawing.exportUrl, blob, key);
    return drawing;
  }
  for (const key of store.waitingImages(store.settle(op.data))) {
    const blob = await store.getImage(key);
    if (!blob) continue;
    const form = new FormData();
    form.append('image', blob, 'image');
    const { url } = await api.post('/upload/image', form, raw);
    still();
    await store.keepImage(url, blob, key);
  }
  return api.put(`${path}/${op.id}`, { ...store.settle(op.data), baseEdits: op.base.edits, change: op.change }, raw);
}

// Sends the waiting list in order. Returns what the server said about changes it can't take, which stay in the list.
async function send() {
  const skip = new Set();
  let refused = null;
  for (let op; (op = await store.nextToSend(skip));) {
    try {
      const answer = await request(() => deliver(op), 180);
      if (await store.wasSent(op, answer)) announce([op.id]);
    } catch (e) {
      const status = e.response?.status;
      if (op.type === 'update' && status === 409) { await store.compare(op, e.response.data.current); announce([op.id]); }
      else if (op.type === 'delete' && status === 409) {
        await store.undoDelete(op);
        again = { sendOnly: false };
        set({ notice: `“${op.title || 'Untitled'}” was changed on another device, so it was not deleted` });
      } else if (op.type === 'delete' && status === 404) await store.wasSent(op);
      else if (op.type === 'reorder' && (status === 400 || status === 404)) { await store.giveUpOrder(op); again ??= { sendOnly: false }; }
      else if (status === 404 || status === 410) announce(await store.deletedElsewhere(op.kind, [op.id]));
      // Others may depend on a new note or page, and these say "later" about everything
      else if (!status || op.type === 'create' || [401, 408, 423, 429, 502, 503, 504].includes(status)) throw e;
      else { skip.add(op.seq); refused = `1 change was refused (${e.response.data?.error || status})`; }
    }
    set(await store.count());
  }
  store.notSent();
  return refused;
}

async function fetchChanges() {
  const since = await store.getMeta('cursor') || 0;
  const { cursor, changed, deleted } = await request(() => api.get('/sync', { ...raw, params: { since } }));
  for (const kind of ['sections', 'pages', 'notes', 'drawings']) {
    const ids = await store.missing(kind, changed[kind]);
    const size = kind === 'drawings' ? 5 : 50;
    for (let i = 0; i < ids.length; i += size) {
      const docs = await request(() => api.post('/sync/docs', { kind, ids: ids.slice(i, i + size) }, raw));
      announce(await store.receive(kind, docs));
    }
    announce(await store.deletedElsewhere(kind, deleted[kind]));
    if (kind === 'notes') { await store.setMeta('filled', true); window.dispatchEvent(new Event('notes:filled')); }
  }
  await store.setMeta('cursor', cursor);
}

// Pictures, one at a time and after everything else, so they show without a connection too
let fetching = false;
async function fetchImages() {
  if (fetching) return;
  fetching = true;
  const owner = user;
  try {
    for (const url of await store.imagesIn(['notes', 'pages'])) {
      if (user !== owner) return;
      if (store.hasImage(url)) continue;
      const res = await fetch(url);
      const blob = res.ok && await res.blob();
      if (blob && user === owner) await store.keepImage(url, blob);
    }
  } catch { /* the next sync tries again */ } finally { fetching = false; }
}

// ── What the screens use (through client/src/api) ──

const changedHere = async result => {
  const done = await result;
  if (user) {
    set(await store.count());
    sync({ sendOnly: true });
  }
  return done;
};
export const create = (kind, data) => changedHere(store.create(kind, data));
export const update = (kind, id, data, from) => changedHere(store.update(kind, id, data, from));
export const remove = (kind, id) => changedHere(store.remove(kind, id));
export const reorder = (sectionId, data) => changedHere(store.reorder(sectionId, data));
export const conflicts = () => opened.then(store.conflicts);
export const conflict = id => opened.then(() => store.conflict(id));
export const keptVersions = () => opened.then(store.kept);
export const resolveConflict = async (id, chosen, options) => announce(await changedHere(store.resolve(id, chosen, options)));
export const restoreVersion = async key => { const id = await changedHere(store.restore(key)); announce([id]); return id; };
export const clearNotice = () => set({ notice: null });
export async function exportDrawing(id, pngBase64) {
  const png = new Blob([Uint8Array.from(atob(pngBase64), c => c.charCodeAt(0))], { type: 'image/png' });
  const exportUrl = await store.addImage(png);
  await changedHere(store.exportDrawing(id, exportUrl));
  return { exportUrl };
}

// Not on this device: it may have been made elsewhere a moment ago
export async function get(kind, id) {
  await opened;
  const here = await store.get(kind, id);
  if (here) return here;
  const ok = await sync();
  const doc = await store.get(kind, id);
  if (!doc) throw ok ? 'Not found' : 'Network Error';
  return doc;
}

// The very first time on a device there is nothing to show until the notes have arrived
async function filled() {
  await opened;
  if (await store.getMeta('filled')) return;
  await Promise.race([new Promise(r => window.addEventListener('notes:filled', r, { once: true })), sync()]);
}
export const list = async kind => { await filled(); return store.list(kind); };
export async function pagesOf(sectionId) {
  await filled();
  if (!await store.get('sections', sectionId)) await sync();
  return store.pagesOf(sectionId);
}
export const search = async q => { await filled(); return store.search(q); };

// Shared notes belong to someone else: only the last copy seen is kept, to read
export async function lastCopy(path, fetchIt, worthKeeping = () => true) {
  try {
    const data = await fetchIt();
    await store.setMeta(`copy:${path}`, worthKeeping(data) ? data : undefined);
    return data;
  } catch (e) {
    if (e === 'Not found') await store.setMeta(`copy:${path}`, undefined);
    const copy = e === 'Network Error' && await store.getMeta(`copy:${path}`);
    if (!copy) throw e;
    return Array.isArray(copy) ? copy : { ...copy, permission: 'view', allowClone: false };
  }
}
