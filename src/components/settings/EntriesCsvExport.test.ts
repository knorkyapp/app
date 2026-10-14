import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository } from '@/storage'
import { createTestSqlRepository } from '@/storage/sql/testing/testRepository'
import { useUiStore } from '@/stores/ui'
import { APP_SLUG } from '@/config/app'
import { i18n } from '@/i18n'
import EntriesCsvExport from './EntriesCsvExport.vue'

const save = vi.hoisted(() => ({
  fn: vi.fn<(text: string, name: string) => Promise<boolean>>(async () => true),
}))
vi.mock('@/utils/saveTextFile', () => ({ saveTextFile: save.fn }))

describe('exporting time entries as CSV', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    save.fn.mockClear()
    const repo = createTestSqlRepository()
    __setRepository(repo)
    const ws = await repo.createWorkspace({ name: 'W', color: '#112233' })
    const p = await repo.createProject({ workspaceId: ws.id, name: 'Site', color: '#112233' })
    const t = await repo.createTask({ projectId: p.id, title: 'Build' })
    await repo.createEntry({
      taskId: t.id,
      startTime: '2025-01-01T09:00:00.000Z',
      endTime: '2025-01-01T10:00:00.000Z',
      note: 'Header',
    })
  })
  afterEach(() => __setRepository(null))

  it('saves every finished entry under a dated name and says so', async () => {
    const wrapper = mount(EntriesCsvExport)
    await wrapper.find('[data-test="export-csv"]').trigger('click')
    await flushPromises()

    expect(save.fn).toHaveBeenCalledOnce()
    const [text, name] = save.fn.mock.calls[0]
    expect(name).toMatch(new RegExp(`^${APP_SLUG}-time-entries_\\d{4}-\\d{2}-\\d{2}\\.csv$`))
    expect(text.split('\r\n')).toHaveLength(2)
    expect(text).toContain(',Site,Build,Header,Yes,')
    expect(useUiStore().statusFlash?.message).toBe(i18n.global.t('settings.exportCsvSaved'))
  })

  it('shows why an export failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    save.fn.mockRejectedValueOnce(new Error('disk full'))
    const wrapper = mount(EntriesCsvExport)
    await wrapper.find('[data-test="export-csv"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="export-csv-error"]').text()).toContain('disk full')
  })
})
