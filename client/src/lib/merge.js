// Compares two versions of a note with the one both came from

// The preview of a drawing gets a new address with every save; that is not a change of the text around it
const plain = value => JSON.stringify(value, (key, v) => (key === 'exportUrl' ? undefined : v));
export const sameText = (a, b) => plain(a) === plain(b);

// Index pairs of the longest list of items that both have in the same order
function common(a, b) {
  let start = 0, enda = a.length, endb = b.length;
  while (start < enda && start < endb && a[start] === b[start]) start++;
  while (enda > start && endb > start && a[enda - 1] === b[endb - 1]) { enda--; endb--; }
  const pairs = Array.from({ length: start }, (_, i) => [i, i]);
  const [n, m] = [enda - start, endb - start];
  // shortcut: a middle part of over 4 million comparisons counts as all changed, a faster algorithm if notes get that big
  if (n * m <= 4e6) {
    const w = m + 1, len = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      len[i * w + j] = a[start + i] === b[start + j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    }
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[start + i] === b[start + j]) pairs.push([start + i++, start + j++]);
      else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) i++;
      else j++;
    }
  }
  for (let i = 0; i < a.length - enda; i++) pairs.push([enda + i, endb + i]);
  return pairs;
}

const part = (base, mine, online) => {
  if (sameText(mine, online)) return { same: true, base, mine, online, pick: 'mine' };
  // Changed on one side only: that side is chosen beforehand. On both: the person has to choose.
  return { same: false, base, mine, online, pick: sameText(mine, base) ? 'online' : sameText(online, base) ? 'mine' : null };
};

// The parts of a note in order. Each has the paragraphs of the three versions, and the side to `pick`.
export function mergeParts(base, mine, online) {
  const keys = [base, mine, online].map(blocks => blocks.map(plain));
  const [inMine, inOnline] = [new Map(common(keys[0], keys[1])), new Map(common(keys[0], keys[2]))];
  const parts = [];
  let [b, m, o] = [0, 0, 0];
  const changed = (toB, toM, toO) => {
    const three = [base.slice(b, toB), mine.slice(m, toM), online.slice(o, toO)];
    [b, m, o] = [toB, toM, toO];
    const count = three[0].length;
    // Neighbouring paragraphs, each changed on its own, are chosen one by one
    if (count > 1 && three.every(x => x.length === count)) for (let i = 0; i < count; i++) parts.push(part(...three.map(x => [x[i]])));
    else if (three.some(x => x.length)) parts.push(part(...three));
  };
  for (let i = 0; i < base.length; i++) {
    if (!inMine.has(i) || !inOnline.has(i)) continue;
    changed(i, inMine.get(i), inOnline.get(i));
    parts.push(part([base[i]], [mine[m]], [online[o]]));
    b++; m++; o++;
  }
  changed(base.length, mine.length, online.length);
  return parts;
}

// Words as [text, 'same' | 'removed' | 'added']
export function wordChanges(before, after) {
  const [a, b] = [before, after].map(t => t.match(/\s+|[^\s]+/g) || []);
  const out = [];
  const add = (text, kind) => { if (!text) return; if (out.at(-1)?.[1] === kind) out.at(-1)[0] += text; else out.push([text, kind]); };
  let [i, j] = [0, 0];
  for (const [x, y] of [...common(a, b), [a.length, b.length]]) {
    add(a.slice(i, x).join(''), 'removed');
    add(b.slice(j, y).join(''), 'added');
    add(a[x], 'same');
    [i, j] = [x + 1, y + 1];
  }
  return out;
}

// `content` with the drawing previews that are new in `from` since `base`
export function withPreviews(content, from, base = {}) {
  const urls = new Map();
  const walk = (node, fn) => { const n = fn(node); return n.content ? { ...n, content: n.content.map(c => walk(c, fn)) } : n; };
  const isDrawing = n => n.type === 'drawingBlock' && n.attrs?.drawingId;
  walk(from, n => { if (isDrawing(n) && n.attrs.exportUrl) urls.set(n.attrs.drawingId, n.attrs.exportUrl); return n; });
  walk(base, n => { if (isDrawing(n) && urls.get(n.attrs.drawingId) === n.attrs.exportUrl) urls.delete(n.attrs.drawingId); return n; });
  return walk(content, n => (isDrawing(n) && urls.has(n.attrs.drawingId) ? { ...n, attrs: { ...n.attrs, exportUrl: urls.get(n.attrs.drawingId) } } : n));
}
