import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeParts, wordChanges, withPreviews } from '../client/src/lib/merge.js';

const p = t => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
const text = blocks => blocks.map(b => b.content[0].text).join('+');
const show = (base, mine, online) => mergeParts(...[base, mine, online].map(s => (s ? s.split(' ').map(p) : []))).filter(x => !x.same).map(x => `${text(x.base)}|${text(x.mine)}|${text(x.online)}>${x.pick}`);

test('changes in different paragraphs are chosen beforehand, the same paragraph is not', () => {
  assert.deepEqual(show('a b c d', 'a2 b c d', 'a b c d2'), ['a|a2|a>mine', 'd|d|d2>online']);
  assert.deepEqual(show('a b c', 'a b2 c', 'a b3 c'), ['b|b2|b3>null']);
  assert.deepEqual(show('a b c', 'a2 b c', 'a b2 c'), ['a|a2|a>mine', 'b|b|b2>online']);
});
test('added and removed paragraphs', () => {
  assert.deepEqual(show('a b', 'a x b', 'a b y'), ['|x|>mine', '||y>online']);
  assert.deepEqual(show('a b c', 'a c', 'a b c2'), ['b+c|c|b+c2>null']);
  assert.deepEqual(show('a b', 'a b x', 'a b y'), ['|x|y>null']);
  assert.deepEqual(show('', 'x', ''), ['|x|>mine']);
  assert.deepEqual(show('a b', 'a z', 'a z'), []);
});
test('taking one side everywhere gives exactly that side, for many random notes', () => {
  let seed = 7;
  const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const change = list => list.flatMap(x => [[x], [x], [x], [], [x, `n${rnd(5)}`], [`c${rnd(5)}`]][rnd(6)]);
  for (let i = 0; i < 3000; i++) {
    const base = Array.from({ length: rnd(9) }, () => `b${rnd(4)}`);
    const three = [base, change(base), change(base)].map(l => l.map(p));
    const parts = mergeParts(...three);
    ['base', 'mine', 'online'].forEach((side, k) => assert.deepEqual(parts.flatMap(x => x[side]), three[k]));
    if (JSON.stringify(three[1]) === JSON.stringify(three[0])) assert.deepEqual(parts.flatMap(x => x[x.pick]), three[2]);
  }
});
test('words: removed and added', () => {
  assert.deepEqual(wordChanges('buy two eggs', 'buy three eggs today'), [['buy ', 'same'], ['two', 'removed'], ['three', 'added'], [' eggs', 'same'], [' today', 'added']]);
  assert.deepEqual(wordChanges('', 'x'), [['x', 'added']]);
});
test('a new preview of a drawing is not a change of the note', () => {
  const d = url => ({ type: 'drawingBlock', attrs: { drawingId: '1', exportUrl: url } });
  assert.ok(mergeParts([d('a')], [d('b')], [d('c')])[0].same);
  assert.equal(withPreviews({ type: 'doc', content: [p('x'), d('old')] }, { type: 'doc', content: [d('new')] }).content[1].attrs.exportUrl, 'new');
});
