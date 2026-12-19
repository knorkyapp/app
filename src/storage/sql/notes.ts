// Notes: of a workspace, a client or a project. A normal note's body is
// Markdown, an encrypted note's body the envelope the device made; neither is
// ever opened here. Writes go through the local database, so sync uploads
// them, and the database triggers upload only the columns that changed, so a
// write names exactly the columns it means to change.

import {
  assertNoteBody,
  assertNotePlace,
  newNoteSchema,
  notePatchSchema,
  noteRevSchema,
  type NewNote,
  type Note,
  type NotePatch,
} from '@/domain/notes'
import type { SqlRow, SqlTx } from './executor'
import { SetClause, bool, first, optStr, str, type SqlContext } from './common'

function mapNote(row: SqlRow): Note {
  return {
    id: str(row, 'id'),
    workspaceId: str(row, 'workspace_id'),
    clientId: optStr(row, 'client_id'),
    projectId: optStr(row, 'project_id'),
    type: str(row, 'type'),
    title: str(row, 'title'),
    body: str(row, 'body'),
    bodyRev: str(row, 'body_rev'),
    noteDate: str(row, 'note_date'),
    conflictOf: optStr(row, 'conflict_of'),
    pinned: bool(row, 'pinned'),
    color: optStr(row, 'color'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  }
}

async function liveRow(tx: Pick<SqlTx, 'all'>, id: string): Promise<SqlRow> {
  const row = await first(tx, 'SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL', [id])
  if (!row) throw new Error(`note ${id} not found`)
  return row
}

/**
 * The notes not deleted: the pinned ones first, then by the day they are
 * about, then by creation, newest first.
 */
export async function listNotes(ctx: SqlContext): Promise<Note[]> {
  const rows = await ctx.db.all(
    'SELECT * FROM notes WHERE deleted_at IS NULL ORDER BY pinned DESC, note_date DESC, created_at DESC, id DESC',
  )
  return rows.map(mapNote)
}

export async function createNote(ctx: SqlContext, input: NewNote): Promise<Note> {
  const n = newNoteSchema.parse(input)
  assertNotePlace(n)
  assertNoteBody(n.type, n.body)
  return ctx.db.transaction(async (tx) => {
    const id = ctx.ids.next()
    await tx.run(
      `INSERT INTO notes (id, workspace_id, client_id, project_id, type, title, body, body_rev, body_base, note_date, conflict_of, created_at, updated_at, deleted_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9, NULL, ?10, ?10, NULL)`,
      [
        id,
        n.workspaceId,
        n.clientId,
        n.projectId,
        n.type,
        n.title,
        n.body,
        ctx.ids.next(),
        n.noteDate,
        ctx.clock.nowIso(),
      ],
    )
    return mapNote(await liveRow(tx, id))
  })
}

/**
 * Writes the fields `patch` names that differ from what is stored, in one
 * UPDATE (a move between a client and a project changes two columns, and the
 * server refuses a note that has both for even a moment). The place is judged
 * on the stored row with the patch applied, not on the patch alone. The type
 * and the body are not here: the type never changes, the body has its own save.
 */
export async function updateNote(ctx: SqlContext, id: string, patch: NotePatch): Promise<Note> {
  const p = notePatchSchema.parse(patch)
  return ctx.db.transaction(async (tx) => {
    const stored = await liveRow(tx, id)
    assertNotePlace({
      clientId: p.clientId === undefined ? optStr(stored, 'client_id') : p.clientId,
      projectId: p.projectId === undefined ? optStr(stored, 'project_id') : p.projectId,
    })
    const set = new SetClause()
    if (p.title !== undefined) set.set('title', p.title, str(stored, 'title'))
    if (p.noteDate !== undefined) set.set('note_date', p.noteDate, str(stored, 'note_date'))
    if (p.workspaceId !== undefined) {
      set.set('workspace_id', p.workspaceId, str(stored, 'workspace_id'))
    }
    if (p.clientId !== undefined) set.set('client_id', p.clientId, optStr(stored, 'client_id'))
    if (p.projectId !== undefined) set.set('project_id', p.projectId, optStr(stored, 'project_id'))
    if (p.pinned !== undefined) set.set('pinned', p.pinned, bool(stored, 'pinned'))
    if (p.color !== undefined) set.set('color', p.color, optStr(stored, 'color'))
    await set.apply(tx, 'notes', id, ctx.clock.nowIso())
    return mapNote(await liveRow(tx, id))
  })
}

/**
 * Stores a text as a new version. `baseRev` is the version the editor loaded,
 * which a download may have replaced since; it is stored as it is, for the
 * server to tell an edit on top of its version from a conflicting one. The text
 * the note already holds writes nothing at all: the server refuses a revision
 * that comes without its body.
 */
export async function saveNoteBody(
  ctx: SqlContext,
  id: string,
  body: string,
  baseRev: string,
): Promise<Note> {
  const base = noteRevSchema.parse(baseRev)
  return ctx.db.transaction(async (tx) => {
    const stored = await liveRow(tx, id)
    if (str(stored, 'body') === body) return mapNote(stored)
    assertNoteBody(str(stored, 'type'), body)
    const set = new SetClause()
    set.always('body', body)
    set.always('body_rev', ctx.ids.next())
    set.always('body_base', base)
    await set.apply(tx, 'notes', id, ctx.clock.nowIso())
    return mapNote(await liveRow(tx, id))
  })
}

/** Soft delete, matching every other entity. */
export async function deleteNote(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const now = ctx.clock.nowIso()
    const changed = await tx.run(
      'UPDATE notes SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL',
      [id, now],
    )
    if (changed === 0) throw new Error(`note ${id} not found`)
  })
}
