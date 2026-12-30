/*
 * The search every foapps hub has, the same everywhere (copy this file and hub-search.css unchanged):
 * - phones (and the app): a magnifier at the right of the top bar <SearchButton />;
 * - computers: a search field at the top of the sidebar <SearchField />, and / or Ctrl+K (⌘K) from anywhere;
 * both open one panel <SearchPanel search=… go=… /> (mounted once), with the results as one types.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import './hub-search.css';

export interface SearchHit {
  key: string;
  title: string;
  /** A second line: where it is, a phone number… */
  sub?: string;
  /** A path in the hub (given to `go`). */
  to: string;
  icon?: ReactNode;
}
export interface SearchGroup { title: string; hits: SearchHit[] }

// ---- Open / closed, shared by the triggers and the panel ----
let open = false;
let startText = '';
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
// iOS shows the keyboard only for a field focused during the tap itself, and the panel's field comes a moment later:
// a hidden stand-in takes the focus at once and hands it on (Android and computers don't need it).
let standIn: HTMLInputElement | null = null;
const dropStandIn = () => { standIn?.remove(); standIn = null; };
const isIos = typeof navigator !== 'undefined'
  && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
export function openSearch(text = '') {
  startText = text;
  open = true;
  if (isIos && !standIn) {
    standIn = document.createElement('input');
    standIn.setAttribute('aria-hidden', 'true');
    standIn.tabIndex = -1;
    standIn.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;border:0;padding:0;font-size:16px;';
    document.body.appendChild(standIn);
    standIn.focus({ preventScroll: true });
  }
  emit();
}
export function closeSearch() { open = false; dropStandIn(); emit(); }
const useOpen = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => open);

const Glass = ({ size = 18 }: { size?: number }) => (
  <svg className="hs-glass" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
);
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** The sidebar's field (computers; hidden on phones, where the top bar has the magnifier). */
export function SearchField({ placeholder = 'Search' }: { placeholder?: string }) {
  return (
    <button type="button" className="hs-field" onClick={() => openSearch()}>
      <Glass size={15} /><span className="hs-field-text">{placeholder}</span><kbd className="hs-kbd">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
    </button>
  );
}

/** The magnifier at the right of the phone's top bar. */
export function SearchButton({ label = 'Search' }: { label?: string }) {
  return <button type="button" className="hs-button" aria-label={label} title={label} onClick={() => openSearch()}><Glass size={20} /></button>;
}

/**
 * The panel: a field and the results, grouped. ↑ ↓ to move, Enter to open, Esc to close.
 * `search` may be quick (local data) or ask the server; old answers are dropped. `footer` adds a last line,
 * e.g. "Search all mail for …".
 */
export function SearchPanel({ search, go, placeholder = 'Search', footer, hint }: {
  search: (q: string) => SearchGroup[] | Promise<SearchGroup[]>;
  go: (to: string) => void;
  placeholder?: string;
  footer?: (q: string) => { label: string; to: string } | null;
  /** Shown before anything is typed, e.g. "People, lists, sections…". */
  hint?: string;
}) {
  const isOpen = useOpen();
  const [q, setQ] = useState('');
  const [groups, setGroups] = useState<SearchGroup[]>([]);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const ask = useRef(0);

  // / or Ctrl+K (⌘K) opens it, unless one is typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Something on the page already used the key (e.g. Ctrl+K for a link in an editor).
      if (e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); openSearch(); }
      else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openSearch(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setQ(startText);
    setActive(0);
    const t = setTimeout(() => { input.current?.focus(); dropStandIn(); }, 30);
    // The page under it doesn't scroll while it is open.
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { clearTimeout(t); dropStandIn(); document.body.style.overflow = prev; };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const text = q.trim();
    const n = ++ask.current;
    if (!text) { setGroups([]); setBusy(false); return; }
    const run = () => {
      const r = search(text);
      if (Array.isArray(r)) { setGroups(r); setBusy(false); setActive(0); return; }
      setBusy(true);
      r.then((g) => { if (n === ask.current) { setGroups(g); setActive(0); } })
        .catch(() => { if (n === ask.current) setGroups([]); })
        .finally(() => { if (n === ask.current) setBusy(false); });
    };
    const t = setTimeout(run, 120);
    return () => clearTimeout(t);
  }, [q, isOpen, search]);

  const shown = useMemo(() => groups.filter((g) => g.hits.length), [groups]);
  const extra = q.trim() && footer ? footer(q.trim()) : null;
  const flat = useMemo(() => [...shown.flatMap((g) => g.hits), ...(extra ? [{ key: '__footer', title: extra.label, to: extra.to }] : [])], [shown, extra]);

  useEffect(() => { list.current?.querySelector('.hs-hit.on')?.scrollIntoView({ block: 'nearest' }); }, [active]);

  if (!isOpen) return null;
  const choose = (to: string) => { closeSearch(); go(to); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, flat.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter' && flat[active]) { e.preventDefault(); choose(flat[active]!.to); }
  };
  let i = -1;
  return (
    <div className="hs-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) closeSearch(); }}>
      <div className="hs-panel" role="dialog" aria-label={placeholder} onKeyDown={onKey}>
        <div className="hs-input-row">
          <button type="button" className="hs-back" aria-label="Close" onClick={closeSearch}>
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
          </button>
          <Glass />
          <input ref={input} className="hs-input" type="search" enterKeyHint="search" autoComplete="off" spellCheck={false}
            placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} aria-label={placeholder} />
          {q && <button type="button" className="hs-clear" aria-label="Clear" onClick={() => { setQ(''); input.current?.focus(); }}>×</button>}
        </div>
        <div className="hs-results" ref={list}>
          {!q.trim() && <p className="hs-note">{hint ?? 'Type to search.'}</p>}
          {q.trim() && !busy && !shown.length && <p className="hs-note">Nothing found for “{q.trim()}”.</p>}
          {shown.map((g) => (
            <section key={g.title} className="hs-group">
              <h3 className="hs-group-title">{g.title}</h3>
              {g.hits.map((h) => {
                const at = ++i;
                return (
                  <button key={h.key} type="button" className={`hs-hit${at === active ? ' on' : ''}`} onMouseMove={() => setActive(at)} onClick={() => choose(h.to)}>
                    {h.icon && <span className="hs-icon">{h.icon}</span>}
                    <span className="hs-text"><span className="hs-title">{h.title}</span>{h.sub && <span className="hs-sub">{h.sub}</span>}</span>
                  </button>
                );
              })}
            </section>
          ))}
          {extra && (() => { const at = ++i; return (
            <button type="button" className={`hs-hit hs-footer${at === active ? ' on' : ''}`} onMouseMove={() => setActive(at)} onClick={() => choose(extra.to)}>
              <span className="hs-icon"><Glass size={16} /></span><span className="hs-text"><span className="hs-title">{extra.label}</span></span>
            </button>
          ); })()}
          {busy && <p className="hs-note">Searching…</p>}
        </div>
      </div>
    </div>
  );
}

/** Folds case and accents, so "asa" finds "Åsa". For hubs that search their own data. */
export const foldText = (s: string) => s.toLocaleLowerCase('sv').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Every word of `q` in `text` (folded). */
export const matchesAll = (q: string, text: string) => { const t = foldText(text); return foldText(q).split(/\s+/).filter(Boolean).every((w) => t.includes(w)); };
