import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useBackupStore } from '@/stores/backup'
import { useUiStore } from '@/stores/ui'
import { createTestSqlRepository } from '@/storage/sql/testing/testRepository'
import { __setRepository } from '@/storage'
import BackupPage from './backup.vue'
import { APP_SLUG } from '@/config/app'
import { setSwitch } from '@/components/ui/switchTesting'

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
  listBackupFiles: vi.fn(async () => []),
  writeBackupFile: vi.fn(async () => `C:/backups/${APP_SLUG}-backup.json`),
  writeBackupBytes: vi.fn(async () => `C:/backups/${APP_SLUG}-backup.json.gz`),
  deleteBackupFiles: vi.fn(async () => 0),
}))

const chosenFolder = vi.fn<() => string | null>(() => 'C:/chosen')
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(async () => chosenFolder()) }))

function pretendDesktop(on: boolean): void {
  if (on) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
  else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
}

const mountPage = () => mount(BackupPage)

describe('settings/backup page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    prefs.clear()
    vi.clearAllMocks()
    pretendDesktop(true)
    // the faked Tauri global would otherwise send getRepository() at the
    // desktop adapter, whose invoke does not exist here
    __setRepository(createTestSqlRepository())
  })

  afterEach(() => {
    pretendDesktop(false)
    __setRepository(null)
  })

  it('offers exactly the three supported intervals', () => {
    const w = mountPage()
    const options = w.find('[data-test="backup-interval"]').findAll('option')
    expect(options.map((o) => o.attributes('value'))).toEqual(['5', '30', '60'])
    expect(options.map((o) => o.text())).toEqual(['5 minutes', '30 minutes', '1 hour'])
  })

  it('binds the toggle and the interval to the store', async () => {
    const w = mountPage()
    const backup = useBackupStore()

    await setSwitch(w.get('[data-test="backup-enabled"]'), true)
    expect(backup.enabled).toBe(true)

    await w.find('[data-test="backup-interval"]').setValue('5')
    expect(backup.intervalMinutes).toBe(5)
  })

  it('says no folder is chosen until one is picked', async () => {
    const w = mountPage()
    expect(w.find('[data-test="backup-folder-path"]').text()).toBe('No folder chosen yet')

    await w.find('[data-test="backup-choose-folder"]').trigger('click')
    await vi.waitFor(() => {
      expect(w.find('[data-test="backup-folder-path"]').text()).toBe('C:/chosen')
    })
    expect(useBackupStore().folder).toBe('C:/chosen')
  })

  it('leaves the folder alone when the picker is cancelled', async () => {
    chosenFolder.mockReturnValueOnce(null)
    const w = mountPage()
    await w.find('[data-test="backup-choose-folder"]').trigger('click')
    await vi.waitFor(() => expect(useBackupStore().folder).toBeNull())
  })

  it('disables "back up now" until a folder is set', async () => {
    const w = mountPage()
    const button = w.find('[data-test="backup-now"]')
    expect(button.attributes('disabled')).toBeDefined()

    useBackupStore().folder = 'C:/backups'
    await w.vm.$nextTick()
    expect(w.find('[data-test="backup-now"]').attributes('disabled')).toBeUndefined()
  })

  it('runs a backup on demand', async () => {
    const w = mountPage()
    const backup = useBackupStore()
    backup.folder = 'C:/backups'
    const spy = vi.spyOn(backup, 'runBackup').mockResolvedValue(true)

    await w.vm.$nextTick()
    await w.find('[data-test="backup-now"]').trigger('click')
    expect(spy).toHaveBeenCalled()
  })

  it('flashes the status bar when the button actually writes a backup', async () => {
    const w = mountPage()
    const backup = useBackupStore()
    const ui = useUiStore()
    backup.folder = 'C:/backups'
    await w.vm.$nextTick()
    expect(ui.statusFlash).toBeNull()

    // not stubbed: the click has to reach runBackup for the flash to be raised
    await w.find('[data-test="backup-now"]').trigger('click')
    await vi.waitFor(() => {
      expect(ui.statusFlash).toEqual({ message: 'Backup saved', tone: 'info' })
    })
  })

  it('reports never having run, then the time of the last run', async () => {
    const w = mountPage()
    expect(w.find('[data-test="backup-status"]').text()).toContain('never')
    expect(w.find('[data-test="backup-status"]').classes()).toContain('none')

    const backup = useBackupStore()
    backup.lastBackupAt = new Date(2026, 5, 18, 11, 45, 0).getTime()
    backup.lastFile = `${APP_SLUG}-backup_2026-06-18_114500.json`
    await w.vm.$nextTick()

    const text = w.find('[data-test="backup-status"]').text()
    expect(text).toContain('2026-06-18')
    expect(text).toContain(`${APP_SLUG}-backup_2026-06-18_114500.json`)
    expect(w.find('[data-test="backup-status"]').classes()).toContain('good')
  })

  it('surfaces a failure', async () => {
    const w = mountPage()
    expect(w.find('[data-test="backup-error"]').exists()).toBe(false)

    useBackupStore().lastError = 'disk full'
    await w.vm.$nextTick()
    expect(w.find('[data-test="backup-error"]').text()).toContain('disk full')
    expect(w.find('[data-test="backup-status"]').classes()).toContain('bad')
  })

  it('hides the desktop-only controls on web', () => {
    pretendDesktop(false)
    setActivePinia(createPinia())
    const w = mountPage()
    expect(w.find('[data-test="backup-choose-folder"]').exists()).toBe(false)
    expect(w.find('[data-test="backup-folder-path"]').exists()).toBe(false)
    expect(w.find('[data-test="backup-enabled"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-test="backup-now"]').attributes('disabled')).toBeDefined()
  })
})
