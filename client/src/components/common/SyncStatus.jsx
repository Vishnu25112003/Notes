import { sync, useSyncState } from '../../offline/sync.js';

const MONO = "'JetBrains Mono', monospace";
const changes = n => `${n} CHANGE${n === 1 ? '' : 'S'} WAITING`;
const lastSync = last => {
  if (!last) return 'NOT SYNCED YET';
  const d = new Date(last);
  const day = d.toDateString() === new Date().toDateString() ? '' : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} `;
  return `LAST SYNC ${day}${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`.toUpperCase();
};

const SyncNow = ({ syncing }) => (
  <button
    onClick={() => sync()}
    disabled={syncing}
    style={{ background: 'none', border: 'none', color: 'var(--accent)', cursor: syncing ? 'wait' : 'pointer', font: 'inherit', letterSpacing: 'inherit', padding: '6px 4px', whiteSpace: 'nowrap' }}
  >{syncing ? 'SYNCING…' : 'SYNC NOW'}</button>
);

// Above every screen while changes can't be sent. Editing goes on as usual.
export function OfflineBar() {
  const { problem, waiting, last, syncing } = useSyncState();
  if (!problem) return null;
  return (
    <div role="status" className="offline-bar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', columnGap: 8, padding: '2px 8px', fontFamily: MONO, fontSize: 10, letterSpacing: '0.08em', color: 'var(--text-mid)', background: 'var(--surface)', borderBottom: '1px solid var(--border)' }}>
      <span style={{ color: 'var(--warning)' }}>{problem === 'offline' ? 'OFFLINE' : `NOT SYNCED: ${problem}`}</span>
      {waiting > 0 && <span>{changes(waiting)}</span>}
      <span>{lastSync(last)}</span>
      <SyncNow syncing={syncing} />
    </div>
  );
}

// In the empty space at the bottom of the home screen, so everything else stays where the website has it
export function SyncLine() {
  const { problem, waiting, last, syncing } = useSyncState();
  if (problem) return null; // the bar says it
  return (
    <div className="sync-line" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, height: 40, marginTop: -40, fontFamily: MONO, fontSize: 10, letterSpacing: '0.08em', color: 'var(--text-label)' }}>
      <span>{waiting > 0 ? changes(waiting) : lastSync(last)}</span>
      <SyncNow syncing={syncing} />
    </div>
  );
}
