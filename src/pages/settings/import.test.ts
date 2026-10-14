import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'

// The import itself is tested in superProductivityImport.test.ts; here it only
// reports progress and then waits until the test lets it finish.
let finish: () => void = () => {}
vi.mock('@/utils/superProductivityImport', () => ({
  importSuperProductivity: vi.fn(
    async (
      _repo: unknown,
      _raw: unknown,
      _ws: string,
      _resolve: unknown,
      onProgress?: (done: number, total: number) => void,
    ) => {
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

import ImportSettings from './import.vue'

describe('Settings › Import', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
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
