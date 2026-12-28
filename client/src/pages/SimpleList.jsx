import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSynced } from '../offline/sync.js';
import { getNotes, getNote, createNote, updateNote, deleteNote } from '../api/notes.js';
import Loader from '../components/common/Loader.jsx';
import ConfirmDialog from '../components/common/ConfirmDialog.jsx';
import ThemeToggle from '../components/common/ThemeToggle.jsx';
import { MenuButton, RenameInput, PencilIcon, TrashIcon } from '../components/common/ActionMenu.jsx';

const GRID_BG = {
  backgroundColor: 'var(--bg)',
  backgroundImage: 'linear-gradient(var(--grid-line) 1px,transparent 1px),linear-gradient(90deg,var(--grid-line) 1px,transparent 1px)',
  backgroundSize: '32px 32px',
};

const NOTE_COLORS = ['#7c6cff', '#5be3a0', '#f5a524', '#ec5d8a'];

function relativeTime(date) {
  const diff = Date.now() - new Date(date).getTime();
  const mins = Math.floor(diff / 60000);
  const hrs = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 60) return `${mins || 1}M AGO`;
  if (hrs < 24) return `${hrs}H AGO`;
  if (days === 1) return 'YESTERDAY';
  if (days < 7) return `${days} DAYS`;
  if (days < 14) return 'LAST WEEK';
  return `${Math.floor(days / 7)}W AGO`;
}

const BackArrow = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M19 12H5M12 19l-7-7 7-7"/>
  </svg>
);

const PlusIcon = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 5v14M5 12h14"/>
  </svg>
);

const DocIcon = ({ color }) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
    <path d="M14 2v6h6"/>
    <path d="M8 13h8M8 17h5"/>
  </svg>
);

export default function SimpleList() {
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [renamingId, setRenamingId] = useState(null);
  const navigate = useNavigate();

  const load = async () => {
    try { setNotes(await getNotes()); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  useSynced(load);

  const handleCreate = async () => {
    const note = await createNote({ title: 'Untitled', content: {} });
    navigate(`/simple/${note._id}`);
  };

  const handleRename = async (note, title) => {
    setRenamingId(null);
    setNotes(prev => prev.map(n => (n._id === note._id ? { ...n, title } : n)));
    try {
      // The list doesn't hold note bodies, and the save endpoint rewrites the body it is given,
      // so send the current content back alongside the new title.
      const { content } = await getNote(note._id);
      await updateNote(note._id, { title, content });
    } catch { load(); }
  };

  const handleDelete = async () => {
    await deleteNote(deleteTarget._id);
    setDeleteTarget(null);
    load();
  };

  if (loading) return <Loader fullScreen />;

  return (
    <div className="min-h-screen flex flex-col" style={GRID_BG}>
      <div style={{ height: 3, background: 'linear-gradient(90deg,var(--accent),var(--accent-2) 55%,transparent)' }} />

      <style>{`
        .simplelist-header { padding: 18px 26px; }
        .simplelist-badge { display: inline; }
        .simplelist-grid { padding: 20px 26px; }
        @media (max-width: 640px) {
          .simplelist-header { padding: 14px 16px; }
          .simplelist-badge { display: none; }
          .simplelist-grid { padding: 16px 16px; }
        }
      `}</style>

      {/* Header */}
      <div className="simplelist-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--border-faint)', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1, overflow: 'hidden' }}>
          <button
            onClick={() => navigate('/')}
            style={{ display: 'flex', alignItems: 'center', gap: 7, fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: '0.08em', color: 'var(--text-dim)', background: 'none', border: 'none', cursor: 'pointer', flexShrink: 0 }}
          >
            <BackArrow /> HOME
          </button>
          <span style={{ width: 1, height: 18, background: 'var(--divider)', flexShrink: 0 }} />
          <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 20, fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Simple Notes</span>
          <span className="simplelist-badge" style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, letterSpacing: '0.1em', color: 'var(--accent)', border: '1px solid rgba(124,108,255,.4)', borderRadius: 20, padding: '3px 9px', flexShrink: 0 }}>
            {String(notes.length).padStart(2, '0')} NOTES
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <ThemeToggle />
          <button
            onClick={handleCreate}
            style={{ display: 'flex', alignItems: 'center', gap: 7, fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: '0.06em', color: 'var(--accent-fg)', background: 'var(--accent)', border: 'none', borderRadius: 7, padding: '9px 15px', fontWeight: 600, cursor: 'pointer' }}
          >
            <PlusIcon /> NEW NOTE
          </button>
        </div>
      </div>

      {/* Grid */}
      <div className="simplelist-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(280px,100%), 1fr))', gap: 14 }}>
        {notes.map((note, i) => {
          const color = NOTE_COLORS[i % NOTE_COLORS.length];
          return (
            <div
              key={note._id}
              onClick={() => { if (renamingId !== note._id) navigate(`/simple/${note._id}`); }}
              style={{
                position: 'relative',
                border: '1px solid var(--border)',
                borderRadius: 9,
                padding: 20,
                background: 'var(--card-subtle)',
                overflow: 'hidden',
                cursor: 'pointer',
                transition: 'border-color 0.15s, background 0.15s',
              }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = `${color}60`; e.currentTarget.style.background = `${color}08`; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.background = 'var(--card-subtle)'; }}
            >
              <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, background: color }} />
              {/* Icon row reserves the top-right corner for the delete button — nothing overlaps */}
              <div style={{ color, marginTop: 6 }}><DocIcon color={color} /></div>
              {renamingId === note._id ? (
                <RenameInput
                  className="card-rename-input"
                  label="Note name"
                  initial={note.title || 'Untitled'}
                  onSave={title => handleRename(note, title)}
                  onCancel={() => setRenamingId(null)}
                />
              ) : (
                <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 17, fontWeight: 600, color: 'var(--text-2)', marginTop: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {note.title || 'Untitled'}
                </div>
              )}
              <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: 'var(--text-label)', letterSpacing: '0.08em', marginTop: 8 }}>
                UPDATED {relativeTime(note.updatedAt)}
              </div>
              <MenuButton
                className="card-menu-btn"
                label={`Options for ${note.title || 'Untitled'}`}
                items={[
                  { label: 'Rename', icon: <PencilIcon />, onSelect: () => setRenamingId(note._id) },
                  { label: 'Delete', icon: <TrashIcon />, danger: true, onSelect: () => setDeleteTarget(note) },
                ]}
              />
            </div>
          );
        })}

        {/* New note placeholder card */}
        <div
          onClick={handleCreate}
          style={{
            border: '1px dashed var(--border-dashed)',
            borderRadius: 9,
            minHeight: 138,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            cursor: 'pointer',
            transition: 'border-color 0.15s',
          }}
          onMouseEnter={e => e.currentTarget.style.borderColor = 'rgba(124,108,255,.5)'}
          onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--border-dashed)'}
        >
          <span style={{ color: 'var(--accent)' }}><PlusIcon size={22} /></span>
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: '0.08em', color: 'var(--text-dim)' }}>NEW NOTE</span>
        </div>
      </div>

      {notes.length === 0 && (
        <div style={{ textAlign: 'center', padding: '60px 20px' }}>
          <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 17, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>No notes yet</div>
          <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: '0.04em', color: 'var(--text-label)' }}>PRESS + TO CREATE YOUR FIRST NOTE</div>
        </div>
      )}

      <style>{`
        .card-menu-btn {
          position: absolute; top: 10px; right: 10px;
          display: flex; align-items: center; justify-content: center; width: 28px; height: 24px; padding: 0;
          background: var(--border-faint); border: 1px solid var(--border-faint); border-radius: 6px;
          color: var(--text-dim); cursor: pointer;
          opacity: 0; transition: opacity 0.15s, color 0.15s, border-color 0.15s;
        }
        div:hover > .card-menu-btn, .card-menu-btn.is-open, .card-menu-btn:focus-visible { opacity: 1; }
        .card-menu-btn:hover, .card-menu-btn.is-open { color: var(--text); border-color: var(--border); }
        .card-menu-btn:focus-visible { outline: 1.5px solid var(--accent); outline-offset: 1px; }
        @media (hover: none) { .card-menu-btn { opacity: 1; } }
        .card-rename-input {
          display: block; width: calc(100% + 16px); margin: 13px -8px -3px; padding: 2px 7px;
          font-family: 'Space Grotesk', sans-serif; font-size: 17px; font-weight: 600; color: var(--text);
          background: var(--surface); border: 1px solid var(--accent); border-radius: 6px; outline: none;
        }
      `}</style>

      {deleteTarget && (
        <ConfirmDialog
          title="Delete note?"
          message={`Delete "${deleteTarget.title}"?`}
          danger
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}
