import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { __setRepository } from '@/storage'
import {
  createTestSqlRepository,
  type TestSqlRepository,
} from '@/storage/sql/testing/testRepository'
import { useNotesStore } from '@/stores/notes'
import { readColumns } from '@/sync/tables'
import { recordRejections } from '@/sync/rejections'
import { syncSqlOver } from '@/sync/testing/fakeSyncDb'
import { createNoteKey, encryptNote } from './crypto/noteCipher'
import { createLogger } from '@/utils/log'
import { openPage } from './testing/noteHarness'

/**
 * The promise of an encrypted note: what was typed into it is in no table of
 * the local database (the upload queue and the log of refused changes
 * included), no storage of the page, no store's state and no log message.
 * The password is looked for in the same places.
 */

const CANARY = 'LEAK-CANARY'
const PASSWORD = 'LEAK-PASSWORD-9'

/** Everything the loggers were given, as the log file would show it. */
const logged = vi.hoisted(() => ({ lines: [] as string[] }))

vi.mock('@/utils/log', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/log')>()
  const record = (area: string, level: string, message: string, details: unknown[]) =>
    logged.lines.push([`${level} ${area}: ${message}`, ...details.map(actual.describe)].join(' '))
  return {
    ...actual,
    createLogger: (area: string) => ({
      debug: (m: string, ...d: unknown[]) => record(area, 'debug', m, d),
      info: (m: string, ...d: unknown[]) => record(area, 'info', m, d),
      warn: (m: string, ...d: unknown[]) => record(area, 'warn', m, d),
      error: (m: string, ...d: unknown[]) => record(area, 'error', m, d),
    }),
  }
})

/** The ways the text could be written down: as it is and as base64. */
const NEEDLES = [CANARY, PASSWORD].flatMap((s) => [s, btoa(s)])

const holdsSecret = (text: string) => NEEDLES.some((needle) => text.includes(needle))

type Raw = TestSqlRepository['database']

/** Every table of the database that `sqlite_master` names, with every cell as text. */
function tablesHoldingSecret(db: Raw): { checked: string[]; leaking: string[] } {
  const names = (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
  ).map((t) => t.name)
  const leaking = names.filter((name) =>
    (db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all() as object[]).some((row) =>
      Object.values(row).some((cell) =>
        cell instanceof Uint8Array
          ? holdsSecret(new TextDecoder('latin1').decode(cell)) ||
            holdsSecret(new TextDecoder().decode(cell))
          : holdsSecret(String(cell)),
      ),
    ),
  )
  return { checked: names, leaking }
}

function storageHoldingSecret(): string[] {
  return [localStorage, sessionStorage].flatMap((storage) =>
    Object.keys(storage).filter((key) => holdsSecret(key + (storage.getItem(key) ?? ''))),
  )
}

let pinia: Pinia
let repo: TestSqlRepository

beforeEach(() => {
  logged.lines.length = 0
  localStorage.clear()
  sessionStorage.clear()
  pinia = createPinia()
  setActivePinia(pinia)
  repo = createTestSqlRepository()
  __setRepository(repo)
})

afterEach(() => __setRepository(null))

/** The upload queue as PowerSync keeps it: a row per local write, as JSON. */
function queueUploads(): void {
  repo.database.exec(
    'CREATE TABLE ps_crud (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT, tx_id INTEGER)',
  )
  const note = repo.database.prepare('SELECT * FROM notes').all()[0] as Record<string, unknown>
  repo.database
    .prepare('INSERT INTO ps_crud (data, tx_id) VALUES (?, 1)')
    .run(JSON.stringify({ op: 'PUT', type: 'notes', id: note.id, data: note }))
}

/** The note's refusal by the server, as the sync code keeps it for the user. */
async function recordRefusal(noteId: string): Promise<void> {
  const sql = syncSqlOver(repo.database)
  await recordRejections(sql, await readColumns(sql), [
    {
      entry: { op: 'PUT', table: 'notes', id: noteId, opData: { title: 'T' } } as never,
      code: 400,
      reason: 'refused',
    },
  ])
}

describe('an encrypted note', () => {
  it('leaves nothing readable of its text or password anywhere', async () => {
    const workspace = await repo.createWorkspace({ name: 'W', color: '#000000' })
    const notes = useNotesStore()
    const key = await createNoteKey(PASSWORD)
    const note = await notes.create({
      workspaceId: workspace.id,
      clientId: null,
      projectId: null,
      type: 'encrypted',
      title: 'T',
      body: await encryptNote(key, ''),
      noteDate: '2026-12-17',
    })

    const { session, leave } = openPage(note.id)
    await session.unlock('not the password')
    expect(session.wrongPassword.value).toBe(true)
    await session.unlock(PASSWORD)
    session.text.value = `${CANARY}\n- [ ] more ${CANARY}`
    await session.flush()
    session.text.value = `${CANARY} again`
    await session.lock()
    queueUploads()
    await recordRefusal(note.id)

    // the text really went through the real cipher into the stored note
    const stored = (await repo.listNotes())[0]
    expect(stored.body).toMatch(/^\{"v":1,/)
    expect(stored.bodyRev).not.toBe(note.bodyRev)

    const { checked, leaking } = tablesHoldingSecret(repo.database)
    expect(checked).toEqual(expect.arrayContaining(['notes', 'ps_crud', 'sync_rejections']))
    expect(leaking).toEqual([])
    expect(storageHoldingSecret()).toEqual([])
    expect(holdsSecret(JSON.stringify(pinia.state.value))).toBe(false)
    expect(logged.lines.filter(holdsSecret)).toEqual([])
    expect(session.text.value).toBe('')
    leave()
  }, 30_000)

  // Guards the checkers above, not the app: they must be able to fail.
  it('is found by the check when a table does hold the text (the check can fail)', async () => {
    const workspace = await repo.createWorkspace({ name: 'W', color: '#000000' })
    await useNotesStore().create({
      workspaceId: workspace.id,
      clientId: null,
      projectId: null,
      type: 'normal',
      title: 'T',
      body: `${CANARY} in a normal note`,
      noteDate: '2026-12-17',
    })
    queueUploads()

    expect(tablesHoldingSecret(repo.database).leaking.sort()).toEqual(['notes', 'ps_crud'])
    expect(holdsSecret(JSON.stringify(pinia.state.value))).toBe(true)
    localStorage.setItem('x', `a ${CANARY}`)
    expect(storageHoldingSecret()).toEqual(['x'])
    createLogger('notes').warn(`typed ${CANARY}`)
    expect(logged.lines.filter(holdsSecret)).toHaveLength(1)
  })
})
