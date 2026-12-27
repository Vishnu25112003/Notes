import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const MINUTES = [0, 1, 5, 15];
const FREE_TRIES = 3;

// The 6-digit PIN lock. `store` reads and writes one string (encrypted by Windows, see main.js); `now` is for the tests.
export function createLock(store, now = Date.now) {
  let state = null;
  try { state = JSON.parse(store.read()); } catch { /* no PIN set yet */ }
  let locked = !!state;
  let opened = !state; // unlocked at least once since the app started
  let awaySince = null;

  const save = () => (state ? store.write(JSON.stringify(state)) : store.clear());
  const hash = (pin, salt) => scryptSync(pin, Buffer.from(salt, 'base64'), 32);
  const waitSeconds = () => Math.max(0, Math.ceil(((state?.waitUntil || 0) - now()) / 1000));
  const matches = pin => timingSafeEqual(hash(pin, state.salt), Buffer.from(state.hash, 'base64'));

  // Wrong tries are saved, so closing the app does not reset the wait
  function check(pin) {
    if (waitSeconds()) return false;
    if (matches(String(pin))) { state.fails = 0; state.waitUntil = 0; save(); return true; }
    state.fails++;
    // 30 s after the third wrong try, doubling up to an hour
    if (state.fails >= FREE_TRIES) state.waitUntil = now() + Math.min(30000 * 2 ** (state.fails - FREE_TRIES), 3600000);
    save();
    return false;
  }

  const lock = {
    status: () => ({ kind: 'pin', available: true, enabled: !!state, locked, minutes: state?.minutes ?? 5, waitSeconds: waitSeconds() }),
    // Until the first unlock, nothing may be fetched from the server
    blocksServer: () => !opened,
    unlock({ pin }) {
      if (state && locked && check(pin)) { locked = false; opened = true; }
      return lock.status();
    },
    // Changing or removing an existing PIN needs that PIN
    configure({ pin, currentPin, enabled, minutes }) {
      if (locked) return { ...lock.status(), error: 'The app is locked' };
      if (pin !== undefined || enabled === false) {
        if (state && !check(currentPin)) return { ...lock.status(), error: 'Wrong PIN' };
        if (enabled === false) state = null;
        else if (!/^\d{6}$/.test(pin)) return { ...lock.status(), error: 'The PIN must be 6 digits' };
        else {
          const salt = randomBytes(16).toString('base64');
          state = { salt, hash: hash(pin, salt).toString('base64'), minutes: state?.minutes ?? 5, fails: 0, waitUntil: 0 };
        }
      }
      if (state && MINUTES.includes(minutes)) state.minutes = minutes;
      save();
      return lock.status();
    },
    lockNow() { if (state) locked = true; return locked; },
    away() { awaySince ??= now(); },
    // Returns true when the time away was long enough to lock
    back() {
      const long = awaySince !== null && state && now() - awaySince >= state.minutes * 60000;
      awaySince = null;
      return long ? lock.lockNow() : false;
    },
    // Forgot PIN: main.js signs out first
    forget() { state = null; locked = false; opened = true; save(); return lock.status(); },
  };
  return lock;
}
