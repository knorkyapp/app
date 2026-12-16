import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'

// The import itself is tested in superProductivityImport.test.ts; here it only
// reports progress and then waits until the test lets it finish.
let finish: () => void = () => {}
// what the import would add, shown to the page's check before it writes
let wouldAdd: ImportPreview | null = null
vi.mock('@/utils/superProductivityImport', () => ({
  importSuperProductivity: vi.fn(
    async (
      _repo: unknown,
      _raw: unknown,
      _ws: string,
      _resolve: unknown,
      onProgress?: (done: number, total: number) => void,
      beforeWrite?: (preview: ImportPreview) => Promise<void>,
    ) => {
      if (wouldAdd) await beforeWrite?.(wouldAdd)
      onProgress?.(0, 10)
      onProgress?.(3, 10)
      await new Promise<void>((r) => (finish = r))
      return { clients: 0, projects: 0, tasks: 0, entries: 0, links: 0, linksSkipped: 1 }
    },
  ),
}))
vi.mock('@/utils/issueLinkResolver', () => ({ createIssueLinkResolver: () => async () => null }))
vi.mock('@/integrations/issues/linearProvider', () => ({ createLinearProvider: () => ({}) }))
vi.mock('@/integrations/issues/githubProvider', () => ({ createGithubProvider: () => ({}) }))

import { i18n } from '@/i18n'
import ImportSettings from './import.vue'
import type { ImportPreview } from '@/utils/importPreview'
import { readOnlyWorld } from '@/capabilities/testing/readOnlyWorld'
import { usePlanStore } from '@/stores/plan'
import { useViewStore } from '@/stores/view'

describe('Settings › Import', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    wouldAdd = null
  })

  it('shows how far an import has got while it runs', async () => {
    const wrapper = mount(ImportSettings)
    const input = wrapper.find('[data-test="import-file"]')
    const file = new File(['{}'], 'backup.json', { type: 'application/json' })
    Object.defineProperty(input.element, 'files', { value: [file] })

    await input.trigger('change')
    await flushPromises()

    const bar = wrapper.find('[data-test="import-progress"]')
    expect(bar.attributes('value')).toBe('3')
    expect(bar.attributes('max')).toBe('10')
    expect(wrapper.find('[data-test="import-progress-count"]').text()).toBe('3 of 10')

    finish()
    await flushPromises()
    expect(wrapper.find('[data-test="import-overlay"]').exists()).toBe(false)
  })

  it.each([
    ['en', 'The start and end of each entry are estimates'],
    ['de', 'Beginn und Ende der einzelnen Einträge sind geschätzt'],
  ] as const)('says before an import that the clock times are estimates (%s)', (locale, text) => {
    i18n.global.locale.value = locale
    try {
      const hint = mount(ImportSettings).find('[data-test="import-times-hint"]')
      expect(hint.text()).toContain(text)
    } finally {
      i18n.global.locale.value = 'en'
    }
  })

  it('asks no plan before importing when nothing is limited', async () => {
    const { importSuperProductivity } = await import('@/utils/superProductivityImport')
    const imported = vi.mocked(importSuperProductivity)
    imported.mockClear()
    const wrapper = mount(ImportSettings)
    const input = wrapper.find('[data-test="import-file"]')
    const file = new File(['{}'], 'backup.json', { type: 'application/json' })
    Object.defineProperty(input.element, 'files', { value: [file] })

    await input.trigger('change')
    await flushPromises()

    expect(imported).toHaveBeenCalledOnce()
    expect(imported.mock.calls[0][5]).toBeUndefined() // no preview, no re-read
    finish()
    await flushPromises()
  })

  it('imports nothing past the plan, and shows the upgrade window instead of an error', async () => {
    const { older, applyPlan } = await readOnlyWorld()
    await applyPlan()
    useViewStore().selectedWorkspaceId = older.id
    wouldAdd = {
      workspaceId: older.id,
      newClients: 1,
      newProjects: 6,
      newTasks: 0,
      existingClientIds: [],
      existingProjectIds: [],
    }
    const wrapper = mount(ImportSettings)
    const input = wrapper.find('[data-test="import-file"]')
    const file = new File(['{}'], 'backup.json', { type: 'application/json' })
    Object.defineProperty(input.element, 'files', { value: [file] })

    await input.trigger('change')
    await flushPromises()

    expect(usePlanStore().upgradeFor).toBe('project')
    expect(wrapper.find('[data-test="import-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="import-overlay"]').exists()).toBe(false)
  })

  describe('pointing to the backup page', () => {
    const setDesktop = (on: boolean) => {
      const w = window as unknown as Record<string, unknown>
      if (on) w.__TAURI_INTERNALS__ = {}
      else delete w.__TAURI_INTERNALS__
    }
    const mountPage = () =>
      mount(ImportSettings, { global: { stubs: { RouterLink: RouterLinkStub } } })
    afterEach(() => setDesktop(false))

    it('links to Backup & restore on desktop, for someone after their own data', () => {
      setDesktop(true)
      const note = mountPage().find('[data-test="import-own-backup"]')
      expect(note.text()).toContain('Want your own data back?')
      const link = note.findComponent(RouterLinkStub)
      expect(link.props('to')).toBe('/settings/backup')
      expect(link.text()).toBe('Backup & restore')
    })

    it('leaves the link out on the web, which has no backup page', () => {
      setDesktop(false)
      expect(mountPage().find('[data-test="import-own-backup"]').exists()).toBe(false)
    })
  })
})
