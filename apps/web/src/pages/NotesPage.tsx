import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { NOTE_MARKS, type Category, type NoteDetail, type NoteMark, type NoteRow } from '@dohub/shared';
import { api, ApiError } from '../lib/api';
import { changed, run, toast, useLoad } from '../lib/data';
import { FileGrid, uploadAll } from '../components/Files';
import { TagChips, pickTags, useTags } from '../components/Tags';
import { confirmDialog, Modal, openDialog } from '../components/Dialogs';
import { Icon } from '../components/Icon';
import { menuHandlers, type MenuItem } from '../components/ContextMenu';

type SaveState = 'saved' | 'saving' | 'retry';

/**
 * Saves one note in the background: a short pause after typing, one request at a time, and again (later and later)
 * when it fails. The text box never waits for it. A note that does not exist yet is made on the first save.
 */
class NoteSaver {
  saved: string;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inflight: Promise<unknown> | null = null;
  private failures = 0;
  private gone = false;
  constructor(
    public id: number | null, public text: string,
    private on: { state: (s: SaveState) => void; created: (n: NoteDetail) => void; row: (n: NoteRow) => void },
  ) { this.saved = text; }

  set(text: string) { this.text = text; this.schedule(700); }
  dirty() { return !this.gone && this.text !== this.saved && !(this.id === null && !this.text.trim()); }
  private schedule(ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => void this.flush(), ms); }

  /** Saves now if needed; true when nothing is left to save. */
  async flush(force = false): Promise<boolean> {
    clearTimeout(this.timer);
    while (this.inflight) await this.inflight;
    if (!this.dirty() && !(force && this.id === null)) return true;
    const body = this.text;
    this.on.state('saving');
    const p = this.id
      ? api.patch<{ note: NoteRow }>(`/notes/${this.id}`, { body }).then((r) => this.on.row(r.note))
      : api.post<{ note: NoteDetail }>('/notes', { body }).then((r) => { this.id = r.note.id; this.on.created(r.note); });
    this.inflight = p.catch(() => undefined);
    try {
      await p;
      this.saved = body;
      this.failures = 0;
    } catch (e) {
      // Deleted (here or elsewhere): nothing to save it to.
      if (e instanceof ApiError && e.status === 404) { this.gone = true; this.on.state('saved'); return true; }
      this.failures++;
      this.on.state('retry');
      this.schedule(Math.min(30_000, 2000 * 2 ** (this.failures - 1)));
      return false;
    } finally {
      this.inflight = null;
    }
    if (this.dirty()) this.schedule(250);
    else this.on.state('saved');
    return true;
  }

  /** The note's id, making it first if it is still new (files need it). */
  async ensureId() { if (this.id === null) await this.flush(true); return this.id; }

  /** The page is closing: a last save that outlives it. */
  beacon() {
    if (!this.dirty()) return;
    const init = { method: this.id ? 'PATCH' : 'POST', keepalive: true, credentials: 'same-origin' as const, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body: this.text }) };
    void fetch(this.id ? `/api/notes/${this.id}` : '/api/notes', init).catch(() => undefined);
  }

  stop() { this.gone = true; clearTimeout(this.timer); }
}

const isWide = () => window.matchMedia('(min-width: 761px)').matches;

/** "14:32" today, "12 Dec 14:32" this year, "12 Dec 2025" before. */
function when(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  const sameYear = d.getFullYear() === now.getFullYear();
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
  return sameYear ? `${day} ${time}` : day;
}

/** Left in the row, over both lines: its mark, or a quiet grey note. */
function MarkIcon({ mark }: { mark: NoteMark | null }) {
  const m = mark ? NOTE_MARKS.find((x) => x.key === mark) : undefined;
  return m
    ? <span className="note-mark" title={m.label} aria-label={m.label}>{m.emoji}</span>
    : <span className="note-mark none" aria-hidden="true"><Icon name="note" size={17} /></span>;
}

const firstLine = (text: string) => text.trim().split('\n')[0]!.trim();

/** Quick notes: a list on the left, the text on the right, always saving. */
export default function NotesPage() {
  const param = useParams().id;
  const nav = useNavigate();
  const [session, setSession] = useState<{ key: number; id: number | null; body: string } | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const keyRef = useRef(0);
  const [live, setLive] = useState<{ id: number | null; preview: string } | null>(null);
  const list = useLoad(() => api.get<{ notes: NoteRow[] }>('/notes'), []);
  const tags = useTags().data?.tags;
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const anchor = useRef<number | null>(null);

  useEffect(() => { document.title = 'Notes · doHub'; }, []);

  // The address says which note: a number, "new", or nothing (on a wide screen: a new one, ready to type in).
  useEffect(() => {
    const cur = sessionRef.current;
    const id = param && param !== 'new' ? Number(param) : null;
    if (id) {
      if (cur?.id === id) return;
      let alive = true;
      api.get<{ note: NoteDetail }>(`/notes/${id}`).then(
        (r) => { if (alive) { setSession({ key: ++keyRef.current, id, body: r.note.body }); setLive(null); } },
        () => { if (alive) { toast('This note is gone.', true); nav('/notes', { replace: true }); } },
      );
      setSelected(new Set([id]));
      anchor.current = id;
      return () => { alive = false; };
    }
    if (param === 'new' || isWide()) {
      if (cur && cur.id === null) return;
      setSession({ key: ++keyRef.current, id: null, body: '' });
      setLive(null);
      setSelected(new Set());
    } else {
      setSession(null);
    }
  }, [param, nav]);

  const rows = list.data?.notes ?? [];
  const shown = useMemo(() => rows.map((r) => (live && live.id === r.id ? { ...r, preview: live.preview } : r)), [rows, live]);

  const onCreated = (n: NoteDetail) => {
    const s = sessionRef.current;
    if (s && s.id === null) {
      const next = { ...s, id: n.id };
      sessionRef.current = next;
      setSession(next);
      setLive(null);
      setSelected(new Set([n.id]));
      anchor.current = n.id;
      nav(`/notes/${n.id}`, { replace: true });
    }
    changed();
  };

  const remove = async (ids: number[]) => {
    if (!ids.length) return;
    if (!(await confirmDialog(ids.length === 1 ? 'Delete this note?' : `Delete ${ids.length} notes?`))) return;
    const r = await run(() => api.post<{ deleted: number }>('/notes/delete', { ids }));
    if (!r) return;
    setSelected(new Set());
    if (session?.id && ids.includes(session.id)) nav('/notes');
  };

  const setMark = async (ids: number[], mark: NoteMark | null) => {
    if (await run(() => api.post('/notes/mark', { ids, mark }))) changed();
  };

  /** Right-click (long press on a phone): the marks, for this note or for all picked when it is one of them. */
  const rowMenu = (id: number): MenuItem[] => {
    const ids = selected.has(id) && selected.size > 1 ? [...selected] : [id];
    const marks = new Set(rows.filter((r) => ids.includes(r.id)).map((r) => r.mark));
    const only = marks.size === 1 ? [...marks][0] : undefined;
    return [
      ...NOTE_MARKS.map((m) => ({ label: `${m.emoji}  ${m.label}${only === m.key ? '  ✓' : ''}`, onClick: () => void setMark(ids, m.key) })),
      { label: '', separator: true },
      { label: 'No mark', disabled: only === null, onClick: () => void setMark(ids, null) },
      { label: '', separator: true },
      { label: ids.length > 1 ? `Delete ${ids.length} notes` : 'Delete', danger: true, onClick: () => void remove(ids) },
    ];
  };

  const click = (e: React.MouseEvent, id: number) => {
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
      anchor.current = id;
      return;
    }
    if (e.shiftKey && anchor.current !== null) {
      e.preventDefault();
      const ids = shown.map((r) => r.id);
      const [a, b] = [ids.indexOf(anchor.current), ids.indexOf(id)].sort((x, y) => x - y);
      if (a! >= 0) setSelected(new Set(ids.slice(a, b! + 1)));
      return;
    }
    setSelected(new Set([id]));
    anchor.current = id;
  };

  const draftRow = session && session.id === null && live?.id === null && live.preview;
  return (
    <div className={`notes${session ? ' has-note' : ''}`}>
      <aside className="notes-list">
        <header className="notes-head">
          <h1>Notes</h1>
          <button className="btn small" onClick={() => nav('/notes/new')} title="New note (n)"><Icon name="plus" size={15} />New</button>
        </header>
        {selected.size > 1 && (
          <div className="notes-picked">
            <span className="grow">{selected.size} selected</span>
            <button className="btn danger small" onClick={() => void remove([...selected])}><Icon name="trash" size={14} />Delete</button>
            <button className="icon-btn small" title="Clear" onClick={() => setSelected(new Set(session?.id ? [session.id] : []))}><Icon name="x" size={14} /></button>
          </div>
        )}
        <ul className="note-rows" tabIndex={0} onKeyDown={(e) => {
          if ((e.key === 'Delete' || e.key === 'Backspace') && selected.size) { e.preventDefault(); void remove([...selected]); }
        }}>
          {draftRow && <li><span className="note-row on"><MarkIcon mark={null} /><span className="note-preview">{live!.preview}</span><span className="note-when muted">Now</span></span></li>}
          {shown.map((r) => (
            <li key={r.id}>
              <Link to={`/notes/${r.id}`} onClick={(e) => click(e, r.id)} {...menuHandlers(() => rowMenu(r.id))}
                className={`note-row${selected.has(r.id) ? ' picked' : ''}${session?.id === r.id ? ' on' : ''}`}>
                <MarkIcon mark={r.mark} />
                <span className={`note-preview${r.preview ? '' : ' muted'}`}>{r.preview || 'Empty note'}</span>
                <span className="note-meta">
                  <span className="note-when muted">{when(r.createdAt)}</span>
                  {r.task && <span className={`note-task${r.task.done ? ' done' : ''}`} title={`Task: ${r.task.title}`}><Icon name="check-circle" size={14} /></span>}
                  {r.files > 0 && <span className="muted" title={`${r.files} file${r.files > 1 ? 's' : ''}`}><Icon name="paperclip" size={13} /></span>}
                  <TagChips ids={r.tags} tags={tags} />
                </span>
              </Link>
            </li>
          ))}
          {list.data && !rows.length && !draftRow && <li className="muted small pad-x empty-note">No notes yet. Just start typing.</li>}
        </ul>
      </aside>
      {session && (
        <NoteEditor key={session.key} id={session.id} body={session.body} onCreated={onCreated}
          onPreview={(preview) => setLive({ id: sessionRef.current?.id ?? null, preview })}
          onDelete={() => session.id && void remove([session.id])} />
      )}
      {!session && <div className="note-pane note-none muted">Pick a note, or make a new one.</div>}
    </div>
  );
}

function NoteEditor({ id, body, onCreated, onPreview, onDelete }: {
  id: number | null; body: string; onCreated: (n: NoteDetail) => void; onPreview: (p: string) => void; onDelete: () => void;
}) {
  const nav = useNavigate();
  const [state, setState] = useState<SaveState>('saved');
  const [noteId, setNoteId] = useState(id);
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const tags = useTags().data?.tags;
  const saver = useRef<NoteSaver | null>(null);
  saver.current ??= new NoteSaver(id, body, {
    state: setState,
    created: (n) => { setNoteId(n.id); onCreated(n); },
    row: () => undefined,
  });
  const meta = useLoad(() => (noteId ? api.get<{ note: NoteDetail }>(`/notes/${noteId}`) : Promise.resolve(null)), [noteId]);
  const note = meta.data?.note;
  const lastPreview = useRef('');
  const metaRef = useRef(note);
  metaRef.current = note;

  useEffect(() => {
    const s = saver.current!;
    area.current?.focus();
    const bye = () => s.beacon();
    const hidden = () => { if (document.visibilityState === 'hidden') void s.flush(); };
    window.addEventListener('pagehide', bye);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', bye);
      document.removeEventListener('visibilitychange', hidden);
      // Leaving the note: save what is left; an emptied note with nothing on it goes away.
      void s.flush().then(() => {
        if (s.id && !s.text.trim() && !metaRef.current?.files && !metaRef.current?.tags.length && !metaRef.current?.task) {
          s.stop();
          void api.del(`/notes/${s.id}`).then(changed, () => undefined);
        } else if (s.id) changed();
      });
    };
  }, []);

  const input = (text: string) => {
    saver.current!.set(text);
    const p = text.replace(/\s+/g, ' ').trim().slice(0, 120);
    if (p !== lastPreview.current) { lastPreview.current = p; onPreview(p); }
  };

  const attach = async (files: File[]) => {
    if (!files.length) return;
    const nid = await saver.current!.ensureId();
    if (!nid) { toast('The note could not be saved, so the files were not added.', true); return; }
    await uploadAll({ noteId: nid }, files, setProgress);
  };

  const editTags = async () => {
    const nid = await saver.current!.ensureId();
    if (!nid) return;
    const picked = await pickTags(note?.tags ?? []);
    if (picked) await run(() => api.patch(`/notes/${nid}`, { tags: picked }));
  };

  const makeTask = async () => {
    const s = saver.current!;
    if (!s.text.trim()) { toast('Write something first.', true); return; }
    await s.flush();
    const nid = await s.ensureId();
    if (!nid) return;
    const made = await openTaskDialog(s.text);
    if (!made) return;
    const r = await run(() => api.post<{ item: { id: number } }>(`/notes/${nid}/task`, made));
    if (r) toast(`Task made: ${made.title}`);
  };

  const status = state === 'saving' ? 'Saving…' : state === 'retry' ? 'Not saved yet – trying again' : noteId ? 'Saved' : '';
  return (
    <section className={`note-pane${over ? ' over' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setOver(false); void attach([...e.dataTransfer.files]); } }}>
      <div className="note-bar">
        <button className="icon-btn note-back" data-swipe-back="" aria-label="All notes" onClick={() => nav('/notes')}><Icon name="arrow-left" size={18} /></button>
        <span className={`note-status small${state === 'retry' ? ' bad' : ' muted'}`}>{status}</span>
        {note?.task && (
          <Link to={`/i/${note.task.id}`} className={`note-task-link small${note.task.done ? ' done' : ''}`} title="Open the task">
            <Icon name="check-circle" size={15} /><span>{note.task.title}</span>
          </Link>
        )}
        <span className="grow" />
        {note && <TagChips ids={note.tags} tags={tags} />}
        <button className="icon-btn small" title="Tags" onClick={() => void editTags()}><Icon name="hash" size={16} /></button>
        <button className="icon-btn small" title="Attach files" onClick={() => fileInput.current?.click()}><Icon name="paperclip" size={16} /></button>
        <button className="btn secondary small" onClick={() => void makeTask()} title="Make a task of this note"><Icon name="check" size={14} />Make task</button>
        {noteId && <button className="icon-btn small" title="Delete note" onClick={onDelete}><Icon name="trash" size={16} /></button>}
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => { void attach([...(e.target.files ?? [])]); e.target.value = ''; }} />
      </div>
      <textarea ref={area} className="note-text" defaultValue={body} spellCheck={false} placeholder="Type…"
        aria-label="Note" onInput={(e) => input(e.currentTarget.value)}
        onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); void attach(f); } }} />
      {(progress || !!note?.fileList.length) && (
        <div className="note-files">
          {progress && <span className="muted small">Uploading {progress}</span>}
          {note && <FileGrid files={note.fileList} />}
        </div>
      )}
    </section>
  );
}

interface TaskInput { title: string; description: string | null; categoryId: number | null }

function indentList(cats: Category[], parentId: number | null = null, depth = 0): { c: Category; depth: number }[] {
  return cats.filter((c) => c.parentId === parentId).sort((a, b) => a.position - b.position)
    .flatMap((c) => [{ c, depth }, ...indentList(cats, c.id, depth + 1)]);
}

/** Title = the first line (cut at a word if long), the rest = the description; and a category, the Inbox at first. */
function TaskBody({ text, done }: { text: string; done: (v: TaskInput | null) => void }) {
  const line = firstLine(text);
  const cut = line.length > 120 ? line.slice(0, 120).replace(/\s+\S*$/, '') : line;
  const rest = cut === line ? text.trim().split('\n').slice(1).join('\n').trim() : text.trim();
  const [title, setTitle] = useState(cut);
  const [description, setDescription] = useState(rest);
  const [cat, setCat] = useState('');
  const cats = useLoad(() => api.get<{ categories: Category[] }>('/categories'), []).data?.categories;
  return (
    <Modal title="Make task" onClose={() => done(null)} wide>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (title.trim()) done({ title: title.trim(), description: description.trim() || null, categoryId: cat ? Number(cat) : null }); }}>
        <input autoFocus value={title} maxLength={500} onChange={(e) => setTitle(e.target.value)} aria-label="Title" onFocus={(e) => e.currentTarget.select()} />
        <textarea className="mono" rows={6} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description (optional)" aria-label="Description" />
        <div className="row wrap">
          <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
            <option value="">📥 Inbox</option>
            {indentList(cats ?? []).map(({ c, depth }) => <option key={c.id} value={c.id}>{'  '.repeat(depth)}{c.icon ?? '#'} {c.name}</option>)}
          </select>
          <span className="muted small grow">The note stays, with a link to the task. Its files are copied.</span>
        </div>
        <div className="row end">
          <button type="button" className="btn secondary" onClick={() => done(null)}>Cancel</button>
          <button className="btn" disabled={!title.trim()}>Make task</button>
        </div>
      </form>
    </Modal>
  );
}

const openTaskDialog = (text: string) => openDialog<TaskInput>((done) => <TaskBody text={text} done={done} />);
