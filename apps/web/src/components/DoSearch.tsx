import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import type { ItemHit, NoteRow, Tag } from '@dohub/shared';
import { api } from '../lib/api';
import { dueLabel, type CategoryData } from '../lib/data';
import { SearchPanel, matchesAll, type SearchGroup } from './HubSearch';
import { Icon } from './Icon';

/** Categories and tags, read once a minute at most; the tasks are asked for as one types. */
let cache: { at: number; p: Promise<[CategoryData, { tags: Tag[] }]> } | null = null;
const lists = () => {
  if (!cache || Date.now() - cache.at > 60_000) {
    cache = { at: Date.now(), p: Promise.all([api.get<CategoryData>('/categories'), api.get<{ tags: Tag[] }>('/tags')]) };
    cache.p.catch(() => { cache = null; });
  }
  return cache.p;
};

async function search(q: string): Promise<SearchGroup[]> {
  const [[cd, td], found, notes] = await Promise.all([
    lists(), api.get<{ items: ItemHit[] }>(`/items/search?q=${encodeURIComponent(q)}`), api.get<{ notes: NoteRow[] }>(`/notes?q=${encodeURIComponent(q)}`),
  ]);
  const byId = new Map(cd.categories.map((c) => [c.id, c]));
  const pathOf = (id: number | null) => {
    const out: string[] = [];
    for (let c = id ? byId.get(id) : undefined, i = 0; c && i < 20; c = c.parentId ? byId.get(c.parentId) : undefined, i++) out.unshift(c.name);
    return out.join(' › ');
  };
  const cats = cd.categories.filter((c) => matchesAll(q, c.name));
  const tags = td.tags.filter((t) => matchesAll(q, t.name));
  return [
    { title: 'Tasks', hits: found.items.slice(0, 10).map((it) => ({
      key: `i-${it.id}`, title: it.title, to: `/i/${it.id}`, icon: <Icon name="check" size={18} />,
      sub: [it.path || 'Inbox', it.dueDate ? dueLabel(it.dueDate) : ''].filter(Boolean).join(' · '),
    })) },
    { title: 'Notes', hits: notes.notes.slice(0, 6).map((n) => ({
      key: `n-${n.id}`, title: n.preview || 'Empty note', to: `/notes/${n.id}`, icon: <Icon name="note" size={18} />,
      sub: new Date(n.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
    })) },
    { title: 'Categories', hits: cats.slice(0, 8).map((c) => ({
      key: `c-${c.id}`, title: c.name, to: `/c/${c.id}`, icon: <Icon name="list" size={18} />, sub: pathOf(c.parentId) || undefined,
    })) },
    { title: 'Tags', hits: tags.slice(0, 6).map((t) => ({ key: `t-${t.id}`, title: `#${t.name}`, to: `/t/${t.id}`, icon: <Icon name="hash" size={18} />, sub: t.open ? `${t.open} open` : undefined })) },
  ];
}

export function DoSearch() {
  const nav = useNavigate();
  const go = useCallback((to: string) => nav(to), [nav]);
  return (
    <SearchPanel search={search} go={go} placeholder="Search tasks, notes, categories, tags" hint="Words in a task or a note, or a category or tag name."
      footer={(q) => ({ label: `Show all tasks matching “${q}”`, to: `/search?q=${encodeURIComponent(q)}` })} />
  );
}
