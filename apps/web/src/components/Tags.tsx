import { useState } from 'react';
import { useNavigate } from 'react-router';
import { TAG_COLORS, type Tag, type TagColor } from '@dohub/shared';
import { api } from '../lib/api';
import { run, useLoad, useVersion } from '../lib/data';
import { confirmDialog, Modal, openDialog, prompt } from './Dialogs';
import type { MenuItem } from './ContextMenu';
import { Icon } from './Icon';

/** One's own tags (the same in every list), with how many open items have each. */
/** Every row asks; one request per change is shared by all of them. */
let shared: { v: number; p: Promise<{ tags: Tag[] }> } | null = null;
export function useTags() {
  const v = useVersion();
  return useLoad(() => {
    if (!shared || shared.v !== v) shared = { v, p: api.get<{ tags: Tag[] }>('/tags') };
    return shared.p;
  }, []);
}

export function TagChip({ tag, onClick }: { tag: Pick<Tag, 'name' | 'color'>; onClick?: (e: React.MouseEvent) => void }) {
  return <span className={`tag-chip tc-${tag.color}${onClick ? ' link' : ''}`} onClick={onClick}>#{tag.name}</span>;
}

/** The item's tags in a row of a list; a click opens the tag's own list. */
export function TagChips({ ids, tags }: { ids: number[]; tags: Tag[] | undefined }) {
  const nav = useNavigate();
  if (!ids.length || !tags) return null;
  return <>{ids.map((id) => tags.find((t) => t.id === id)).filter((t): t is Tag => !!t).sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => <TagChip key={t.id} tag={t} onClick={(e) => { e.stopPropagation(); nav(`/t/${t.id}`); }} />)}</>;
}

function PickBody({ tags, initial, done }: { tags: Tag[]; initial: number[]; done: (v: number[] | null) => void }) {
  const [all, setAll] = useState(tags);
  const [chosen, setChosen] = useState(new Set(initial));
  const [q, setQ] = useState('');
  const name = q.trim().replace(/^#/, '');
  const shown = all.filter((t) => t.name.toLowerCase().includes(name.toLowerCase()));
  const exact = all.some((t) => t.name.toLowerCase() === name.toLowerCase());
  const toggle = (id: number) => setChosen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const create = async () => {
    if (!name || exact) return;
    const r = await run(() => api.post<{ tag: Tag }>('/tags', { name }));
    if (!r) return;
    setAll((a) => [...a, r.tag].sort((x, y) => x.name.localeCompare(y.name)));
    setChosen((s) => new Set(s).add(r.tag.id));
    setQ('');
  };
  return (
    <Modal title="Tags" onClose={() => done(null)}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (name && !exact) void create(); else if (shown.length === 1) toggle(shown[0]!.id); }}>
        <input autoFocus placeholder="Find or make a tag" value={q} maxLength={40} onChange={(e) => setQ(e.target.value)} />
        <ul className="tag-pick">
          {shown.map((t) => (
            <li key={t.id}><label><input type="checkbox" checked={chosen.has(t.id)} onChange={() => toggle(t.id)} /><TagChip tag={t} /></label></li>
          ))}
          {name && !exact && <li><button type="submit" className="link-btn"><Icon name="plus" size={14} /> Make tag “{name}”</button></li>}
          {!all.length && !name && <li className="muted small">No tags yet. Type a name to make one; tags are the same in all your lists.</li>}
        </ul>
        <div className="row end">
          <button type="button" className="btn secondary" onClick={() => done(null)}>Cancel</button>
          <button type="button" className="btn" onClick={() => done([...chosen])}>Save</button>
        </div>
      </form>
    </Modal>
  );
}

/** Choose tags (and make new ones); null = cancelled. */
export async function pickTags(current: number[]) {
  const { tags } = await api.get<{ tags: Tag[] }>('/tags');
  return openDialog<number[]>((done) => <PickBody tags={tags} initial={current} done={done} />);
}

/** Choose an item's tags (and make new ones). */
export async function editTags(itemId: number, current: number[]) {
  const picked = await pickTags(current);
  if (picked) await run(() => api.patch(`/items/${itemId}`, { tags: picked }));
}

export const pickColor = (current: TagColor) => openDialog<TagColor>((done) => (
  <Modal title="Colour" onClose={() => done(null)}>
    <div className="tag-colors">
      {TAG_COLORS.map((c) => <button key={c} className={`tag-chip tc-${c}${c === current ? ' on' : ''}`} onClick={() => done(c)}>{c}</button>)}
    </div>
  </Modal>
));

export function tagMenu(t: Tag, after?: () => void): MenuItem[] {
  return [
    { label: 'Rename…', onClick: async () => { const name = await prompt('Rename tag', 'Name', t.name); if (name) void run(() => api.patch(`/tags/${t.id}`, { name })); } },
    { label: 'Colour…', onClick: async () => { const color = await pickColor(t.color); if (color) void run(() => api.patch(`/tags/${t.id}`, { color })); } },
    { separator: true, label: '' },
    { label: 'Delete…', danger: true, onClick: async () => {
      if (!(await confirmDialog(`Delete the tag “${t.name}”? It is removed from every item; the items stay.`))) return;
      if (await run(() => api.del(`/tags/${t.id}`))) after?.();
    } },
  ];
}
