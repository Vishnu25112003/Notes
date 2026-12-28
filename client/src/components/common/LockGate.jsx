import { useCallback, useEffect, useRef, useState } from 'react';
import { isApp } from '../../lib/platform.js';
import { forgetLock, lockStatus, unlock } from '../../lib/lock.js';
import { LAST_USER } from '../../context/AuthContext.jsx';
import CodeInput from './CodeInput.jsx';
import Loader from './Loader.jsx';

const button = { width: '100%', borderRadius: 8, padding: 13, fontSize: 15, fontWeight: 600, cursor: 'pointer', marginTop: 16, fontFamily: 'inherit', border: 'none', background: 'var(--accent)', color: 'var(--accent-fg)' };

function LockScreen({ lock, onChange }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [wait, setWait] = useState(lock.waitSeconds || 0);
  const usesPin = lock.kind === 'pin';

  useEffect(() => {
    if (!wait) return undefined;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const tryUnlock = useCallback(async (value) => {
    setBusy(true); setError('');
    const next = await unlock(value);
    setBusy(false); setPin('');
    if (!next.locked) return onChange(next);
    setWait(next.waitSeconds || 0);
    setError(next.error || (next.waitSeconds ? 'Too many wrong tries.' : 'Wrong PIN. Try again.'));
  }, [onChange]);

  // Android: show the fingerprint prompt straight away
  const asked = useRef(false);
  useEffect(() => { if (!usesPin && !asked.current) { asked.current = true; tryUnlock(); } }, [usesPin, tryUnlock]);

  async function signOut() {
    setBusy(true);
    await forgetLock();
    localStorage.removeItem(LAST_USER);
    window.location.replace('/auth');
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="lock-title" style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'var(--bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px 16px', overflowY: 'auto', fontFamily: "'Space Grotesk', sans-serif" }}>
      <div style={{ width: '100%', maxWidth: 420, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 16, padding: '40px 32px' }}>
        <h1 id="lock-title" style={{ fontSize: 22, fontWeight: 700, color: 'var(--text)', margin: '0 0 6px' }}>Notespace is locked</h1>
        <p style={{ fontSize: 14, color: 'var(--text-muted)', margin: '0 0 20px' }}>
          {forgot ? 'Sign out on this PC, then sign in again with your authenticator code and set a new PIN. Your notes stay safe, also those not sent yet.' : usesPin ? 'Enter your 6-digit PIN' : "Use your fingerprint or your phone's PIN"}
        </p>
        {usesPin && !forgot && (
          <CodeInput label="PIN" secret autoFocus value={pin} disabled={busy || wait > 0} onChange={v => { setPin(v); if (v.length === 6) tryUnlock(v); }} />
        )}
        <div role="alert" style={{ color: 'var(--error)', fontSize: 13, marginTop: error ? 10 : 0 }}>{error}</div>
        {wait > 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 6 }}>Try again in {wait} seconds.</div>}
        {!usesPin && <button style={button} disabled={busy} onClick={() => tryUnlock()}>Unlock</button>}
        {forgot && <button style={button} disabled={busy} onClick={signOut}>Sign out on this PC</button>}
        {usesPin && (
          <button onClick={() => setForgot(!forgot)} style={{ display: 'block', margin: '16px auto 0', padding: 8, background: 'none', border: 'none', color: 'var(--accent)', fontSize: 13, cursor: 'pointer', textDecoration: 'underline', fontFamily: 'inherit' }}>
            {forgot ? 'Back' : 'Forgot PIN?'}
          </button>
        )}
      </div>
    </div>
  );
}

// Nothing loads before the first unlock. Later locks cover the page but keep it running, so a half-typed note is not lost.
export default function LockGate({ children }) {
  const [lock, setLock] = useState(isApp ? null : { locked: false });
  const [opened, setOpened] = useState(!isApp);
  const show = useCallback((next) => {
    // With nobody signed in there is nothing to protect
    const locked = next.locked && (next.kind === 'pin' || !!localStorage.getItem(LAST_USER));
    setLock({ ...next, locked });
    if (!locked) setOpened(true);
  }, []);

  useEffect(() => {
    if (!isApp) return undefined;
    const check = () => { document.activeElement?.blur(); lockStatus().then(show); };
    check();
    window.addEventListener('app:lock', check);
    return () => window.removeEventListener('app:lock', check);
  }, [show]);

  if (!lock) return <Loader fullScreen />;
  return (
    <>
      {opened && <div inert={lock.locked} style={{ display: 'contents', visibility: lock.locked ? 'hidden' : undefined }}>{children}</div>}
      {lock.locked && <LockScreen lock={lock} onChange={show} />}
    </>
  );
}
