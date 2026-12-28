import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getNote, updateNote } from '../api/notes.js';
import Editor from '../components/editor/Editor.jsx';
import DrawingCanvas from '../components/drawing/DrawingCanvas.jsx';
import Loader from '../components/common/Loader.jsx';
import SaveStatus from '../components/common/SaveStatus.jsx';
import ThemeToggle from '../components/common/ThemeToggle.jsx';
import ExportModal from '../components/common/ExportModal.jsx';
import ShareModal from '../components/share/ShareModal.jsx';
import { getShareSettings } from '../api/share.js';
import { useAutosave } from '../hooks/useAutosave.js';
import { useSynced } from '../offline/sync.js';
import { settle } from '../offline/store.js';

const BackArrow = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M19 12H5M12 19l-7-7 7-7"/>
  </svg>
);

const ExportIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
    <path d="M7 10l5 5 5-5M12 15V3"/>
  </svg>
);

const ShareIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
    <path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>
  </svg>
);

export default function SimpleEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [content, setContent] = useState(null);
  const [drawingId, setDrawingId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [pendingRequests, setPendingRequests] = useState(0);

  const refreshPending = () => {
    getShareSettings('note', id).then(s => setPendingRequests(s.requests.length)).catch(() => {});
  };
  useEffect(() => { refreshPending(); }, [id]);
  const titleRef = useRef(title);
  const contentRef = useRef(content);
  titleRef.current = title;
  contentRef.current = content;
  const shown = useRef({}); // as last loaded or stored

  useEffect(() => {
    getNote(id).then(n => {
      setTitle(n.title);
      setContent(n.content);
      shown.current = { title: n.title, content: n.content };
      setLoading(false);
    }).catch(() => navigate('/simple'));
  }, [id]);

  const contentKey = JSON.stringify(content);
  const saveStatus = useAutosave(
    async () => {
      const now = { title: titleRef.current, content: contentRef.current };
      await updateNote(id, now, shown.current);
      shown.current = now;
    },
    [title, contentKey],
    !loading
  );

  // Changed on another device: show it, but never replace what was typed here and is not stored yet
  const [copy, setCopy] = useState(0);
  const statusRef = useRef(saveStatus);
  statusRef.current = saveStatus;
  useSynced(async ids => {
    if (loading || !ids.has(id)) return;
    const next = await getNote(id).catch(() => null);
    if (!next) { if (statusRef.current !== 'saved') return; navigate('/simple'); return; }
    if (titleRef.current === shown.current.title && next.title !== titleRef.current) { shown.current.title = next.title; setTitle(next.title); }
    if (contentRef.current === shown.current.content && JSON.stringify(settle(contentRef.current)) !== JSON.stringify(next.content)) {
      shown.current.content = next.content;
      setContent(next.content);
      setCopy(c => c + 1);
    }
  });

  if (loading) return <Loader fullScreen />;

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--bg)' }}>
      <div style={{ height: 3, background: 'linear-gradient(90deg,var(--accent),var(--accent-2) 55%,transparent)' }} />

      {/* Top bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 24px', borderBottom: '1px solid var(--border-faint)' }}>
        <button
          onClick={() => navigate('/simple')}
          style={{ display: 'flex', alignItems: 'center', gap: 7, fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: '0.08em', color: 'var(--text-dim)', background: 'none', border: 'none', cursor: 'pointer' }}
        >
          <BackArrow /> NOTES
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            onClick={() => setSharing(true)}
            title="Share this note"
            style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 6, fontFamily: "'JetBrains Mono', monospace", fontSize: 10.5, letterSpacing: '0.07em', color: 'var(--text-mid)', background: 'var(--card-subtle)', border: '1px solid var(--border)', borderRadius: 7, padding: '7px 11px', cursor: 'pointer' }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = 'rgba(124,108,255,.5)'; e.currentTarget.style.color = 'var(--accent)'; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.color = 'var(--text-mid)'; }}
          >
            <ShareIcon /> SHARE
            {pendingRequests > 0 && (
              <span style={{ position: 'absolute', top: -7, right: -7, minWidth: 16, height: 16, borderRadius: 9, background: 'var(--accent)', color: 'var(--accent-fg)', fontSize: 9, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px' }}>
                {pendingRequests}
              </span>
            )}
          </button>
          <button
            onClick={() => setExporting(true)}
            title="Export"
            style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: "'JetBrains Mono', monospace", fontSize: 10.5, letterSpacing: '0.07em', color: 'var(--text-mid)', background: 'var(--card-subtle)', border: '1px solid var(--border)', borderRadius: 7, padding: '7px 11px', cursor: 'pointer' }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = 'rgba(124,108,255,.5)'; e.currentTarget.style.color = 'var(--accent)'; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.color = 'var(--text-mid)'; }}
          >
            <ExportIcon /> EXPORT
          </button>
          <ThemeToggle />
          <SaveStatus status={saveStatus} />
        </div>
      </div>

      <style>{`
        .simple-editor-area { padding: 34px 56px 0; }
        .simple-editor-title { font-size: 34px; }
        @media (max-width: 767px) {
          .simple-editor-area { padding: 20px 16px 0; }
          .simple-editor-title { font-size: 26px; }
        }
      `}</style>

      {/* Editor area */}
      <div className="simple-editor-area" style={{ flex: 1, display: 'flex', flexDirection: 'column', maxWidth: 780, width: '100%', margin: '0 auto' }}>
        <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, letterSpacing: '0.16em', color: 'var(--text-label)', marginBottom: 10 }}>
          UNTITLED · NOTE
        </div>
        <input
          value={title}
          onChange={e => setTitle(e.target.value)}
          placeholder="Title"
          className="simple-editor-title"
          style={{
            fontFamily: "'Space Grotesk', sans-serif",
            fontWeight: 700,
            letterSpacing: '-0.02em',
            color: 'var(--text)',
            background: 'transparent',
            border: 'none',
            outline: 'none',
            width: '100%',
            marginBottom: 8,
          }}
        />
        <Editor
          key={copy}
          content={content}
          onChange={setContent}
          onOpenDrawing={setDrawingId}
          placeholder="Start writing…"
        />
      </div>

      {drawingId && (
        <DrawingCanvas
          drawingId={drawingId}
          onClose={() => setDrawingId(null)}
          onSaved={() => {}}
        />
      )}

      {exporting && (
        <ExportModal title={title} content={content} onClose={() => setExporting(false)} />
      )}

      {sharing && (
        <ShareModal type="note" id={id} onClose={() => { setSharing(false); refreshPending(); }} />
      )}
    </div>
  );
}
