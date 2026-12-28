import { useRef, useState } from 'react';
import { uploadImage } from '../../api/upload.js';
import { createDrawing } from '../../api/drawings.js';
import { isOffline } from '../../api/client.js';
import { isAndroid } from '../../lib/platform.js';
import ActionMenu from '../common/ActionMenu.jsx';

const Divider = () => (
  <span style={{ width: 1, height: 18, background: 'var(--divider)', margin: '0 6px', display: 'inline-block' }} />
);

export default function EditorToolbar({ editor, pageId, onOpenDrawing, allowDrawings = true }) {
  const fileRef = useRef(null);
  const cameraRef = useRef(null);
  const imageButton = useRef(null);
  const [photoMenu, setPhotoMenu] = useState(false);
  const [uploading, setUploading] = useState(false);

  if (!editor) return null;

  const btn = (active, onClick, children) => (
    <button
      onClick={onClick}
      style={{
        padding: '6px 9px',
        borderRadius: 5,
        border: 'none',
        background: active ? 'rgba(124,108,255,.16)' : 'transparent',
        color: active ? 'var(--text-mid)' : 'var(--text-dim)',
        cursor: 'pointer',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 12,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        transition: 'color 0.1s, background 0.1s',
      }}
      onMouseEnter={e => { if (!active) e.currentTarget.style.color = 'var(--text-mid)'; }}
      onMouseLeave={e => { if (!active) e.currentTarget.style.color = 'var(--text-dim)'; }}
    >
      {children}
    </button>
  );

  // The cursor goes below the new block; staying on it, the next picture, drawing or letter would replace it
  const insertBlock = block => editor.chain().focus().insertContent(block).createParagraphNear().run();

  const handleImageUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadImage(file, { shared: !allowDrawings });
      insertBlock({ type: 'imageBlock', attrs: { src: url, alt: file.name } });
    } catch (err) {
      alert(isOffline(err) ? 'No internet connection. The image was not added.' : `Image upload failed: ${err}`);
    } finally { setUploading(false); }
    e.target.value = '';
  };

  const handleInsertDrawing = async () => {
    try {
      const drawing = await createDrawing({ pageId: pageId || null, sceneData: {} });
      insertBlock({ type: 'drawingBlock', attrs: { drawingId: drawing._id, exportUrl: null } });
      if (onOpenDrawing) onOpenDrawing(drawing._id);
    } catch (err) { alert(isOffline(err) ? 'No internet connection. The drawing was not created.' : 'Could not create drawing'); }
  };

  return (
    <div className="editor-toolbar" style={{
      display: 'flex',
      alignItems: 'center',
      gap: 2,
      background: 'var(--surface)',
      border: '1px solid var(--border)',
      borderRadius: 9,
      padding: '7px 10px',
      margin: '14px 16px',
    }}>
      {btn(editor.isActive('heading', { level: 1 }), () => editor.chain().focus().toggleHeading({ level: 1 }).run(), 'H1')}
      {btn(editor.isActive('heading', { level: 2 }), () => editor.chain().focus().toggleHeading({ level: 2 }).run(), 'H2')}
      {btn(editor.isActive('heading', { level: 3 }), () => editor.chain().focus().toggleHeading({ level: 3 }).run(), 'H3')}
      <Divider />
      {btn(editor.isActive('bold'), () => editor.chain().focus().toggleBold().run(), <strong style={{ fontSize: 13 }}>B</strong>)}
      {btn(editor.isActive('italic'), () => editor.chain().focus().toggleItalic().run(), <em style={{ fontSize: 13 }}>I</em>)}
      {btn(editor.isActive('underline'), () => editor.chain().focus().toggleUnderline().run(), <u style={{ fontSize: 13 }}>U</u>)}
      <Divider />
      {btn(editor.isActive('bulletList'), () => editor.chain().focus().toggleBulletList().run(), (
        <>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>
          </svg>
          List
        </>
      ))}
      {btn(editor.isActive('orderedList'), () => editor.chain().focus().toggleOrderedList().run(), (
        <>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4l2-2.5V14"/>
          </svg>
          1. List
        </>
      ))}
      <Divider />
      <button
        ref={imageButton}
        disabled={uploading}
        onClick={() => (isAndroid ? setPhotoMenu(o => !o) : fileRef.current?.click())}
        style={{ padding: '6px 9px', borderRadius: 5, border: 'none', background: 'transparent', color: 'var(--text-dim)', cursor: 'pointer', fontFamily: "'JetBrains Mono', monospace", fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}
        onMouseEnter={e => e.currentTarget.style.color = 'var(--text-mid)'}
        onMouseLeave={e => e.currentTarget.style.color = 'var(--text-dim)'}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="2"/>
          <circle cx="9" cy="9" r="2"/>
          <path d="m21 15-5-5L5 21"/>
        </svg>
        {uploading ? 'Uploading…' : 'Image'}
      </button>
      <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleImageUpload} />
      {/* The app's file picker has no camera of its own; a phone browser's does */}
      {isAndroid && <input ref={cameraRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={handleImageUpload} />}
      {photoMenu && (
        <ActionMenu
          anchor={imageButton.current}
          onClose={() => setPhotoMenu(false)}
          items={[
            { label: 'Choose a photo', onSelect: () => fileRef.current.click() },
            { label: 'Take a photo', onSelect: () => cameraRef.current.click() },
          ]}
        />
      )}
      {allowDrawings && <button
        onClick={handleInsertDrawing}
        style={{ padding: '6px 9px', borderRadius: 5, border: 'none', background: 'transparent', color: 'var(--accent)', cursor: 'pointer', fontFamily: "'JetBrains Mono', monospace", fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 20h9"/>
          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>
        </svg>
        Draw
      </button>}
    </div>
  );
}
