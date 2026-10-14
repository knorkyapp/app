import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { createTestSqlRepository } from '@/storage/sql/testing/testRepository'
import { decodeCompleteBackup } from '@/backup/completeBackup'
import { __setRepository } from '@/storage'
import { backupFileName } from '@/utils/backupFile'
import { DEFAULT_BACKUP_STRATEGY_ID } from '@/utils/backupStrategies'
import { useUiStore } from '@/stores/ui'
import { useBackupStore } from './backup'
import { APP_SLUG, settingKey } from '@/config/app'

// The real seam invokes Rust; here it is a fake disk so rotation and error
// handling can be driven without a Tauri shell.
const disk = new Map<string, { contents: string | Uint8Array; mtime: number }>()
let writeFails: string | null = null

// Settings normally branch on the same Tauri global we fake below, which would
// route them at the store plugin. A Map keeps the seam honest and inspectable.
const prefs = new Map<string, unknown>()
vi.mock('@/utils/settingsPersistence', () => ({
  settingsPersistence: {
    get: vi.fn(async (key: string) => prefs.get(key) ?? null),
    set: vi.fn(async (key: string, value: unknown) => {
      prefs.set(key, value)
    }),
  },
}))

vi.mock('@/utils/backupFs', () => ({
  listBackupFiles: vi.fn(async () =>
    [...disk].map(([fileName, f]) => ({ fileName, mtime: f.mtime })),
  ),
  writeBackupFile: vi.fn(async (folder: string, fileName: string, contents: string) => {
    if (writeFails) throw new Error(writeFails)
    disk.set(fileName, { contents, mtime: Date.now() })
    return `${folder}/${fileName}`
  }),
  writeBackupBytes: vi.fn(async (folder: string, fileName: string, contents: Uint8Array) => {
    if (writeFails) throw new Error(writeFails)
    disk.set(fileName, { contents, mtime: Date.now() })
    return `${folder}/${fileName}`
  }),
  deleteBackupFiles: vi.fn(async (_folder: string, fileNames: string[]) => {
    for (const n of fileNames) disk.delete(n)
    return fileNames.length
  }),
}))

const backupFs = await import('@/utils/backupFs')

/** isTauri() sniffs this global; the store refuses to write without it. */
function pretendDesktop(on: boolean): void {
  if (on) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
  else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
}

async function seedRepo() {
  // The real SQL layer, on Node's SQLite: the complete backup reads raw tables.
  const repo = createTestSqlRepository()
  const ws = await repo.createWorkspace({ name: 'W', color: '#112233' })
  const client = await repo.createClient({ workspaceId: ws.id, name: 'C', color: '#112233' })
  const project = await repo.createProject({
    workspaceId: ws.id,
    clientId: client.id,
    name: 'P',
    color: '#112233',
  })
  await repo.createTask({ projectId: project.id, title: 'T' })
  __setRepository(repo)
  return repo
}

describe('backupStore', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    prefs.clear()
    disk.clear()
    writeFails = null
    vi.clearAllMocks()
    pretendDesktop(true)
    await seedRepo()
  })

  afterEach(() => {
    pretendDesktop(false)
    __setRepository(null)
  })

  it('defaults to off, no folder, and a 30 minute interval', () => {
    const b = useBackupStore()
    expect(b.enabled).toBe(false)
    expect(b.folder).toBeNull()
    expect(b.intervalMinutes).toBe(30)
    expect(b.lastBackupAt).toBeNull()
  })

  it('defaults to the default strategy and falls back for an unknown one', async () => {
    prefs.set(settingKey('backup.format'), 'retired-format')
    const b = useBackupStore()
    await b.load()
    expect(b.strategyId).toBe(DEFAULT_BACKUP_STRATEGY_ID)
  })

  it('load() restores persisted settings and ignores an unsupported interval', async () => {
    prefs.set(settingKey('backup.enabled'), true)
    prefs.set(settingKey('backup.folder'), 'C:/backups')
    prefs.set(settingKey('backup.intervalMinutes'), 17)
    const b = useBackupStore()
    await b.load()
    expect(b.enabled).toBe(true)
    expect(b.folder).toBe('C:/backups')
    expect(b.intervalMinutes).toBe(30)
  })

  it('persists changes after load', async () => {
    const b = useBackupStore()
    await b.load()
    b.enabled = true
    b.folder = 'C:/backups'
    b.intervalMinutes = 5
    await flushPromises()
    expect(prefs.get(settingKey('backup.enabled'))).toBe(true)
    expect(prefs.get(settingKey('backup.folder'))).toBe('C:/backups')
    expect(prefs.get(settingKey('backup.intervalMinutes'))).toBe(5)
  })

  it('is inactive until it has both the desktop shell and a folder', async () => {
    const b = useBackupStore()
    await b.load()
    b.enabled = true
    expect(b.canRun).toBe(false)
    expect(b.active).toBe(false)
    b.folder = 'C:/backups'
    expect(b.active).toBe(true)
  })

  it('cannot run at all off the desktop, however it is configured', async () => {
    // desktop-ness is read when the store is created, so drop it first
    pretendDesktop(false)
    setActivePinia(createPinia())
    const b = useBackupStore()
    await b.load()
    b.enabled = true
    b.folder = 'C:/backups'
    expect(b.canRun).toBe(false)
    expect(await b.runBackup()).toBe(false)
    expect(backupFs.writeBackupBytes).not.toHaveBeenCalled()
  })

  it('runBackup writes a complete backup by default and records when', async () => {
    const now = new Date(2026, 5, 18, 11, 45, 46)
    const b = useBackupStore()
    await b.load()
    b.folder = 'C:/backups'

    expect(await b.runBackup(now)).toBe(true)
    const name = `${APP_SLUG}-backup_2026-06-18_114546.json.gz`
    expect(backupFs.writeBackupBytes).toHaveBeenCalledWith(
      'C:/backups',
      name,
      expect.any(Uint8Array),
    )
    const written = await decodeCompleteBackup(disk.get(name)!.contents as Uint8Array)
    expect(written.tables.tasks.rows).toHaveLength(1)
    expect(written.tables.workspaces.rows).toHaveLength(1)

    expect(b.lastBackupAt).toBe(now.getTime())
    expect(b.lastFile).toBe(name)
    expect(b.lastError).toBeNull()
    expect(prefs.get(settingKey('backup.lastBackupAt'))).toBe(now.getTime())
  })

  it('writes a Super Productivity file when that format is chosen, and remembers the choice', async () => {
    const now = new Date(2026, 5, 18, 11, 45, 46)
    const b = useBackupStore()
    await b.load()
    b.folder = 'C:/backups'
    b.strategyId = 'json-v1'
    await flushPromises()
    expect(prefs.get(settingKey('backup.format'))).toBe('json-v1')

    expect(await b.runBackup(now)).toBe(true)
    const name = `${APP_SLUG}-backup_2026-06-18_114546.json`
    expect(backupFs.writeBackupFile).toHaveBeenCalledWith('C:/backups', name, expect.any(String))
    const written = JSON.parse(disk.get(name)!.contents as string)
    expect(written.crossModelVersion).toBe(4.5)
    expect(written.data.project.ids).toHaveLength(1)
  })

  it('ignores the old format setting, written while there was only one format', async () => {
    prefs.set(settingKey('backup.strategyId'), 'json-v1')
    const b = useBackupStore()
    await b.load()
    expect(b.strategyId).toBe(DEFAULT_BACKUP_STRATEGY_ID)
  })

  it('does nothing without a folder', async () => {
    const b = useBackupStore()
    await b.load()
    expect(await b.runBackup()).toBe(false)
    expect(backupFs.writeBackupBytes).not.toHaveBeenCalled()
  })

  it('reports a write failure instead of throwing, and does not advance the timestamp', async () => {
    writeFails = 'disk full'
    const b = useBackupStore()
    await b.load()
    b.folder = 'C:/backups'

    expect(await b.runBackup()).toBe(false)
    expect(b.lastError).toBe('disk full')
    expect(b.lastBackupAt).toBeNull()
  })

  it('flashes the status bar when a backup is written, whoever asked for it', async () => {
    const b = useBackupStore()
    const ui = useUiStore()
    await b.load()
    b.folder = 'C:/backups'

    // the manual "Back up now" path calls runBackup directly...
    await b.runBackup(new Date(2026, 5, 18, 12, 0, 0))
    expect(ui.statusFlash).toEqual({ message: 'Backup saved', tone: 'info' })

    // ...and the scheduler reaches the very same reporting through tick()
    ui.clearStatusFlash()
    b.enabled = true
    b.intervalMinutes = 5
    expect(await b.tick(new Date(2026, 5, 18, 12, 5, 0))).toBe('saved')
    expect(ui.statusFlash).toEqual({ message: 'Backup saved', tone: 'info' })
  })

  it('flashes a failure rather than reporting a backup that never landed', async () => {
    writeFails = 'disk full'
    const b = useBackupStore()
    const ui = useUiStore()
    await b.load()
    b.folder = 'C:/backups'

    await b.runBackup()
    expect(ui.statusFlash).toEqual({ message: 'Backup failed', tone: 'error' })
  })

  it('stays quiet when there was nothing to write to', async () => {
    const b = useBackupStore()
    const ui = useUiStore()
    await b.load()

    // no folder: refusing to run is not an event worth interrupting the bar for
    expect(await b.runBackup()).toBe(false)
    expect(ui.statusFlash).toBeNull()
  })

  it('still reports success when only rotation failed — the file is on disk', async () => {
    vi.mocked(backupFs.deleteBackupFiles).mockRejectedValueOnce(new Error('locked'))
    for (let i = 0; i < 40; i++) {
      const d = new Date(2026, 0, 1, 0, i, 0)
      disk.set(backupFileName(d), { contents: '{}', mtime: d.getTime() })
    }
    const b = useBackupStore()
    const ui = useUiStore()
    await b.load()
    b.folder = 'C:/backups'

    await b.runBackup(new Date(2026, 5, 18, 12, 0, 0))
    expect(ui.statusFlash?.tone).toBe('info')
  })

  it('rotates its own old backups but leaves foreign files alone', async () => {
    const now = new Date(2026, 5, 18, 12, 0, 0)
    // 40 of our backups from one old day, plus two files we did not write
    for (let i = 0; i < 40; i++) {
      const d = new Date(2026, 0, 1, 0, i, 0)
      disk.set(backupFileName(d), { contents: '{}', mtime: d.getTime() })
    }
    disk.set(`${APP_SLUG}-backup_2026-06-18.json`, { contents: '{}', mtime: 1 })
    disk.set('my-notes.json', { contents: '{}', mtime: 1 })

    const b = useBackupStore()
    await b.load()
    b.folder = 'C:/backups'
    await b.runBackup(now)

    // 41 of ours (40 old .json + the new .json.gz) thinned to the newest 30,
    // both formats aging by the same rules. The old ones all predate the
    // 21-day daily window, so none is held back by that rule.
    const ours = [...disk.keys()].filter((n) =>
      new RegExp(`^${APP_SLUG}-backup_\\d{4}-\\d{2}-\\d{2}_\\d{6}\\.json(\\.gz)?$`).test(n),
    )
    expect(ours).toHaveLength(30)
    expect(disk.has(backupFileName(now, '.json.gz'))).toBe(true)
    expect(disk.has(`${APP_SLUG}-backup_2026-06-18.json`)).toBe(true)
    expect(disk.has('my-notes.json')).toBe(true)
  })

  it('keeps a written backup even when rotation fails', async () => {
    vi.mocked(backupFs.deleteBackupFiles).mockRejectedValueOnce(new Error('locked'))
    for (let i = 0; i < 40; i++) {
      const d = new Date(2026, 0, 1, 0, i, 0)
      disk.set(backupFileName(d), { contents: '{}', mtime: d.getTime() })
    }
    const now = new Date(2026, 5, 18, 12, 0, 0)
    const b = useBackupStore()
    await b.load()
    b.folder = 'C:/backups'

    expect(await b.runBackup(now)).toBe(true)
    expect(b.lastBackupAt).toBe(now.getTime())
    expect(disk.has(backupFileName(now, '.json.gz'))).toBe(true)
    expect(b.lastError).toContain('locked')
  })
})

describe('backup scheduling', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    prefs.clear()
    disk.clear()
    writeFails = null
    vi.clearAllMocks()
    pretendDesktop(true)
    await seedRepo()
  })

  afterEach(() => {
    pretendDesktop(false)
    __setRepository(null)
  })

  it('is never due while disabled', async () => {
    const b = useBackupStore()
    await b.load()
    b.folder = 'C:/backups'
    expect(b.isDue(Date.now())).toBe(false)
  })

  it('is due immediately when no backup has ever run', async () => {
    const b = useBackupStore()
    await b.load()
    b.enabled = true
    b.folder = 'C:/backups'
    expect(b.isDue(Date.now())).toBe(true)
  })

  it('waits out the chosen interval, then comes due', async () => {
    const start = new Date(2026, 5, 18, 12, 0, 0)
    const b = useBackupStore()
    await b.load()
    b.enabled = true
    b.folder = 'C:/backups'
    b.intervalMinutes = 30
    await b.runBackup(start)

    expect(b.isDue(start.getTime() + 29 * 60_000)).toBe(false)
    expect(b.isDue(start.getTime() + 30 * 60_000)).toBe(true)
  })

  it('shortening the interval brings the next run forward', async () => {
    const start = new Date(2026, 5, 18, 12, 0, 0)
    const b = useBackupStore()
    await b.load()
    b.enabled = true
    b.folder = 'C:/backups'
    b.intervalMinutes = 60
    await b.runBackup(start)

    expect(b.isDue(start.getTime() + 10 * 60_000)).toBe(false)
    b.intervalMinutes = 5
    expect(b.isDue(start.getTime() + 10 * 60_000)).toBe(true)
  })

  it('tick() only writes when due', async () => {
    const start = new Date(2026, 5, 18, 12, 0, 0)
    const b = useBackupStore()
    await b.load()
    b.enabled = true
    b.folder = 'C:/backups'
    b.intervalMinutes = 5

    expect(await b.tick(start)).toBe('saved')
    expect(await b.tick(new Date(start.getTime() + 60_000))).toBe('skipped')
    expect(await b.tick(new Date(start.getTime() + 5 * 60_000))).toBe('saved')
    expect(vi.mocked(backupFs.writeBackupBytes)).toHaveBeenCalledTimes(2)
  })

  it('tick() tells a quiet skip apart from a real failure', async () => {
    const b = useBackupStore()
    await b.load()
    b.enabled = true
    b.folder = 'C:/backups'

    // disabled: nothing was due, which is not the same as something breaking
    b.enabled = false
    expect(await b.tick()).toBe('skipped')

    b.enabled = true
    writeFails = 'disk full'
    expect(await b.tick()).toBe('failed')
  })
})
