import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import { and, desc, eq, inArray, like, sql } from 'drizzle-orm';
import { noteDeleteSchema, noteInput, noteMarkSchema, notePatch, noteTaskSchema, type NoteDetail, type NoteMark, type NoteRow } from '@dohub/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/client.js';
import { files, items, noteTags, notes, tags } from '../db/schema.js';
import { requireUser } from '../lib/auth.js';
import { badInput, notFound } from '../lib/errors.js';
import { clock } from '../lib/clock.js';
import { fileDir, filePath, newStorageKey, removeStored, thumbPath, toFileInfo, toRows } from '../lib/store.js';
import { ownCategory } from './categories.js';
import { siblingIds } from './items.js';

type Note = typeof notes.$inferSelect;
const PREVIEW = 120;

export async function ownNote(db: DbOrTx, userId: number, id: number): Promise<Note> {
  const [n] = await db.select().from(notes).where(and(eq(notes.id, id), eq(notes.userId, userId)));
  if (!n) throw notFound();
  return n;
}

const preview = (body: string) => body.replace(/\s+/g, ' ').trim().slice(0, PREVIEW);

/** The rows for the list: tags, how many files, and the task made from it (if it is still there). */
async function toNoteRows(db: DbOrTx, rows: Note[]): Promise<NoteRow[]> {
  if (!rows.length) return [];
  const ids = rows.map((n) => n.id);
  const tagRows = await db.select().from(noteTags).where(inArray(noteTags.noteId, ids));
  const fileRows = await db.select({ noteId: files.noteId, n: sql<number>`count(*)` }).from(files).where(inArray(files.noteId, ids)).groupBy(files.noteId);
  const taskIds = rows.flatMap((n) => (n.itemId ? [n.itemId] : []));
  const tasks = taskIds.length ? await db.select({ id: items.id, title: items.title, doneAt: items.doneAt }).from(items).where(inArray(items.id, taskIds)) : [];
  return rows.map((n) => {
    const t = n.itemId ? tasks.find((x) => x.id === n.itemId) : undefined;
    return {
      id: n.id, preview: preview(n.body), mark: (n.mark as NoteMark | null) ?? null, createdAt: n.createdAt.toISOString(), updatedAt: n.updatedAt.toISOString(),
      tags: tagRows.filter((r) => r.noteId === n.id).map((r) => r.tagId),
      files: Number(fileRows.find((f) => f.noteId === n.id)?.n ?? 0),
      task: t ? { id: t.id, title: t.title, done: !!t.doneAt } : null,
    };
  });
}

async function detail(db: DbOrTx, n: Note): Promise<NoteDetail> {
  const [row] = await toNoteRows(db, [n]);
  const fileList = (await db.select().from(files).where(eq(files.noteId, n.id)).orderBy(files.id)).map(toFileInfo);
  return { ...row!, body: n.body, fileList };
}

/** Removes notes, their tags and files (the tasks made from them stay). */
export async function deleteNotes(db: DbOrTx, userId: number, ids: number[]) {
  const mine = (await db.select({ id: notes.id }).from(notes).where(and(eq(notes.userId, userId), inArray(notes.id, ids)))).map((n) => n.id);
  if (!mine.length) return 0;
  const fileRows = await db.select().from(files).where(and(eq(files.userId, userId), inArray(files.noteId, mine)));
  await db.delete(files).where(inArray(files.noteId, mine));
  await db.delete(noteTags).where(inArray(noteTags.noteId, mine));
  await db.delete(notes).where(inArray(notes.id, mine));
  for (const f of fileRows) removeStored(userId, f.storageKey);
  return mine.length;
}

export async function noteRoutes(app: FastifyInstance, { db }: AppContext) {
  /** Newest first; with q, only those with every word; with tag, only those with that tag. */
  app.get<{ Querystring: { q?: string; tag?: string } }>('/notes', async (req): Promise<{ notes: NoteRow[] }> => {
    const user = requireUser(req);
    const words = (req.query.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
    const conds = words.map((w) => like(notes.body, `%${w.replace(/[\\%_]/g, (m) => `\\${m}`)}%`));
    const tag = Number(req.query.tag);
    if (Number.isInteger(tag) && tag > 0) conds.push(inArray(notes.id, db.select({ id: noteTags.noteId }).from(noteTags).where(eq(noteTags.tagId, tag))));
    const rows = await db.select().from(notes).where(and(eq(notes.userId, user.id), ...conds))
      .orderBy(desc(notes.createdAt), desc(notes.id)).limit(words.length ? 50 : 2000);
    return { notes: await toNoteRows(db, rows) };
  });

  app.get<{ Params: { id: string } }>('/notes/:id', async (req) => {
    const user = requireUser(req);
    return { note: await detail(db, await ownNote(db, user.id, Number(req.params.id))) };
  });

  app.post('/notes', async (req) => {
    const user = requireUser(req);
    const { body } = noteInput.parse(req.body ?? {});
    const [res] = await db.insert(notes).values({ userId: user.id, body: body ?? '', createdAt: clock.now(), updatedAt: clock.now() });
    return { note: await detail(db, await ownNote(db, user.id, res.insertId)) };
  });

  /** Saves the text (and/or the tags). Answers with the row, not the text, so typing on is never undone. */
  app.patch<{ Params: { id: string } }>('/notes/:id', async (req) => {
    const user = requireUser(req);
    const n = await ownNote(db, user.id, Number(req.params.id));
    const { body, tags: tagIds } = notePatch.parse(req.body);
    if (tagIds) {
      const want = [...new Set(tagIds)];
      if (want.length) {
        const mine = await db.select({ id: tags.id }).from(tags).where(and(eq(tags.userId, user.id), inArray(tags.id, want)));
        if (mine.length !== want.length) throw badInput();
      }
      await db.transaction(async (tx) => {
        await tx.delete(noteTags).where(eq(noteTags.noteId, n.id));
        if (want.length) await tx.insert(noteTags).values(want.map((tagId) => ({ noteId: n.id, tagId })));
      });
    }
    if (body !== undefined && body !== n.body) await db.update(notes).set({ body, updatedAt: clock.now() }).where(eq(notes.id, n.id));
    const [row] = await toNoteRows(db, [await ownNote(db, user.id, n.id)]);
    return { note: row };
  });

  /** Marks one or more notes (right-click in the list); null takes the mark away. */
  app.post('/notes/mark', async (req) => {
    const user = requireUser(req);
    const { ids, mark } = noteMarkSchema.parse(req.body);
    await db.update(notes).set({ mark }).where(and(eq(notes.userId, user.id), inArray(notes.id, ids)));
    return { ok: true };
  });

  /** Several at once (Shift/Ctrl-click in the list). */
  app.post('/notes/delete', async (req) => {
    const user = requireUser(req);
    const { ids } = noteDeleteSchema.parse(req.body);
    return { deleted: await deleteNotes(db, user.id, ids) };
  });

  app.delete<{ Params: { id: string } }>('/notes/:id', async (req) => {
    const user = requireUser(req);
    const n = await ownNote(db, user.id, Number(req.params.id));
    await deleteNotes(db, user.id, [n.id]);
    return { ok: true };
  });

  /**
   * Makes a task of a note: the given title and description, last in the category (or the Inbox), with copies of the
   * note's files. The note stays, and shows the task.
   */
  app.post<{ Params: { id: string } }>('/notes/:id/task', async (req) => {
    const user = requireUser(req);
    const n = await ownNote(db, user.id, Number(req.params.id));
    const input = noteTaskSchema.parse(req.body);
    const categoryId = input.categoryId ?? null;
    if (categoryId) await ownCategory(db, user.id, categoryId);
    const noteFiles = await db.select().from(files).where(eq(files.noteId, n.id));
    const itemId = await db.transaction(async (tx) => {
      const sibs = await siblingIds(tx, user.id, { parentId: null, categoryId });
      const [res] = await tx.insert(items).values({
        userId: user.id, categoryId, parentId: null, title: input.title, description: input.description?.trim() || null,
        position: sibs.length, tdDirty: 1,
      });
      await tx.update(notes).set({ itemId: res.insertId }).where(eq(notes.id, n.id));
      return res.insertId;
    });
    // The files are copied, so the note and the task can each lose theirs without the other.
    if (noteFiles.length) fs.mkdirSync(fileDir(user.id), { recursive: true });
    for (const f of noteFiles) {
      const key = newStorageKey();
      try {
        fs.copyFileSync(filePath(user.id, f.storageKey), filePath(user.id, key));
        if (f.hasThumb && fs.existsSync(thumbPath(user.id, f.storageKey))) fs.copyFileSync(thumbPath(user.id, f.storageKey), thumbPath(user.id, key));
      } catch { continue; }
      await db.insert(files).values({
        userId: user.id, itemId, name: f.name, mime: f.mime, size: f.size, width: f.width, height: f.height, hasThumb: f.hasThumb, storageKey: key,
      });
    }
    const [it] = await db.select().from(items).where(eq(items.id, itemId));
    const [row] = await toRows(db, [it!]);
    return { item: row, note: (await toNoteRows(db, [await ownNote(db, user.id, n.id)]))[0] };
  });
}
