import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, loggedIn } from './helpers.js';
import { clock } from '../src/lib/clock.js';

let ctx: Awaited<ReturnType<typeof setup>>;
let a: Awaited<ReturnType<typeof loggedIn>>;
let b: Awaited<ReturnType<typeof loggedIn>>;

beforeAll(async () => {
  ctx = await setup();
  a = await loggedIn(ctx.app, 'anna@example.com', 'anna');
  b = await loggedIn(ctx.app, 'bert@example.com', 'bert');
});
afterAll(async () => { clock.reset(); await ctx.close(); });

const ok = (r: { status: number; body: any }) => { if (r.status !== 200) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

describe('notes', () => {
  it('are made empty, saved as one types, listed newest first with the start of the text, and only for their owner', async () => {
    const first = ok(await a.post('/api/notes', {})).note;
    expect(first).toMatchObject({ body: '', preview: '', tags: [], files: 0, task: null, fileList: [] });
    ok(await a.patch(`/api/notes/${first.id}`, { body: 'Ring   Bert\nom  bilen' }));
    clock.advance(60_000);
    const second = ok(await a.post('/api/notes', { body: 'Wifi-lösen: hemligt' })).note;
    const list = ok(await a.get('/api/notes')).notes;
    expect(list.map((n: any) => [n.id, n.preview])).toEqual([[second.id, 'Wifi-lösen: hemligt'], [first.id, 'Ring Bert om bilen']]);
    expect(ok(await a.get(`/api/notes/${first.id}`)).note.body).toBe('Ring   Bert\nom  bilen');
    expect(ok(await b.get('/api/notes')).notes).toEqual([]);
    expect((await b.get(`/api/notes/${first.id}`)).status).toBe(404);
    expect((await b.patch(`/api/notes/${first.id}`, { body: 'x' })).status).toBe(404);
    expect(ok(await a.get('/api/notes?q=bert bil')).notes.map((n: any) => n.id)).toEqual([first.id]);
  });

  it('take the same tags as tasks (not someone else\'s), and can be listed by tag', async () => {
    const n = ok(await a.post('/api/notes', { body: 'Idéer till festen' })).note;
    const fest = ok(await a.post('/api/tags', { name: 'fest' })).tag.id;
    const bertsTag = ok(await b.post('/api/tags', { name: 'bert' })).tag.id;
    expect(ok(await a.patch(`/api/notes/${n.id}`, { tags: [fest] })).note.tags).toEqual([fest]);
    expect((await a.patch(`/api/notes/${n.id}`, { tags: [bertsTag] })).status).toBe(400);
    expect(ok(await a.get(`/api/notes?tag=${fest}`)).notes.map((x: any) => x.id)).toEqual([n.id]);
    // A tag that is deleted leaves the note.
    ok(await a.del(`/api/tags/${fest}`));
    expect(ok(await a.get(`/api/notes/${n.id}`)).note.tags).toEqual([]);
  });

  it('get a mark, one or several at once, only one\'s own, and lose it again', async () => {
    const x = ok(await a.post('/api/notes', { body: 'Deklarationen' })).note;
    const y = ok(await a.post('/api/notes', { body: 'Semesterplan' })).note;
    expect(x.mark).toBeNull();
    ok(await a.post('/api/notes/mark', { ids: [x.id, y.id], mark: 'urgent' }));
    const marks = () => a.get('/api/notes').then((r) => Object.fromEntries(r.body.notes.map((n: any) => [n.id, n.mark])));
    expect(await marks()).toMatchObject({ [x.id]: 'urgent', [y.id]: 'urgent' });
    expect((await a.post('/api/notes/mark', { ids: [x.id], mark: 'rainbow' })).status).toBe(400);
    // Someone else's ids change nothing.
    ok(await b.post('/api/notes/mark', { ids: [x.id], mark: 'idea' }));
    ok(await a.post('/api/notes/mark', { ids: [y.id], mark: null }));
    expect(await marks()).toMatchObject({ [x.id]: 'urgent', [y.id]: null });
  });

  it('keep files, become a task with copies of them, and show the task; deleting several at once', async () => {
    const n = ok(await a.post('/api/notes', { body: 'Köp ny router\nTP-Link, inte Netgear' })).note;
    const up = await a.upload('/api/files', { noteId: String(n.id) }, [{ name: 'file', filename: 'router.png', type: 'image/png', data: png }]);
    expect(up.status).toBe(200);
    expect((await b.upload('/api/files', { noteId: String(n.id) }, [{ name: 'file', filename: 'x.png', type: 'image/png', data: png }])).status).toBe(404);
    expect(ok(await a.get(`/api/notes/${n.id}`)).note).toMatchObject({ files: 1, fileList: [expect.objectContaining({ name: 'router.png' })] });

    const cat = ok(await a.post('/api/categories', { name: 'Hemma', parentId: null })).id;
    expect((await b.post(`/api/notes/${n.id}/task`, { title: 'x' })).status).toBe(404);
    const made = ok(await a.post(`/api/notes/${n.id}/task`, { title: 'Köp ny router', description: 'TP-Link, inte Netgear', categoryId: cat }));
    expect(made.item).toMatchObject({ title: 'Köp ny router', categoryId: cat });
    expect(made.note.task).toEqual({ id: made.item.id, title: 'Köp ny router', done: false });
    const task = ok(await a.get(`/api/items/${made.item.id}`));
    expect(JSON.stringify(task)).toContain('TP-Link, inte Netgear');
    expect(JSON.stringify(task)).toContain('router.png');

    // The note and its own file go; the task keeps its copy.
    const other = ok(await a.post('/api/notes', { body: 'skräp' })).note;
    expect(ok(await b.post('/api/notes/delete', { ids: [n.id] })).deleted).toBe(0);
    expect(ok(await a.post('/api/notes/delete', { ids: [n.id, other.id] })).deleted).toBe(2);
    expect((await a.get(`/api/notes/${n.id}`)).status).toBe(404);
    const after = ok(await a.get(`/api/items/${made.item.id}`));
    const fileId = JSON.stringify(after).match(/"id":(\d+),"name":"router\.png"/)?.[1];
    expect(fileId).toBeTruthy();
    expect((await a.raw(`/api/files/${fileId}`)).rawPayload.equals(png)).toBe(true);
  });

  it('show no task once the task is deleted', async () => {
    const n = ok(await a.post('/api/notes', { body: 'Boka tvättid' })).note;
    const { item } = ok(await a.post(`/api/notes/${n.id}/task`, { title: 'Boka tvättid' }));
    ok(await a.del(`/api/items/${item.id}`));
    expect(ok(await a.get(`/api/notes/${n.id}`)).note.task).toBeNull();
  });
});
