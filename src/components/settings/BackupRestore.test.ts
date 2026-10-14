import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { __setRepository } from '@/storage'
import {
  createTestSqlRepository,
  type TestSqlRepository,
} from '@/storage/sql/testing/testRepository'
import {
  buildCompleteBackup,
  decodeCompleteBackup,
  encodeCompleteBackup,
} from '@/backup/completeBackup'
import { useAccountStore } from '@/stores/account'
import { useBackupStore } from '@/stores/backup'
import { i18n } from '@/i18n'
import BackupRestore from './BackupRestore.vue'

// A restore end to end: a real backup file, the real SQL layer on Node's
// SQLite, and only the disk faked.

const written = vi.hoisted(() => ({ files: [] as { name: string; bytes: Uint8Array }[], fail: '' }))
vi.mock('@/utils/backupFs', () => ({
  listBackupFiles: vi.fn(async () => []),
  writeBackupFile: vi.fn(async () => 'C:/b/x.json'),
  writeBackupBytes: vi.fn(async (_folder: string, name: string, bytes: Uint8Array) => {
    if (written.fail) throw new Error(written.fail)
    written.files.push({ name, bytes })
    return `C:/b/${name}`
  }),
  deleteBackupFiles: vi.fn(async () => 0),
}))
vi.mock('@/utils/settingsPersistence', () => ({
  settingsPersistence: { get: vi.fn(async () => null), set: vi.fn(async () => {}) },
}))

const t = (key: string) => i18n.global.t(key)

let repo: TestSqlRepository
let pinia: Pinia
let reload: ReturnType<typeof vi.fn>

async function clientNames(): Promise<string[]> {
  return (await repo.listAllClients()).map((c) => c.name).sort()
}

/** A complete backup of the database as it is now, as file bytes. */
async function backupFile(): Promise<Uint8Array> {
  return encodeCompleteBackup(
    buildCompleteBackup(await repo.dumpTables(), new Date('2026-03-01T12:00:00Z')),
  )
}

/** What the file picker hands over: only the parts the restore reads. */
const fileOf = (bytes: Uint8Array, name = 'backup.json.gz') =>
  ({ name, arrayBuffer: async () => bytes.slice().buffer }) as unknown as File

async function choose(wrapper: VueWrapper, file: File): Promise<void> {
  const input = wrapper.find('[data-test="restore-file"]')
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
  await input.trigger('change')
  // Unpacking runs on streams, which settle over several macrotasks.
  await vi.waitFor(() => {
    if (wrapper.find('[data-test="restore-choose"]').text() === t('settings.restoreReading')) {
      throw new Error('still reading')
    }
  })
  await flushPromises()
}

function pretendDesktop(on: boolean): void {
  if (on) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
  else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
}

describe('restoring a backup', () => {
  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    written.files = []
    written.fail = ''
    repo = createTestSqlRepository()
    __setRepository(repo)
    const ws = await repo.createWorkspace({ name: 'W', color: '#112233' })
    await repo.createClient({ workspaceId: ws.id, name: 'Before', color: '#112233' })
    reload = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } })
  })

  afterEach(() => {
    pretendDesktop(false)
    __setRepository(null)
  })

  const mountIt = () => mount(BackupRestore, { global: { plugins: [pinia] } })

  it('shows what the backup holds, then replaces all data with it and reloads', async () => {
    const file = fileOf(await backupFile())
    const ws = (await repo.listWorkspaces())[0]
    await repo.createClient({ workspaceId: ws.id, name: 'After', color: '#112233' })
    const wrapper = mountIt()

    await choose(wrapper, file)
    expect(wrapper.find('[data-test="restore-summary"]').text()).toContain('1')
    expect(await clientNames()).toEqual(['After', 'Before']) // nothing yet

    await wrapper.find('[data-test="restore-confirm"]').trigger('click')
    await flushPromises()

    expect(await clientNames()).toEqual(['Before'])
    expect(reload).toHaveBeenCalledOnce()
  })

  it('saves the current data as a complete backup first when a folder is set', async () => {
    const file = fileOf(await backupFile())
    const ws = (await repo.listWorkspaces())[0]
    await repo.createClient({ workspaceId: ws.id, name: 'After', color: '#112233' })
    pretendDesktop(true)
    const wrapper = mountIt()
    const backup = useBackupStore()
    backup.folder = 'C:/b'
    backup.strategyId = 'json-v1' // the chosen format does not matter for this one

    await choose(wrapper, file)
    expect(wrapper.find('[data-test="restore-warning"]').text()).toBe(
      t('settings.restoreWarningWithBackup'),
    )
    await wrapper.find('[data-test="restore-confirm"]').trigger('click')
    await vi.waitFor(() => expect(reload).toHaveBeenCalled())

    expect(written.files).toHaveLength(1)
    expect(written.files[0].name.endsWith('.json.gz')).toBe(true)
    const safety = await decodeCompleteBackup(written.files[0].bytes)
    expect(safety.tables.clients.rows).toHaveLength(2) // Before and After
    expect(await clientNames()).toEqual(['Before'])
  })

  it('restores nothing when the backup of the current data fails', async () => {
    const file = fileOf(await backupFile())
    const ws = (await repo.listWorkspaces())[0]
    await repo.createClient({ workspaceId: ws.id, name: 'After', color: '#112233' })
    pretendDesktop(true)
    const wrapper = mountIt()
    useBackupStore().folder = 'C:/b'
    written.fail = 'disk full'
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await choose(wrapper, file)
    await wrapper.find('[data-test="restore-confirm"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-test="restore-error"]').exists()).toBe(true))

    expect(await clientNames()).toEqual(['After', 'Before'])
    expect(wrapper.find('[data-test="restore-error"]').text()).toContain('disk full')
    expect(reload).not.toHaveBeenCalled()
  })

  it('warns that nothing is saved first when no folder is set', async () => {
    const wrapper = mountIt()
    await choose(wrapper, fileOf(await backupFile()))
    expect(wrapper.find('[data-test="restore-warning"]').text()).toBe(
      t('settings.restoreWarningNoBackup'),
    )
  })

  it('changes nothing when cancelled', async () => {
    const file = fileOf(await backupFile())
    const ws = (await repo.listWorkspaces())[0]
    await repo.createClient({ workspaceId: ws.id, name: 'After', color: '#112233' })
    const wrapper = mountIt()

    await choose(wrapper, file)
    await wrapper.find('[data-test="restore-cancel"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="restore-confirm-panel"]').exists()).toBe(false)
    expect(await clientNames()).toEqual(['After', 'Before'])
  })

  it('refuses while signed in, and says why', async () => {
    const file = fileOf(await backupFile())
    const wrapper = mountIt()
    useAccountStore().account = { subject: 'user-1' } as never
    await flushPromises()

    expect(wrapper.find('[data-test="restore-choose"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="restore-signed-in"]').text()).toBe(
      t('settings.restoreSyncActive'),
    )

    // Even if a file gets through, the restore itself refuses.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await choose(wrapper, file)
    await wrapper.find('[data-test="restore-confirm"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="restore-error"]').text()).toBe(t('settings.restoreSyncActive'))
    expect(reload).not.toHaveBeenCalled()
  })

  it('points a Super Productivity backup to the importer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const wrapper = mountIt()
    const sp = new TextEncoder().encode(JSON.stringify({ crossModelVersion: 4.5, data: {} }))
    await choose(wrapper, fileOf(sp, 'sp.json'))
    expect(wrapper.find('[data-test="restore-error"]').text()).toBe(
      t('settings.restoreSuperProductivity'),
    )
    expect(wrapper.find('[data-test="restore-confirm-panel"]').exists()).toBe(false)
  })

  it('says a damaged file is damaged and changes nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const bytes = await backupFile()
    const wrapper = mountIt()
    await choose(wrapper, fileOf(bytes.slice(0, 20)))
    expect(wrapper.find('[data-test="restore-error"]').text()).toBe(t('settings.restoreDamaged'))
    expect(await clientNames()).toEqual(['Before'])
  })
})
