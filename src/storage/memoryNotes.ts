// Notes for the memory adapter: the same behaviour as sql/notes.ts.

import {
  assertNoteBody,
  assertNotePlace,
  newNoteSchema,
  notePatchSchema,
  noteRevSchema,
  type Note,
} from '@/domain/notes'
import type { Clock, IdGen, Repository } from './Repository'

type NoteMethods = Pick<
  Repository,
  'listNotes' | 'createNote' | 'updateNote' | 'saveNoteBody' | 'deleteNote'
>

interface StoredNote extends Note {
  deletedAt: string | null
}

export interface MemoryNotes {
  methods: NoteMethods
  /** Soft-deletes the live notes `matches` picks: a deleted parent takes its notes with it. */
  deleteWhere(matches: (note: Note) => boolean, now: string): void
  clear(): void
}

const toNote = (n: StoredNote): Note => ({
  id: n.id,
  workspaceId: n.workspaceId,
  clientId: n.clientId,
  projectId: n.projectId,
  type: n.type,
  title: n.title,
  body: n.body,
  bodyRev: n.bodyRev,
  noteDate: n.noteDate,
  conflictOf: n.conflictOf,
  pinned: n.pinned,
  color: n.color,
  createdAt: n.createdAt,
  updatedAt: n.updatedAt,
})

const newest = (a: StoredNote, b: StoredNote) =>
  Number(b.pinned) - Number(a.pinned) ||
  b.noteDate.localeCompare(a.noteDate) ||
  b.createdAt.localeCompare(a.createdAt) ||
  b.id.localeCompare(a.id)

export function createMemoryNotes(clock: Clock, ids: IdGen): MemoryNotes {
  const notes = new Map<string, StoredNote>()

  function live(id: string): StoredNote {
    const n = notes.get(id)
    if (!n || n.deletedAt !== null) throw new Error(`note ${id} not found`)
    return n
  }

  const methods: NoteMethods = {
    async listNotes() {
      return [...notes.values()]
        .filter((n) => n.deletedAt === null)
        .sort(newest)
        .map(toNote)
    },

    async createNote(input) {
      const n = newNoteSchema.parse(input)
      assertNotePlace(n)
      assertNoteBody(n.type, n.body)
      const now = clock.nowIso()
      const stored: StoredNote = {
        id: ids.next(),
        ...n,
        bodyRev: ids.next(),
        conflictOf: null,
        pinned: false,
        color: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      notes.set(stored.id, stored)
      return toNote(stored)
    },

    async updateNote(id, patch) {
      const p = notePatchSchema.parse(patch)
      const before = live(id)
      const after: StoredNote = {
        ...before,
        title: p.title ?? before.title,
        noteDate: p.noteDate ?? before.noteDate,
        workspaceId: p.workspaceId ?? before.workspaceId,
        clientId: p.clientId === undefined ? before.clientId : p.clientId,
        projectId: p.projectId === undefined ? before.projectId : p.projectId,
        pinned: p.pinned ?? before.pinned,
        color: p.color === undefined ? before.color : p.color,
      }
      assertNotePlace(after)
      const changed =
        after.title !== before.title ||
        after.noteDate !== before.noteDate ||
        after.workspaceId !== before.workspaceId ||
        after.clientId !== before.clientId ||
        after.projectId !== before.projectId ||
        after.pinned !== before.pinned ||
        after.color !== before.color
      if (!changed) return toNote(before)
      const written = { ...after, updatedAt: clock.nowIso() }
      notes.set(id, written)
      return toNote(written)
    },

    async saveNoteBody(id, body, baseRev) {
      noteRevSchema.parse(baseRev) // the memory adapter keeps no `body_base`: nothing syncs from it
      const before = live(id)
      if (before.body === body) return toNote(before)
      assertNoteBody(before.type, body)
      const written = { ...before, body, bodyRev: ids.next(), updatedAt: clock.nowIso() }
      notes.set(id, written)
      return toNote(written)
    },

    async deleteNote(id) {
      const before = live(id)
      const now = clock.nowIso()
      notes.set(id, { ...before, deletedAt: now, updatedAt: now })
    },
  }

  return {
    methods,
    deleteWhere(matches, now) {
      for (const n of notes.values()) {
        if (n.deletedAt === null && matches(toNote(n))) {
          notes.set(n.id, { ...n, deletedAt: now, updatedAt: now })
        }
      }
    },
    clear: () => notes.clear(),
  }
}
