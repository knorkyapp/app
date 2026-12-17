import { computed, onScopeDispose, readonly, ref, watch, type Ref } from 'vue'
import { NOTE_TEXT_MAX_BYTES, type Note } from '@/domain/notes'
import { createLogger } from '@/utils/log'
import {
  UnreadableNote,
  WrongNotePassword,
  createNoteKey,
  encryptNote,
  openNote,
  type NoteKey,
} from './crypto/noteCipher'
import {
  comesFrom,
  errorKind,
  hasFailed,
  isSaving,
  keepBody,
  newestPlain,
  newestWaiting,
  registerOpenNote,
  settled,
  storedVersion,
  takeNoteKey,
  type NoteVersion,
} from './pendingBodies'
import { useAutoLock, usePageHidden } from './useAutoLock'

export type NoteState = 'locked' | 'unlocking' | 'open' | 'unreadable'

/** `changePassword` on a note that is not open, or not encrypted. */
export class NoteNotOpen extends Error {
  constructor() {
    super('Only an open encrypted note can change its password.')
    this.name = 'NoteNotOpen'
  }
}

/** The note was locked while its new key was being made: nothing changed. */
export class LockedDuringPasswordChange extends Error {
  constructor() {
    super('The note was locked before its password changed.')
    this.name = 'LockedDuringPasswordChange'
  }
}

export const NOTE_SAVE_DELAY_MS = 2_000
export const NOTE_SAVE_MAX_WAIT_MS = 15_000

const log = createLogger('notes')

/** What the session holds of an open note; nothing of it outlives `close`. */
interface Opened {
  readonly id: string
  /** Null for a normal note. */
  readonly key: NoteKey | null
  /** The version the text was read from or last handed over as. */
  readonly version: NoteVersion
  /** The text of that version; null when it could not be encrypted. */
  readonly kept: string | null
}

/**
 * An open note: its text, saved by itself while typing, and for an encrypted
 * note the key. Locks an encrypted note and saves a normal one when the page
 * is hidden. Locking drops every reference to the text and the key; JavaScript
 * cannot erase them from memory.
 */
export function useNoteSession(note: Ref<Note | null>) {
  const state = ref<NoteState>('locked')
  const content = ref('')
  const wrongPassword = ref(false)
  const changedElsewhere = ref(false)
  const tooLong = ref(false)
  /** Typed, and not handed to the queue yet. */
  const unsaved = ref(false)
  const saving = computed(() => note.value !== null && isSaving(note.value.id))
  const saveFailed = computed(() => note.value !== null && hasFailed(note.value.id))

  let opened: Opened | null = null
  /** Counts openings and closings, so late key work for an earlier one is thrown away. */
  let turn = 0
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let unsavedSince: number | null = null

  function setText(next: string): void {
    if (state.value !== 'open') return
    tooLong.value = new TextEncoder().encode(next).length > NOTE_TEXT_MAX_BYTES
    if (tooLong.value || next === content.value) return
    content.value = next
    scheduleSave()
  }

  // A ref that keeps nothing of its own: `computed` and `customRef` both keep
  // the last value read, which would hold the text past `lock()`.
  const text = {
    __v_isRef: true,
    get value(): string {
      return content.value
    },
    set value(next: string) {
      setText(next)
    },
  } as unknown as Ref<string>

  function scheduleSave(): void {
    unsaved.value = true
    const now = Date.now()
    unsavedSince ??= now
    const wait = Math.min(NOTE_SAVE_DELAY_MS, unsavedSince + NOTE_SAVE_MAX_WAIT_MS - now)
    clearTimeout(saveTimer)
    saveTimer = setTimeout(handOver, Math.max(0, wait))
  }

  function cancelSave(): void {
    clearTimeout(saveTimer)
    unsavedSince = null
    unsaved.value = false
  }

  /** Gives the text to the queue when it differs from what was last given. */
  function handOver(): void {
    cancelSave()
    if (opened && content.value !== opened.kept) keep(opened, content.value)
  }

  function queue(from: Opened, plain: string): NoteVersion {
    return keepBody(from.id, from.version, from.key ? encryptNote(from.key, plain) : plain)
  }

  function keep(from: Opened, plain: string): void {
    const version = queue(from, plain)
    opened = { ...from, version, kept: plain }
    version.sealed?.catch(() => {
      if (opened?.version !== version) return
      opened = { ...opened, kept: null }
      scheduleSave()
    })
  }

  function open(next: Opened & { readonly kept: string }): void {
    opened = next
    content.value = next.kept
    changedElsewhere.value = false
    state.value = 'open'
  }

  /** Takes the text and the key off the screen first, then hands the text over. */
  function close(): void {
    turn++
    const last = opened
    const plain = content.value
    opened = null
    content.value = ''
    tooLong.value = false
    wrongPassword.value = false
    changedElsewhere.value = false
    if (state.value !== 'unreadable') state.value = 'locked'
    cancelSave()
    if (last && plain !== last.kept) queue(last, plain)
  }

  function begin(next: Note | null): void {
    state.value = 'locked'
    if (next === null) return
    if (next.type === 'encrypted') {
      // a note just made: its key comes with it, and its text is empty
      const key = takeNoteKey(next.id)
      if (key) open({ id: next.id, key, version: storedVersion(next), kept: '' })
      return
    }
    if (next.type !== 'normal') {
      state.value = 'unreadable'
      return
    }
    const waiting = newestPlain(next.id)
    open({
      id: next.id,
      key: null,
      version: waiting?.version ?? storedVersion(next),
      kept: waiting?.body ?? next.body,
    })
    onRow(next)
  }

  /** The stored row, when it may hold a change from elsewhere. */
  function onRow(row: Note): void {
    if (!opened || comesFrom(opened.version, row)) return
    const unsaved = content.value !== opened.kept || opened.version.rev === null || tooLong.value
    if (row.type === 'normal' && !unsaved) {
      open({ id: row.id, key: null, version: storedVersion(row), kept: row.body })
    } else {
      changedElsewhere.value = true
    }
  }

  // Sync: the store's list is the order of events, and a save shows in it
  // before the save returns.
  watch(
    note,
    (next, previous) => {
      if (next === null || next.id !== previous?.id) {
        close()
        begin(next)
      } else if (state.value === 'unreadable' && next.body !== previous.body) {
        begin(next)
      } else {
        onRow(next)
      }
    },
    { immediate: true, flush: 'sync' },
  )

  async function unlock(password: string): Promise<void> {
    const target = note.value
    if (state.value !== 'locked' || target === null) return
    const mine = ++turn
    wrongPassword.value = false
    state.value = 'unlocking'
    try {
      const waiting = await newestWaiting(target.id)
      if (turn !== mine) return
      const row = note.value ?? target
      const { key, text: plain } = await openNote(password, waiting?.body ?? row.body)
      if (turn !== mine) return
      open({
        id: target.id,
        key,
        version: waiting?.version ?? storedVersion(row),
        kept: plain,
      })
      if (note.value) onRow(note.value)
    } catch (e) {
      if (turn !== mine) return
      state.value = e instanceof UnreadableNote ? 'unreadable' : 'locked'
      wrongPassword.value = e instanceof WrongNotePassword
      if (e instanceof UnreadableNote || e instanceof WrongNotePassword) return
      log.error('could not open a note', errorKind(e))
      throw e
    }
  }

  async function flush(): Promise<void> {
    const id = note.value?.id
    handOver()
    if (id !== undefined) await settled(id)
  }

  /** A normal note has nothing to lock: it is only saved. */
  async function lock(): Promise<void> {
    const id = note.value?.id
    if (note.value?.type === 'normal') handOver()
    else close()
    if (id !== undefined) await settled(id)
  }

  /** Rejects with `NoteNotOpen`, `LockedDuringPasswordChange`, or why no key could be made. */
  async function changePassword(next: string): Promise<void> {
    if (!opened?.key) throw new NoteNotOpen()
    const mine = turn
    const id = opened.id
    const key = await createNoteKey(next)
    if (turn !== mine || !opened) throw new LockedDuringPasswordChange()
    cancelSave()
    keep({ ...opened, key }, content.value)
    await settled(id)
  }

  /** The newest stored revision the open text was built on: names the copy a conflict makes. */
  function lastRev(): string | null {
    for (let v: NoteVersion | null | undefined = opened?.version; v; v = v.parent) {
      if (v.rev !== null) return v.rev
    }
    return null
  }

  const encrypted = computed(() => note.value?.type === 'encrypted')
  const unlocked = computed(
    () => encrypted.value && (state.value === 'open' || state.value === 'unlocking'),
  )
  useAutoLock(unlocked, () => void lock())
  usePageHidden(() => {
    if (!encrypted.value) handOver()
  })
  const unregister = registerOpenNote(handOver)
  onScopeDispose(() => {
    unregister()
    close()
  })

  return {
    state: readonly(state),
    text,
    wrongPassword: readonly(wrongPassword),
    saveFailed,
    saving,
    unsaved: readonly(unsaved),
    lastRev,
    changedElsewhere: readonly(changedElsewhere),
    tooLong: readonly(tooLong),
    unlock,
    lock,
    changePassword,
    flush,
  }
}
