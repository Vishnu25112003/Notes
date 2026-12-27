import { registerPlugin } from '@capacitor/core';
import { isAndroid } from './platform.js';

// The app lock. Android asks for the phone's fingerprint or PIN (AppLock.java); Windows checks a 6-digit PIN (desktop/lock.js).
const AppLock = isAndroid ? registerPlugin('AppLock') : null;

async function call(action, body) {
  if (AppLock) return AppLock[action](body);
  const res = await fetch(`/device/lock/${action}`, action === 'status' ? undefined : { method: 'POST', body: JSON.stringify(body || {}) });
  return res.json();
}

export const lockStatus = () => call('status');
export const unlock = pin => call('unlock', { pin });
export const configureLock = options => call('configure', options);
// Windows only: signs this PC out and removes its PIN
export const forgetLock = () => call('forgot');
