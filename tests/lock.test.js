import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLock } from '../desktop/lock.js';

function setup() {
  const disk = { text: null, time: 1e12 };
  const store = { read: () => disk.text, write: t => { disk.text = t; }, clear: () => { disk.text = null; } };
  return { disk, open: () => createLock(store, () => disk.time) };
}

test('without a PIN nothing is locked', () => {
  const { open } = setup();
  const lock = open();
  assert.deepEqual([lock.status().enabled, lock.status().locked, lock.blocksServer()], [false, false, false]);
  assert.equal(lock.lockNow(), false);
});
test('a PIN locks the next start, and the server is out of reach until it is entered', () => {
  const { disk, open } = setup();
  assert.ok(open().configure({ pin: '12345' }).error);
  open().configure({ pin: '246810' });
  assert.ok(!disk.text.includes('246810'));
  const lock = open();
  assert.ok(lock.status().locked && lock.blocksServer());
  assert.ok(lock.unlock({ pin: '000000' }).locked);
  assert.ok(lock.unlock({}).locked);
  assert.equal(lock.unlock({ pin: '246810' }).locked, false);
  assert.equal(lock.blocksServer(), false);
});
test('wrong tries wait longer and longer, also after a restart', () => {
  const { disk, open } = setup();
  open().configure({ pin: '246810' });
  let lock = open();
  for (let i = 0; i < 3; i++) lock.unlock({ pin: '111111' });
  assert.equal(lock.status().waitSeconds, 30);
  assert.ok(lock.unlock({ pin: '246810' }).locked, 'the right PIN must wait too');
  lock = open();
  assert.equal(lock.status().waitSeconds, 30);
  disk.time += 30000;
  lock.unlock({ pin: '111111' });
  assert.equal(lock.status().waitSeconds, 60);
  disk.time += 60000;
  assert.equal(lock.unlock({ pin: '246810' }).locked, false);
});
test('changing or removing the PIN needs the old one', () => {
  const { open } = setup();
  const lock = open();
  lock.configure({ pin: '246810' });
  assert.ok(lock.configure({ pin: '999999' }).error);
  assert.ok(lock.configure({ enabled: false }).error);
  assert.equal(lock.configure({ pin: '999999', currentPin: '246810' }).error, undefined);
  assert.equal(lock.configure({ enabled: false, currentPin: '999999' }).enabled, false);
});
test('locks after the chosen time away', () => {
  const { disk, open } = setup();
  const lock = open();
  lock.configure({ pin: '246810' });
  lock.configure({ minutes: 1 });
  const away = ms => { lock.away(); disk.time += ms; return lock.back(); };
  assert.equal(away(59000), false);
  assert.equal(away(60000), true);
  lock.unlock({ pin: '246810' });
  lock.configure({ minutes: 0 });
  assert.equal(away(0), true);
  assert.ok(lock.configure({ minutes: 15 }).error, 'settings cannot be changed while locked');
});
