import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useVault } from '../VaultContext.jsx';
import { vaultApi } from '../../api/vault.js';
import Icon from '../components/Icon.jsx';
import { parseLinkHash, matchCode, sealAnswer } from '../lib/link.js';
import { getDeviceCredential, passkeysSupported, describePasskeyError } from '../lib/passkey.js';
import { guessDeviceName } from '../lib/enroll.js';
import { wipe } from '../crypto/encoding.js';

// Phone side of "unlock with your phone", opened by scanning the QR on the computer.
// One fingerprint and the computer unlocks. The phone's own vault is not opened: if it was locked, it stays locked.
export default function LinkApprove() {
  const { hash } = useLocation();
  const { phase, meta, statusInfo, rawForTransfer } = useVault();
  const parsed = useMemo(() => parseLinkHash(hash), [hash]);
  const [info, setInfo] = useState(null);
  const [gone, setGone] = useState(null); // expired / already used
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const device = getDeviceCredential();
  const hasPasskey = passkeysSupported() && !!device && (meta
    ? meta.passkeys.some(p => p.credentialID === device)
    : (statusInfo?.passkeyCount || 0) > 0);
  const [usePassword, setUsePassword] = useState(!hasPasskey);
  const [totp, setTotp] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (!parsed) return;
    matchCode(parsed.linkId, parsed.pub).then(setCode);
    vaultApi.linkInfo(parsed.linkId).then(setInfo).catch(err => {
      if (err.status === 410 || err.status === 404) setGone(err.message);
      else setError(err.message);
    });
  }, [parsed]);

  async function approve(e) {
    e?.preventDefault();
    const wasLocked = phase !== 'unlocked';
    setBusy(true); setError(null);
    let raw;
    try {
      raw = await rawForTransfer(usePassword ? { method: 'password', code: totp, password } : { method: 'passkey' });
      const answer = await sealAnswer(raw, parsed.linkId, parsed.pub);
      await vaultApi.linkApprove(parsed.linkId, { ...answer, deviceName: guessDeviceName() });
      setDone(true);
      setPassword(''); setTotp('');
    } catch (err) {
      if (err.status === 410) setGone(err.message);
      else setError(describePasskeyError(err));
    } finally {
      if (raw) wipe(raw);
      // The fingerprint opened the server gate for this phone too; close it again so the phone stays locked
      if (wasLocked) vaultApi.lock().catch(() => {});
      setBusy(false);
    }
  }

  if (!parsed || gone) {
    return (
      <div className="v-center"><div className="v-card v-panel v-empty">
        <Icon name={gone ? 'history' : 'warning'} size={30} />
        <div className="v-h2">{gone ? 'This QR code can’t be used' : 'This link isn’t complete'}</div>
        <div style={{ maxWidth: 300 }}>{gone || 'Scan the QR code on the computer again.'}</div>
        <Link to="/" className="v-btn">Close</Link>
      </div></div>
    );
  }

  if (done) {
    return (
      <div className="v-center"><div className="v-card"><div className="v-panel v-empty" style={{ padding: '28px 8px' }}>
        <span className="v-lockmark" style={{ margin: 0 }}><Icon name="check" size={26} /></span>
        <h1 className="v-h1">Computer unlocked</h1>
        <p className="v-sub" style={{ textAlign: 'center', maxWidth: 300 }}>{info?.deviceName || 'Your computer'} is opening your vault now. You can put your phone away.</p>
        <Link to="/" className="v-btn primary">Done</Link>
      </div></div></div>
    );
  }

  return (
    <div className="v-center">
      <div className="v-card">
        <div className="v-panel">
          <div className="v-lockmark"><Icon name="fingerprint" size={26} /></div>
          <h1 className="v-h1">Unlock {info?.deviceName || 'your computer'}</h1>
          <p className="v-sub" style={{ marginBottom: 16 }}>Check the computer shows the same code, then confirm with your fingerprint.</p>
          <div className="v-banner" style={{ display: 'block', marginBottom: 18, textAlign: 'center' }}>
            <div className="mono tnum" style={{ fontSize: 30, letterSpacing: '.14em', color: 'var(--text)' }} aria-label="Matching code">{code}</div>
          </div>

          {!usePassword ? (
            <>
              <button type="button" className="v-btn primary lg block" disabled={busy || !info} onClick={() => approve()}>
                <Icon name="fingerprint" size={20} /> {busy ? 'Waiting for your fingerprint…' : 'Confirm with fingerprint'}
              </button>
              <div style={{ textAlign: 'center', marginTop: 12 }}>
                <button type="button" className="v-linkbtn" onClick={() => { setUsePassword(true); setError(null); }}>Use authenticator code + master password</button>
              </div>
            </>
          ) : (
            <form onSubmit={approve}>
              {!hasPasskey && <p className="v-hint" style={{ marginTop: 0 }}>This phone has no fingerprint unlock for the vault yet. You can add it in Vault → Settings.</p>}
              <div className="v-field">
                <label className="v-label" htmlFor="la-code">Authenticator code</label>
                <input id="la-code" className="v-input mono tnum" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={totp} onChange={e => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))} style={{ fontSize: 20, letterSpacing: '.3em', textAlign: 'center' }} />
              </div>
              <div className="v-field">
                <label className="v-label" htmlFor="la-pw">Master password</label>
                <input id="la-pw" className="v-input" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
              </div>
              <button type="submit" className="v-btn primary lg block" disabled={busy || !info || totp.length !== 6 || !password}>{busy ? 'Unlocking…' : 'Unlock computer'}</button>
              {hasPasskey && <div style={{ textAlign: 'center', marginTop: 12 }}><button type="button" className="v-linkbtn" onClick={() => { setUsePassword(false); setError(null); }}>Use fingerprint instead</button></div>}
            </form>
          )}
          {error && <div className="v-error" role="alert">{error}</div>}
          <div style={{ textAlign: 'center', marginTop: 14 }}>
            <Link to="/" className="v-linkbtn">Not me, cancel</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
