import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import '@excalidraw/excalidraw/index.css';
import { getDrawing, updateDrawing, exportDrawing } from '../../api/drawings.js';
import { solveDrawing } from '../../api/solve.js';
import { useTheme } from '../../context/ThemeContext.jsx';
import { useBackClose } from '../../lib/platform.js';
import { blobToBase64 } from '../../lib/files.js';
import { isOffline } from '../../api/client.js';
import ConfirmDialog from '../common/ConfirmDialog.jsx';
import PowerButton from '../ui/power-button.jsx';

// Fonts are copied next to the page at build time (vite.config.js), so drawing works offline
window.EXCALIDRAW_ASSET_PATH = '/';

const ExcalidrawLazy = lazy(() =>
  import('@excalidraw/excalidraw').then(m => ({ default: m.Excalidraw }))
);

// How long the pen must stay idle before an auto-solve fires. Kept snappy so
// answers appear almost as soon as you stop writing.
const AUTO_SOLVE_IDLE_MS = 1500;

// Answers longer than this go below the question as a wrapped paragraph
// instead of inline after the "=" (Excalidraw text never wraps on its own)
const INLINE_ANSWER_MAX_CHARS = 30;

const wrapText = (str, maxCharsPerLine) => {
  const lines = [];
  for (const paragraph of str.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (line && (line.length + 1 + word.length) > maxCharsPerLine) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    lines.push(line);
  }
  return lines.join('\n');
};

const versionOf = elements => elements.map(el => `${el.id}:${el.version}`).join('|');

const PencilIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 20h9"/>
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>
  </svg>
);

export default function DrawingCanvas({ drawingId, onClose, onSaved }) {
  const { theme } = useTheme();
  const [initialData, setInitialData] = useState(null);
  const [excalidrawAPI, setExcalidrawAPI] = useState(null);
  const [saving, setSaving] = useState(false);
  const [solving, setSolving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const shown = useRef(null); // the drawing as last loaded or stored
  const savedVersion = useRef(null); // null until the drawing is on screen
  const [autoSolve, setAutoSolve] = useState(true);
  const [toast, setToast] = useState(null);
  const solvingRef = useRef(false);
  const autoTimerRef = useRef(null);
  const lastAutoSigRef = useRef('');
  const toastTimerRef = useRef(null);

  const showToast = useCallback((message) => {
    setToast(message);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 1800);
  }, []);

  const handleAutoToggle = useCallback((next) => {
    setAutoSolve(next);
    showToast(next ? 'Auto mode ON' : 'Auto mode OFF');
  }, [showToast]);

  // The note underneath still has the cursor, which would open the phone keyboard over the drawing
  useEffect(() => { document.activeElement?.blur(); }, []);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  const load = useCallback(() => {
    if (!drawingId) return;
    setFailed(false);
    setLoading(true);
    getDrawing(drawingId)
      .then(d => {
        shown.current = { sceneData: d.sceneData };
        setInitialData(d.sceneData && Object.keys(d.sceneData).length > 0 ? d.sceneData : null);
        setLoading(false);
      })
      // Never show an empty canvas instead: saving that would wipe the real drawing
      .catch(() => { setFailed(true); setLoading(false); });
  }, [drawingId]);
  useEffect(() => { load(); }, [load]);

  const changed = useCallback(() => (
    !!excalidrawAPI && savedVersion.current !== null && versionOf(excalidrawAPI.getSceneElements()) !== savedVersion.current
  ), [excalidrawAPI]);

  const handleSave = useCallback(async () => {
    if (!excalidrawAPI || !drawingId) return false;
    setSaving(true);
    try {
      const elements = excalidrawAPI.getSceneElements();
      const appState = excalidrawAPI.getAppState();
      const files = excalidrawAPI.getFiles();
      const version = versionOf(elements);
      const used = new Set(elements.map(el => el.fileId));
      const sceneData = {
        elements,
        appState: { viewBackgroundColor: appState.viewBackgroundColor },
        files: Object.fromEntries(Object.entries(files).filter(([id]) => used.has(id))), // pictures inside the drawing
      };
      await updateDrawing(drawingId, { sceneData }, shown.current);
      shown.current = { sceneData };

      const { exportToBlob } = await import('@excalidraw/excalidraw');
      const blob = await exportToBlob({ elements, mimeType: 'image/png', appState, files });
      const base64 = await blobToBase64(blob);
      const updated = await exportDrawing(drawingId, { pngBase64: base64 });
      window.dispatchEvent(new CustomEvent('drawing-saved', {
        detail: { drawingId, exportUrl: updated.exportUrl },
      }));
      savedVersion.current = version;
      if (onSaved) onSaved(updated.exportUrl);
      return true;
    } catch (e) {
      console.error('Drawing save error:', e);
      alert(isOffline(e) ? 'No internet connection. The drawing is not saved yet. Keep it open and try again.' : 'Could not save the drawing. Please try again.');
      return false;
    } finally {
      setSaving(false);
    }
  }, [excalidrawAPI, drawingId, onSaved]);

  // Back must not throw a drawing away
  useBackClose(async () => { if (!saving && (!changed() || await handleSave())) onClose(); });

  // The same when the tab or the Windows app is closed (see useAutosave.js)
  useEffect(() => {
    const onUnload = e => { if (changed()) e.preventDefault(); };
    const saveNote = window.saveBeforeClose;
    window.saveBeforeClose = async () => {
      if (changed() && !await handleSave()) return false;
      await new Promise(r => setTimeout(r, 50)); // the note takes in the new preview first
      return saveNote ? saveNote() : true;
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      if (saveNote) window.saveBeforeClose = saveNote;
    };
  }, [changed, handleSave]);

  const runSolve = useCallback(async ({ auto = false } = {}) => {
    if (!excalidrawAPI || solvingRef.current) return;
    if (!navigator.onLine) {
      if (!auto) showToast('AI solve needs internet');
      return;
    }
    const elements = excalidrawAPI.getSceneElements();

    // Only send the user's strokes to the solver — previous AI answers would
    // confuse the model and skew the answer placement
    const userElements = (elements || []).filter(el => !el.isDeleted && !el.customData?.aiAnswer);
    if (userElements.length === 0) {
      if (!auto) alert('Draw or write a question first, then tap SOLVE.');
      return;
    }

    // In auto mode, never re-solve content that hasn't changed since the last
    // attempt (element versions bump on every edit)
    const sig = versionOf(userElements);
    if (auto && sig === lastAutoSigRef.current) return;
    lastAutoSigRef.current = sig;

    solvingRef.current = true;
    setSolving(true);
    try {
      const appState = excalidrawAPI.getAppState();
      const files = excalidrawAPI.getFiles();

      // Export the question strokes to a PNG (base64, no data: prefix)
      const { exportToBlob, convertToExcalidrawElements } = await import('@excalidraw/excalidraw');
      const blob = await exportToBlob({ elements: userElements, mimeType: 'image/png', appState, files });
      const pngBase64 = await blobToBase64(blob);

      const { answer, solution } = await solveDrawing({ pngBase64, auto });
      // In auto mode an empty answer means "still being written" — stay silent
      const text = (answer && answer.trim()) || (!auto && solution && solution.trim()) || '';
      if (!text) {
        if (!auto) alert('Could not read a question from the drawing. Try writing it more clearly.');
        return;
      }

      // Place the answer to the right of the WHOLE question, vertically
      // centered on its full height. Using the entire bounding box — not just
      // the last stroke's row — keeps the answer beside the "=" even for
      // stacked expressions like fractions, where the last stroke drawn (e.g.
      // the denominator) sits on a lower row than the "=".
      const boxLeft = Math.min(...userElements.map(el => el.x));
      const boxTop = Math.min(...userElements.map(el => el.y));
      const boxRight = Math.max(...userElements.map(el => el.x + el.width));
      const boxBottom = Math.max(...userElements.map(el => el.y + el.height));
      const boxHeight = boxBottom - boxTop;
      // Approximate handwriting size from the tallest single stroke so the
      // answer matches a character's height, not the taller stacked box.
      const charHeight = Math.max(...userElements.map(el => el.height));

      let x, y, fontSize, displayText;
      if (text.length <= INLINE_ANSWER_MAX_CHARS && !text.includes('\n')) {
        // Short answer: inline to the right of the expression (Excalidraw text
        // line height is ~1.25 × fontSize), vertically centered on the box
        fontSize = Math.min(Math.max(charHeight * 0.8, 16), 120);
        x = boxRight + fontSize * 0.4;
        y = boxTop + (boxHeight - fontSize * 1.25) / 2;
        displayText = text;
      } else {
        // Long answer: wrapped paragraph below the question, kept within the
        // visible viewport width so it never runs off the screen
        fontSize = Math.min(Math.max(charHeight * 0.35, 16), 28);
        const zoom = appState.zoom?.value || 1;
        const viewportRight = (appState.width || window.innerWidth) / zoom - appState.scrollX;
        const availableWidth = Math.max(260, viewportRight - boxLeft - 40);
        const maxChars = Math.max(24, Math.floor(availableWidth / (fontSize * 0.6)));
        displayText = wrapText(text, maxChars);
        x = boxLeft;
        y = boxBottom + fontSize;
      }

      const newElements = convertToExcalidrawElements([
        {
          type: 'text',
          x,
          y,
          text: displayText,
          fontSize,
          strokeColor: '#e8590c',
        },
      ]).map(el => ({ ...el, customData: { aiAnswer: true } }));

      // Re-fetch the scene so strokes drawn while the solver was running
      // are not dropped, and drop any previous AI answer(s) so editing a
      // question replaces its old answer instead of stacking a new one below
      const current = excalidrawAPI.getSceneElements();
      const cleaned = current.map(el =>
        el.customData?.aiAnswer && !el.isDeleted ? { ...el, isDeleted: true } : el
      );
      excalidrawAPI.updateScene({ elements: [...cleaned, ...newElements] });
    } catch (e) {
      console.error('Solve error:', e);
      if (!auto) alert(isOffline(e) ? 'AI solve needs internet.' : typeof e === 'string' ? e : 'Could not solve the drawing. Please try again.');
    } finally {
      solvingRef.current = false;
      setSolving(false);
    }
  }, [excalidrawAPI, showToast]);

  // Auto-solve: once the pen goes idle after a change, run a silent solve
  // (the backend only answers finished questions)
  const scheduleAutoSolve = useCallback((elements, appState) => {
    if (savedVersion.current === null && !appState.isLoading) savedVersion.current = versionOf(elements.filter(el => !el.isDeleted));
    if (!autoSolve) return;
    clearTimeout(autoTimerRef.current);
    autoTimerRef.current = setTimeout(() => runSolve({ auto: true }), AUTO_SOLVE_IDLE_MS);
  }, [autoSolve, runSolve]);

  useEffect(() => {
    if (!autoSolve) clearTimeout(autoTimerRef.current);
    return () => clearTimeout(autoTimerRef.current);
  }, [autoSolve]);

  // Clear the toast hide-timer only on unmount — clearing it whenever
  // autoSolve changes would cancel the timer right after each toggle,
  // leaving the toast stuck on screen
  useEffect(() => () => clearTimeout(toastTimerRef.current), []);

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 50, display: 'flex', flexDirection: 'column', background: 'var(--bg)' }}>
      {/* Toast */}
      {toast && (
        <div style={{
          position: 'absolute', top: 68, left: '50%', transform: 'translateX(-50%)', zIndex: 60,
          padding: '9px 18px', borderRadius: 8,
          background: 'var(--accent)', color: 'var(--accent-fg)',
          fontFamily: "'JetBrains Mono', monospace", fontSize: 12, fontWeight: 600, letterSpacing: '0.06em',
          boxShadow: '0 4px 16px rgba(0, 0, 0, 0.35)', pointerEvents: 'none', whiteSpace: 'nowrap',
        }}>
          {toast}
        </div>
      )}
      {/* Header */}
      <div
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          flexWrap: 'wrap', gap: 8,
          padding: '10px 14px', flexShrink: 0,
          borderBottom: '1px solid var(--border-faint)',
        }}
      >
        <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 16, fontWeight: 700, color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 9 }}>
          <span style={{ color: 'var(--accent)' }}><PencilIcon /></span>
          Drawing
        </span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: '0.06em', fontWeight: 600 }}>
          {solving && (
            <span style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--accent)', whiteSpace: 'nowrap' }}>
              SOLVING…
            </span>
          )}
          {!online && (
            <span role="status" style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>
              AI NEEDS INTERNET
            </span>
          )}
          <PowerButton
            on={autoSolve}
            onClick={() => handleAutoToggle(!autoSolve)}
            title="Auto solve: answers appear automatically when you stop writing"
            size={36}
          />
          <button
            onClick={() => runSolve()}
            disabled={solving || !online || failed}
            style={{ padding: '8px 12px', borderRadius: 7, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-mid)', cursor: solving || !online || failed ? 'not-allowed' : 'pointer', opacity: solving || !online || failed ? 0.5 : 1, whiteSpace: 'nowrap' }}
          >SOLVE</button>
          <button
            onClick={handleSave}
            disabled={saving || failed}
            style={{ padding: '8px 12px', borderRadius: 7, border: 'none', background: 'var(--accent)', color: 'var(--accent-fg)', cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.5 : 1, whiteSpace: 'nowrap' }}
          >{saving ? 'SAVING…' : 'SAVE'}</button>
          <button
            onClick={async () => { const ok = await handleSave(); if (ok) onClose(); }}
            disabled={saving || failed}
            style={{ padding: '8px 12px', borderRadius: 7, border: 'none', background: 'var(--accent)', color: 'var(--accent-fg)', cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.5 : 1, whiteSpace: 'nowrap' }}
          >SAVE &amp; CLOSE</button>
          <button
            onClick={() => (changed() ? setConfirmClose(true) : onClose())}
            style={{ padding: '8px 12px', borderRadius: 7, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-mid)', cursor: 'pointer', whiteSpace: 'nowrap' }}
          >CLOSE</button>
        </div>
      </div>

      {/* Canvas */}
      <div style={{ width: '100%', flex: 1, minHeight: 0, position: 'relative' }}>
        {failed ? (
          <div role="alert" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, height: '100%', padding: 20, textAlign: 'center', fontFamily: "'Space Grotesk', sans-serif", fontSize: 14, color: 'var(--text-muted)' }}>
            Could not open this drawing. It is still safe; check your internet connection.
            <button
              onClick={load}
              style={{ padding: '9px 16px', borderRadius: 7, border: 'none', background: 'var(--accent)', color: 'var(--accent-fg)', cursor: 'pointer', fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: '0.06em', fontWeight: 600 }}
            >TRY AGAIN</button>
          </div>
        ) : loading ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: 'var(--text-label)' }}>
            LOADING CANVAS…
          </div>
        ) : (
          <Suspense fallback={
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: 'var(--text-label)' }}>
              LOADING…
            </div>
          }>
            <ExcalidrawLazy
              excalidrawAPI={(api) => setExcalidrawAPI(api)}
              initialData={initialData}
              theme={theme}
              onChange={scheduleAutoSolve}
            />
          </Suspense>
        )}
      </div>

      {confirmClose && (
        <ConfirmDialog
          title="Close without saving?"
          message="Your last changes to this drawing will be lost."
          danger
          onConfirm={onClose}
          onCancel={() => setConfirmClose(false)}
        />
      )}
    </div>
  );
}
