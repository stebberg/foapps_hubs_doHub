import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import type { Category, ItemRow } from '@dohub/shared';
import { api } from '../lib/api';
import { run, useCategories, useLoad } from '../lib/data';
import { QuickAdd, SortableItems } from '../components/ItemList';
import { categoryMenu } from '../components/Sidebar';
import { openMenu } from '../components/ContextMenu';
import { Icon } from '../components/Icon';

const childrenOf = (all: Category[], id: number) => all.filter((c) => c.parentId === id).sort((a, b) => a.position - b.position);

/**
 * A sub-category under its parent's items: its name as a heading, its open items, then its own sub-categories the
 * same way. Each level is indented a little more, so the depth shows.
 */
function SubSection({ cat, all, depth }: { cat: Category; all: Category[]; depth: number }) {
  const nav = useNavigate();
  const { data } = useLoad(() => api.get<{ items: ItemRow[]; doneCount: number }>(`/items?category=${cat.id}`), [cat.id]);
  const kids = childrenOf(all, cat.id);
  return (
    <section className="sub-section" style={{ ['--depth' as string]: depth }}>
      <h2 className="sub-head">
        <button className="link-btn" onClick={() => nav(`/c/${cat.id}`)} title="Open this category">
          <span className="head-icon">{cat.icon || '#'}</span>{cat.name}
        </button>
        {cat.openCount > 0 && <span className="muted small">{cat.openCount}</span>}
        <button className="icon-btn small" aria-label={`${cat.name} menu`} onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          openMenu(r.right, r.bottom + 2, categoryMenu(cat, nav, () => undefined), true);
        }}><Icon name="more" size={16} /></button>
      </h2>
      {data && <SortableItems items={data.items} place={{ categoryId: cat.id }} />}
      {data && <QuickAdd label="Add item" create={(title) => run(() => api.post('/items', { title, categoryId: cat.id }))} />}
      {kids.map((k) => <SubSection key={k.id} cat={k} all={all} depth={depth + 1} />)}
    </section>
  );
}

/** A category's items (or the Inbox): open ones in order, done ones on request; then its sub-categories' items. */
export default function ListPage({ inbox }: { inbox?: boolean }) {
  const params = useParams();
  const categoryId = inbox ? null : Number(params.id);
  const key = inbox ? 'inbox' : String(categoryId);
  const nav = useNavigate();
  const { data: cats } = useCategories();
  const cat = cats?.categories.find((c) => c.id === categoryId);
  const kids = cats && categoryId ? childrenOf(cats.categories, categoryId) : [];
  const { data } = useLoad(() => api.get<{ items: ItemRow[]; doneCount: number }>(`/items?category=${key}`), [key]);
  const [showDone, setShowDone] = useState(false);
  const done = useLoad(() => (showDone ? api.get<{ items: ItemRow[] }>(`/items?category=${key}&done=1`) : Promise.resolve({ items: [] })), [key, showDone]);
  useEffect(() => { setShowDone(false); }, [key]);
  const title = inbox ? 'Inbox' : cat?.name ?? '';
  useEffect(() => { document.title = `${title || 'doHub'} · doHub`; }, [title]);

  if (!inbox && cats && !cat) return <main className="main"><p className="pad muted">This category doesn't exist (any more).</p></main>;
  return (
    <main className="main">
      <header className="list-head">
        <h1>{inbox ? <Icon name="inbox" size={22} /> : <span className="head-icon">{cat?.icon || '#'}</span>}{title}</h1>
        {cat && (
          <button className="icon-btn" aria-label="Category menu" onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            openMenu(r.right, r.bottom + 2, categoryMenu(cat, nav, () => undefined), true);
          }}><Icon name="more" size={20} /></button>
        )}
      </header>
      {data && (
        <>
          <SortableItems items={data.items} place={{ categoryId }} />
          {!data.items.length && !kids.length && <p className="empty-note muted">{inbox ? 'Nothing in the Inbox. ✨' : 'No open items here.'}</p>}
          <QuickAdd label="Add item" startOpen={!data.items.length && !data.doneCount}
            create={(title) => run(() => api.post('/items', { title, categoryId }))} />
          {data.doneCount > 0 && (
            <div className="done-block">
              <button className="link-btn small muted" onClick={() => setShowDone(!showDone)}>
                <Icon name={showDone ? 'chevron-down' : 'chevron-right'} size={14} />{data.doneCount} done
              </button>
              {showDone && done.data && <SortableItems items={done.data.items} place={{ categoryId }} />}
            </div>
          )}
          {cats && kids.map((k) => <SubSection key={k.id} cat={k} all={cats.categories} depth={1} />)}
        </>
      )}
    </main>
  );
}
