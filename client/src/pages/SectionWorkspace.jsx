import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Outlet } from 'react-router-dom';
import { useSynced } from '../offline/sync.js';
import { getSectionPages, getSections, reorderSectionPages } from '../api/sections.js';
import PageTreeSidebar from '../components/tree/PageTreeSidebar.jsx';
import SearchBar, { SEARCH_KEY } from '../components/common/SearchBar.jsx';
import { useBackClose } from '../lib/platform.js';
import Loader from '../components/common/Loader.jsx';
import ShareModal from '../components/share/ShareModal.jsx';
import { createPage } from '../api/pages.js';
import { getShareSettings } from '../api/share.js';

const GRID_BG = {
  backgroundColor: 'var(--bg)',
  backgroundImage: 'linear-gradient(var(--grid-line) 1px,transparent 1px),linear-gradient(90deg,var(--grid-line) 1px,transparent 1px)',
  backgroundSize: '32px 32px',
};

const MenuIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 6h18M3 12h18M3 18h18"/>
  </svg>
);

const DocIcon = () => (
  <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/>
    <path d="M14 3v5h5"/>
  </svg>
);

const ShareIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
    <path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>
  </svg>
);

const COLLAPSED_KEY = 'ns_sidebar_collapsed';
const readCollapsed = () => {
  try { return localStorage.getItem(COLLAPSED_KEY) === '1'; } catch { return false; }
};

export default function SectionWorkspace() {
  const { sectionId, pageId } = useParams();
  const [pages, setPages] = useState([]);
  const [section, setSection] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768);
  // On desktop the sidebar remembers whether it was minimized; on mobile it is a drawer that starts closed.
  const [sidebarOpen, setSidebarOpenState] = useState(() => window.innerWidth >= 768 && !readCollapsed());
  const setSidebarOpen = next => {
    setSidebarOpenState(prev => {
      const open = typeof next === 'function' ? next(prev) : next;
      if (window.innerWidth >= 768) {
        try { localStorage.setItem(COLLAPSED_KEY, open ? '0' : '1'); } catch { /* storage unavailable */ }
      }
      return open;
    });
  };
  const [sharing, setSharing] = useState(false);
  const [pendingRequests, setPendingRequests] = useState(0);
  const navigate = useNavigate();
  useBackClose(() => setSidebarOpen(false), isMobile && sidebarOpen);

  const refreshPending = () => {
    getShareSettings('section', sectionId)
      .then(s => setPendingRequests(s.requests.length))
      .catch(() => {});
  };
  useEffect(() => { refreshPending(); }, [sectionId]);

  useEffect(() => {
    const onResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(wasMobile => {
        if (wasMobile !== mobile) setSidebarOpenState(!mobile && !readCollapsed());
        return mobile;
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (isMobile && pageId) setSidebarOpen(false);
  }, [pageId, isMobile]);

  const openSection = useRef(sectionId);
  openSection.current = sectionId;
  const load = async () => {
    try {
      const [pagesData, sectionsData] = await Promise.all([
        getSectionPages(sectionId),
        getSections(),
      ]);
      if (openSection.current !== sectionId) return; // another section was opened meanwhile
      setPages(pagesData);
      setSection(sectionsData.find(s => String(s._id) === sectionId) || null);
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, [sectionId]);
  useSynced(load);

  // Apply the new sibling order straight away, then persist; reload if the save fails.
  const handleReorder = async (parentId, orderedIds) => {
    const position = new Map(orderedIds.map((id, i) => [String(id), i]));
    setPages(prev => prev.map(p => (
      position.has(String(p._id)) ? { ...p, order: position.get(String(p._id)) } : p
    )));
    try {
      await reorderSectionPages(sectionId, { parentId: parentId || null, orderedIds });
    } catch {
      load();
    }
  };

  // A rename from the sidebar: update the tree now and tell the open editor, which keeps its own title.
  const [renamed, setRenamed] = useState(null);
  const handleRenamed = (id, title) => {
    setPages(prev => prev.map(p => (String(p._id) === String(id) ? { ...p, title } : p)));
    setRenamed({ id: String(id), title });
  };

  const handleAddFirstPage = async () => {
    const page = await createPage({ sectionId, parentId: null, title: 'Untitled Page' });
    load();
    navigate(`/sections/${sectionId}/pages/${page._id}`);
  };

  if (loading) return <Loader fullScreen />;

  const sidebarWidth = pageId ? 230 : 280;

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--bg)' }}>
      <div style={{ height: 3, background: 'linear-gradient(90deg,var(--accent),var(--accent-2) 55%,transparent)', flexShrink: 0 }} />

      <div style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden', position: 'relative' }}>

        {/* Mobile backdrop */}
        {isMobile && sidebarOpen && (
          <div
            onClick={() => setSidebarOpen(false)}
            style={{
              position: 'fixed', inset: 0, zIndex: 40,
              background: 'rgba(0,0,0,.55)', backdropFilter: 'blur(2px)',
            }}
          />
        )}

        {/* Sidebar */}
        {(sidebarOpen || !isMobile) && (
          <div
            inert={!sidebarOpen}
            style={isMobile ? {
              position: 'fixed',
              top: 0, left: 0, bottom: 0,
              width: 280, zIndex: 50,
              background: 'var(--bg-sidebar)',
              borderRight: '1px solid var(--border-faint)',
              display: 'flex', flexDirection: 'column', overflow: 'hidden',
              boxShadow: '8px 0 32px rgba(0,0,0,.3)',
            } : {
              width: sidebarOpen ? sidebarWidth : 0,
              flexShrink: 0,
              borderRight: sidebarOpen ? '1px solid var(--border-faint)' : 'none',
              overflow: 'hidden',
              transition: 'width 0.2s cubic-bezier(.22,1,.36,1)',
            }}
          >
            {/* Fixed-width inner so the tree slides out instead of squashing while the width animates */}
            <div style={{ width: isMobile ? '100%' : sidebarWidth, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            {isMobile && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 14px 4px' }}>
                <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, letterSpacing: '0.14em', color: 'var(--text-label)' }}>PAGES</span>
                <button
                  onClick={() => setSidebarOpen(false)}
                  style={{ background: 'none', border: 'none', color: 'var(--text-label)', cursor: 'pointer', fontSize: 20, lineHeight: 1, padding: '2px 4px' }}
                >×</button>
              </div>
            )}
            <PageTreeSidebar
              pages={pages}
              sectionId={sectionId}
              currentPageId={pageId}
              onRefresh={load}
              onReorder={handleReorder}
              onRenamed={handleRenamed}
              onShareSection={() => setSharing(true)}
              sectionPending={pendingRequests}
              onCollapse={isMobile ? undefined : () => setSidebarOpen(false)}
            />
            </div>
          </div>
        )}

        {/* Main content */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, overflow: 'hidden' }}>
          {pageId ? (
            <Outlet context={{ pages, section, renamed, onRefresh: load, sidebarOpen, setSidebarOpen, isMobile }} />
          ) : (
            <>
              {/* Workspace header (no page selected) */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '13px 16px', borderBottom: '1px solid var(--border-faint)', flexShrink: 0, gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1, overflow: 'hidden' }}>
                  <button
                    onClick={() => setSidebarOpen(o => !o)}
                    title={sidebarOpen ? 'Minimize sidebar' : 'Show sidebar'}
                    aria-label={sidebarOpen ? 'Minimize sidebar' : 'Show sidebar'}
                    style={{ color: 'var(--text-dim)', background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', flexShrink: 0 }}
                  ><MenuIcon /></button>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: '0.06em', color: 'var(--text-dim)', minWidth: 0, overflow: 'hidden' }}>
                    <button
                      onClick={() => navigate('/sections')}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-dim)', fontFamily: 'inherit', fontSize: 'inherit', letterSpacing: 'inherit', flexShrink: 0 }}
                    >SECTIONS</button>
                    <span style={{ color: 'var(--separator)', flexShrink: 0 }}>/</span>
                    <span style={{ color: 'var(--text)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {section?.title}
                    </span>
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                  <button
                    onClick={() => setSharing(true)}
                    title="Share this whole section"
                    style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 6, fontFamily: "'JetBrains Mono', monospace", fontSize: 10.5, letterSpacing: '0.07em', color: 'var(--text-mid)', background: 'var(--card-subtle)', border: '1px solid var(--border)', borderRadius: 7, padding: '6px 10px', cursor: 'pointer' }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = 'rgba(124,108,255,.5)'; e.currentTarget.style.color = 'var(--accent)'; }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.color = 'var(--text-mid)'; }}
                  >
                    <ShareIcon /> SHARE SECTION
                    {pendingRequests > 0 && (
                      <span style={{ position: 'absolute', top: -7, right: -7, minWidth: 16, height: 16, borderRadius: 9, background: 'var(--accent)', color: 'var(--accent-fg)', fontSize: 9, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px' }}>
                        {pendingRequests}
                      </span>
                    )}
                  </button>
                  {!isMobile && <SearchBar />}
                </div>
              </div>

              {isMobile && (
                <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--border-faint)', flexShrink: 0 }}><SearchBar /></div>
              )}

              {/* Empty / select-page state */}
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', ...GRID_BG, gap: 14, padding: 20 }}>
                {pages.length === 0 ? (
                  <>
                    <div style={{
                      position: 'relative', width: 70, height: 70,
                      border: '1px solid var(--border)', borderRadius: 14,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      background: 'rgba(124,108,255,.06)',
                    }}>
                      <span style={{ color: 'var(--accent)' }}>
                        <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/>
                          <path d="M14 3v5h5"/>
                        </svg>
                      </span>
                      <button
                        onClick={handleAddFirstPage}
                        style={{
                          position: 'absolute', bottom: -6, right: -6,
                          width: 24, height: 24, borderRadius: '50%',
                          background: 'var(--accent)', color: 'var(--accent-fg)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          border: 'none', cursor: 'pointer', fontSize: 16, lineHeight: 1,
                        }}
                      >+</button>
                    </div>
                    <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 18, fontWeight: 600, color: 'var(--text-2)' }}>No pages yet</div>
                    <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: '0.04em', color: 'var(--text-dim)', textAlign: 'center' }}>PRESS + TO CREATE YOUR FIRST PAGE</div>
                    <button
                      onClick={handleAddFirstPage}
                      style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 7, fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: '0.06em', color: 'var(--accent-fg)', background: 'var(--accent)', border: 'none', borderRadius: 7, padding: '9px 16px', fontWeight: 600, cursor: 'pointer' }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14"/></svg>
                      NEW PAGE
                    </button>
                  </>
                ) : (
                  <>
                    <span style={{ color: 'var(--border-dashed)' }}><DocIcon /></span>
                    <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 17, fontWeight: 600, color: 'var(--text-muted)' }}>Select a page</div>
                    {isMobile ? (
                      <button
                        onClick={() => setSidebarOpen(true)}
                        style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 7, fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: '0.06em', color: 'var(--accent)', background: 'rgba(124,108,255,.1)', border: '1px solid rgba(124,108,255,.3)', borderRadius: 7, padding: '9px 16px', fontWeight: 600, cursor: 'pointer' }}
                      >
                        <MenuIcon /> OPEN PAGES
                      </button>
                    ) : (
                      <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: 'var(--text-label)', letterSpacing: '0.06em' }}>OR PRESS {SEARCH_KEY} TO SEARCH</div>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {sharing && (
        <ShareModal
          type="section"
          id={sectionId}
          noun="section"
          onClose={() => { setSharing(false); refreshPending(); }}
        />
      )}
    </div>
  );
}
