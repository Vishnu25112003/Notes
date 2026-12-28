import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { search as searchApi } from '../../api/search.js';
import { isOffline } from '../../api/client.js';

const SearchIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--text-dim)' }}>
    <circle cx="11" cy="11" r="7"/>
    <path d="m21 21-4.3-4.3"/>
  </svg>
);

export const SEARCH_KEY = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'CTRL K';

export default function SearchBar() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState('');
  const latest = useRef('');
  const timer = useRef(null);
  const navigate = useNavigate();
  const ref = useRef(null);

  useEffect(() => {
    const handler = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ref.current?.querySelector('input').focus(); }
    };
    document.addEventListener('mousedown', handler);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', handler); document.removeEventListener('keydown', onKey); };
  }, []);

  const handleChange = (e) => {
    const q = e.target.value;
    setQuery(q);
    latest.current = q;
    clearTimeout(timer.current);
    if (!q.trim()) { setResults([]); setOpen(false); return; }
    timer.current = setTimeout(async () => {
      try {
        const res = await searchApi(q);
        if (latest.current !== q) return; // a slow answer to an older search
        setProblem('');
        setResults(res);
      } catch (e) {
        if (latest.current !== q) return;
        setProblem(isOffline(e) ? 'Search needs internet' : 'Search failed');
        setResults([]);
      }
      setOpen(true);
    }, 350);
  };

  const handleSelect = (item) => {
    setOpen(false);
    setQuery('');
    if (item.type === 'note') navigate(`/simple/${item.id}`);
    else navigate(`/sections/${item.sectionId}/pages/${item.id}`);
  };

  return (
    <div ref={ref} style={{ position: 'relative', width: '100%', maxWidth: 280 }}>
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 9,
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 7,
        padding: '7px 12px',
      }}>
        <SearchIcon />
        <input
          value={query}
          onChange={handleChange}
          placeholder="Search all notes & pages…"
          style={{
            flex: 1,
            minWidth: 0,
            background: 'transparent',
            border: 'none',
            outline: 'none',
            fontFamily: "'JetBrains Mono', monospace",
            fontSize: 11,
            color: 'var(--text-mid)',
          }}
        />
        <span className="hidden md:inline" style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, color: 'var(--text-label)', border: '1px solid var(--border)', borderRadius: 4, padding: '1px 5px', whiteSpace: 'nowrap' }}>{SEARCH_KEY}</span>
      </div>

      {open && results.length > 0 && (
        <div style={{
          position: 'absolute', top: '100%', marginTop: 4, left: 0, right: 0,
          background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10,
          boxShadow: '0 8px 24px -8px rgba(0,0,0,.3)',
          zIndex: 50, maxHeight: 280, overflowY: 'auto',
        }}>
          {results.map(item => (
            <button
              key={`${item.type}-${item.id}`}
              onClick={() => handleSelect(item)}
              style={{
                width: '100%', textAlign: 'left', padding: '10px 14px',
                background: 'transparent', border: 'none', borderBottom: '1px solid var(--border-faint)',
                cursor: 'pointer', display: 'block',
              }}
              onMouseEnter={e => e.currentTarget.style.background = 'var(--border-faint)'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, color: 'var(--accent)', letterSpacing: '0.1em' }}>{item.type.toUpperCase()}</span>
                <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 13, color: 'var(--text-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</span>
              </div>
              {item.snippet && (
                <p style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 11, color: 'var(--text-dim)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.snippet}</p>
              )}
            </button>
          ))}
        </div>
      )}

      {open && results.length === 0 && query && (
        <div style={{
          position: 'absolute', top: '100%', marginTop: 4, left: 0, right: 0,
          background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10,
          boxShadow: '0 8px 24px -8px rgba(0,0,0,.3)',
          zIndex: 50, padding: '12px 14px',
        }}>
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: 'var(--text-label)' }}>{problem || 'No results'}</span>
        </div>
      )}
    </div>
  );
}
