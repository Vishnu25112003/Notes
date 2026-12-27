import { useCallback, useEffect, useState } from 'react';
import { addDevice, listDevices, removeDevice } from '../../api/auth.js';
import { isApp } from '../../lib/platform.js';
import { configureLock, lockStatus } from '../../lib/lock.js';
import CodeInput from './CodeInput.jsx';
import Modal from './Modal.jsx';

const heading = { color: 'var(--text)', fontFamily: "'Space Grotesk', sans-serif", fontSize: 17, fontWeight: 600, margin: '0 0 6px' };
const text = { color: 'var(--text-label)', fontSize: 13, margin: '0 0 16px', fontFamily: "'Space Grotesk', sans-serif" };
const label = { display: 'block', color: 'var(--text-label)', fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 8 };
const primary = { width: '100%', background: 'var(--accent)', border: 'none', borderRadius: 8, padding: 12, color: 'var(--accent-fg)', fontSize: 14, fontWeight: 600, cursor: 'pointer', marginTop: 16, fontFamily: 'inherit' };
const secondary = { background: 'none', border: '1px solid var(--border)', borderRadius: 8, padding: '9px 13px', color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' };
const problem = { color: 'var(--error)', fontSize: 13, marginTop: 10 };

function AddPasskey({ onAdded }) {
  const [name, setName] = useState('');
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setStatus('loading'); setError(null);
    try { await addDevice(name.trim() || 'New Device'); setStatus('success'); onAdded(); }
    catch (err) { setStatus('error'); setError(String(err)); }
  }

  return (
    <>
      <h3 style={heading}>Add This Device</h3>
      <p style={{ ...text, margin: '0 0 20px' }}>Register this device's biometric sensor for instant login.</p>
      {status === 'success' ? (
        <div style={{ color: 'var(--success)', background: 'var(--success-bg)', border: '1px solid var(--success-border)', borderRadius: 8, padding: '12px 14px', fontSize: 14 }}>
          Device registered successfully! You can now use biometric login on this device.
        </div>
      ) : (
        <form onSubmit={submit}>
          <label htmlFor="device-name" style={label}>Device Name (optional)</label>
          <input
            id="device-name"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="e.g. My MacBook"
            style={{ width: '100%', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 8, padding: '11px 13px', color: 'var(--text)', fontSize: 14, outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit' }}
          />
          {error && <div style={problem}>{error}</div>}
          <button type="submit" disabled={status === 'loading'} style={primary}>
            {status === 'loading' ? 'Registering…' : 'Register Biometric'}
          </button>
        </form>
      )}
    </>
  );
}

function PinForm({ hasPin, onDone, onCancel }) {
  const steps = hasPin ? ['Current PIN', 'New PIN', 'New PIN again'] : ['New PIN', 'New PIN again'];
  const [pins, setPins] = useState([]);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const step = pins.length;

  async function change(v) {
    setValue(v); if (v) setError('');
    if (v.length < 6) return;
    setValue('');
    const all = [...pins, v];
    if (all.length < steps.length) return setPins(all);
    setPins([]);
    const pin = all.at(-1);
    if (pin !== all.at(-2)) return setError('The two new PINs are not the same. Start again.');
    const next = await configureLock({ pin, currentPin: hasPin ? all[0] : undefined });
    if (next.error) return setError(next.waitSeconds ? `Too many wrong tries. Try again in ${next.waitSeconds} seconds.` : next.error);
    onDone(next);
  }

  return (
    <div>
      <span style={label} aria-live="polite">{steps[step]}</span>
      <CodeInput key={step} label={steps[step]} secret autoFocus value={value} onChange={change} />
      <div role="alert" style={error ? problem : undefined}>{error}</div>
      <button style={{ ...secondary, marginTop: 10 }} onClick={onCancel}>Cancel</button>
    </div>
  );
}

function RemovePin({ onDone, onCancel }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  async function change(v) {
    setValue(v); if (v) setError('');
    if (v.length < 6) return;
    setValue('');
    const next = await configureLock({ enabled: false, currentPin: v });
    if (next.error) return setError(next.waitSeconds ? `Too many wrong tries. Try again in ${next.waitSeconds} seconds.` : next.error);
    onDone(next);
  }
  return (
    <div>
      <span style={label}>Current PIN</span>
      <CodeInput label="Current PIN" secret autoFocus value={value} onChange={change} />
      <div role="alert" style={error ? problem : undefined}>{error}</div>
      <button style={{ ...secondary, marginTop: 10 }} onClick={onCancel}>Cancel</button>
    </div>
  );
}

function LockSettings() {
  const [lock, setLock] = useState(null);
  const [form, setForm] = useState(null);
  useEffect(() => { lockStatus().then(setLock); }, []);
  if (!lock) return null;
  const pin = lock.kind === 'pin';
  const done = next => { setLock(next); setForm(null); };
  const change = options => configureLock(options).then(setLock);

  return (
    <>
      <h3 style={heading}>App lock</h3>
      <p style={text}>
        {pin ? 'A 6-digit PIN for this PC. It opens Notespace, not your Vault.'
          : lock.available ? "Notespace asks for your fingerprint or your phone's PIN."
            : 'This phone has no screen lock. Set one in the phone settings to lock Notespace too.'}
      </p>
      {form === 'pin' && <PinForm hasPin={lock.enabled} onDone={done} onCancel={() => setForm(null)} />}
      {form === 'remove' && <RemovePin onDone={done} onCancel={() => setForm(null)} />}
      {!form && lock.available && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {pin && <button style={secondary} onClick={() => setForm('pin')}>{lock.enabled ? 'Change PIN' : 'Set a PIN'}</button>}
          {pin && lock.enabled && <button style={secondary} onClick={() => setForm('remove')}>Remove PIN</button>}
          {!pin && <button style={secondary} onClick={() => change({ enabled: !lock.enabled })}>{lock.enabled ? 'Turn off' : 'Turn on'}</button>}
        </div>
      )}
      {!form && lock.enabled && (
        <label style={{ ...text, display: 'flex', alignItems: 'center', gap: 10, margin: '14px 0 0' }}>
          Lock after leaving
          <select
            value={lock.minutes}
            onChange={e => change({ minutes: Number(e.target.value) })}
            style={{ background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px', color: 'var(--text)', fontSize: 13, fontFamily: 'inherit' }}
          >
            <option value={0}>At once</option>
            <option value={1}>1 minute</option>
            <option value={5}>5 minutes</option>
            <option value={15}>15 minutes</option>
          </select>
        </label>
      )}
    </>
  );
}

const date = d => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function DeviceList({ devices, error, onRemoved }) {
  const [sure, setSure] = useState(null);
  const [failed, setFailed] = useState(null);
  if (error) return <p style={problem}>{error}</p>;
  if (!devices) return null;
  const rows = [
    ...devices.sessions.map(s => ({ ...s, type: 'session', detail: s.current ? 'This device' : `Last used ${date(s.lastUsedAt)}` })),
    ...devices.passkeys.map(p => ({ ...p, type: 'passkey', detail: `Fingerprint sign-in, added ${date(p.addedAt)}` })),
  ];

  async function remove(row) {
    if (sure !== row.id) return setSure(row.id);
    setSure(null); setFailed(null);
    try { await removeDevice(row.type, row.id); onRemoved(); } catch (err) { setFailed(String(err)); }
  }

  return (
    <div style={{ borderTop: '1px solid var(--border)', marginTop: 20, paddingTop: 18 }}>
      <h3 style={heading}>Signed-in devices</h3>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {rows.map(row => (
          <li key={row.type + row.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '9px 0', borderBottom: '1px solid var(--border-faint)' }}>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: 'block', color: 'var(--text)', fontSize: 13.5, overflowWrap: 'anywhere' }}>{row.name}</span>
              <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>{row.detail}</span>
            </span>
            {!row.current && (
              <button
                onClick={() => remove(row)}
                aria-label={sure === row.id ? `Yes, remove ${row.name}` : `Remove ${row.name}`}
                style={{ ...secondary, flexShrink: 0, ...(sure === row.id && { color: 'var(--error)', borderColor: 'var(--error)' }) }}
              >{sure === row.id ? 'Yes, remove' : 'Remove'}</button>
            )}
          </li>
        ))}
      </ul>
      {failed && <div style={problem}>{failed}</div>}
    </div>
  );
}

export default function DevicesModal({ onClose }) {
  const [devices, setDevices] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => listDevices().then(setDevices, err => setError(`Could not load your devices: ${err}`)), []);
  useEffect(() => { load(); }, [load]);

  return (
    <Modal title={isApp ? 'Lock & devices' : undefined} onClose={onClose}>
      <div style={{ padding: '4px 0', maxHeight: '70vh', overflowY: 'auto' }}>
        {isApp ? <LockSettings /> : <AddPasskey onAdded={load} />}
        <DeviceList devices={devices} error={error} onRemoved={load} />
      </div>
    </Modal>
  );
}
