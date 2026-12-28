import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { ItemHit, NoteRow } from '@dohub/shared';
import { api } from '../lib/api';
import { useLoad } from '../lib/data';
import { HitList } from '../components/ItemList';
import { openMenu } from '../components/ContextMenu';
import { TagChip, tagMenu, useTags } from '../components/Tags';
import { Icon } from '../components/Icon';

/** Everything with one tag, from all lists. */
export default function TagPage() {
  const id = Number(useParams().id);
  const nav = useNavigate();
  const [withDone, setWithDone] = useState(false);
  const tags = useTags().data?.tags;
  const tag = tags?.find((t) => t.id === id);
  const { data, error } = useLoad(() => api.get<{ items: ItemHit[] }>(`/tags/${id}/items${withDone ? '?done=1' : ''}`), [id, withDone]);
  const notes = useLoad(() => api.get<{ notes: NoteRow[] }>(`/notes?tag=${id}`), [id]).data?.notes;
  useEffect(() => { if (tag) document.title = `#${tag.name} · doHub`; }, [tag]);
  if (error || (tags && !tag)) return <main className="main"><p className="empty-note muted">This tag is gone.</p></main>;
  return (
    <main className="main">
      <header className="list-head">
        <h1>{tag ? <TagChip tag={tag} /> : '…'}</h1>
        {tag && <button className="icon-btn" aria-label="More" onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          openMenu(r.right, r.bottom + 2, tagMenu(tag, () => nav('/inbox')), true);
        }}><Icon name="more" size={20} /></button>}
      </header>
      <label className="row small muted"><input type="checkbox" checked={withDone} onChange={(e) => setWithDone(e.target.checked)} />Include done items</label>
      {data && !data.items.length && <p className="empty-note muted">No {withDone ? '' : 'open '}items with this tag.</p>}
      {data && <HitList items={data.items} />}
      {!!notes?.length && <>
        <h2 className="tag-notes-head">Notes</h2>
        <ul className="tag-notes">
          {notes.map((n) => <li key={n.id}><Link to={`/notes/${n.id}`}><Icon name="note" size={16} /><span className="grow">{n.preview || 'Empty note'}</span></Link></li>)}
        </ul>
      </>}
    </main>
  );
}
