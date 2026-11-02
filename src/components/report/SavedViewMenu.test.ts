import { describe, it, expect, beforeEach, vi, type MockInstance, afterEach } from 'vitest'
import { flushPromises, type VueWrapper, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useSavedViewsStore } from '@/stores/savedViews'
import { useViewStore } from '@/stores/view'
import { useToastsStore } from '@/stores/toasts'
import type { EntryQuery, ReportMode } from '@/domain/types'
import SavedViewMenu from './SavedViewMenu.vue'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

const baseQuery: EntryQuery = {
  from: '2026-08-01T00:00:00.000Z',
  to: '2026-09-01T00:00:00.000Z',
}

async function seedTwoViews() {
  const repo = await getRepository()
  await repo.createSavedView({
    workspaceId: 'w1',
    name: 'August retainer',
    query: baseQuery,
    groupBy: ['client'],
    mode: 'overview',
  })
  await repo.createSavedView({
    workspaceId: 'w1',
    name: 'This week',
    query: baseQuery,
    groupBy: ['client'],
    mode: 'overview',
  })
}

/**
 * The menu is a switcher: its list, the save box and the per-view controls all
 * live behind the trigger, so every test that touches them opens it first.
 */
async function openMenu(wrapper: VueWrapper) {
  await wrapper.find('[data-test="views-toggle"]').trigger('click')
  return wrapper
}

type SavedViewsStore = ReturnType<typeof useSavedViewsStore>
let createSpy: MockInstance<SavedViewsStore['create']>
let removeSpy: MockInstance<SavedViewsStore['remove']>

async function mountSavedViewMenu(
  overrides: { query?: Partial<EntryQuery>; mode?: ReportMode } = {},
) {
  setActivePinia(createPinia())
  __setRepository(createMemoryAdapter())
  await seedTwoViews()

  // a resolvable workspace so `save` doesn't have to fall back to creating one
  useViewStore().selectWorkspace('w1')

  const store = useSavedViewsStore()
  await store.load()
  createSpy = vi.spyOn(store, 'create')
  removeSpy = vi.spyOn(store, 'remove')

  const wrapper = mountAttached(SavedViewMenu, {
    props: {
      query: { ...baseQuery, ...overrides.query },
      dimensions: ['client'],
      mode: overrides.mode ?? 'overview',
    },
  })
  await flushPromises()
  await openMenu(wrapper)
  return wrapper
}

describe('SavedViewMenu', () => {
  beforeEach(() => {
    __setRepository(null)
  })

  it('lists the stored views', async () => {
    const wrapper = await mountSavedViewMenu()
    expect(wrapper.findAll('[data-test="saved-view"]')).toHaveLength(2)
  })

  it('emits apply with the whole view so the page can write it into the URL', async () => {
    const wrapper = await mountSavedViewMenu()
    await wrapper.find('[data-test="saved-view"]').trigger('click')
    expect(wrapper.emitted('apply')?.[0]?.[0]).toMatchObject({ name: 'August retainer' })
  })

  it('saves the current query under a new name', async () => {
    const wrapper = await mountSavedViewMenu({ query: { clientIds: ['c1'] } })
    await wrapper.find('[data-test="view-name"]').setValue('Acme only')
    await wrapper.find('[data-test="view-save"]').trigger('click')
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Acme only',
        query: expect.objectContaining({ clientIds: ['c1'] }),
      }),
    )
  })

  // Disabled rather than silently ignored: a button that looks live and does
  // nothing is the worse of the two failures.
  it('refuses to save an empty name, and says so by disabling the button', async () => {
    const wrapper = await mountSavedViewMenu()
    expect(wrapper.find('[data-test="view-save"]').attributes('disabled')).toBeDefined()

    await wrapper.find('[data-test="view-name"]').setValue('   ')
    await wrapper.find('[data-test="view-save"]').trigger('click')
    expect(createSpy).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="view-save"]').attributes('disabled')).toBeDefined()

    await wrapper.find('[data-test="view-name"]').setValue('Real name')
    expect(wrapper.find('[data-test="view-save"]').attributes('disabled')).toBeUndefined()
  })

  it('confirms before deleting a view', async () => {
    const wrapper = await mountSavedViewMenu()
    await wrapper.find('[data-test="view-delete"]').trigger('click')
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(true)
    expect(removeSpy).not.toHaveBeenCalled()
  })

  it('deletes only after the confirm dialog is accepted', async () => {
    const wrapper = await mountSavedViewMenu()
    await wrapper.find('[data-test="view-delete"]').trigger('click')
    await wrapper.find('[data-test="confirm-ok"]').trigger('click')
    expect(removeSpy).toHaveBeenCalled()
  })

  // The menu's dismiss backdrop covers the whole viewport. Left up under the
  // confirmation it catches the click meant for "Delete", closing the menu and
  // swallowing the press — the action then needs a second click to land.
  it('drops its dismiss backdrop while the confirmation is up', async () => {
    const wrapper = await mountSavedViewMenu()
    expect(wrapper.find('[data-test="views-backdrop"]').exists()).toBe(true)

    await wrapper.find('[data-test="view-delete"]').trigger('click')
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="views-backdrop"]').exists()).toBe(false)

    await wrapper.find('[data-test="confirm-cancel"]').trigger('click')
    expect(wrapper.find('[data-test="views-backdrop"]').exists()).toBe(true)
  })

  it('cancelling the delete confirmation leaves the view in place', async () => {
    const wrapper = await mountSavedViewMenu()
    await wrapper.find('[data-test="view-delete"]').trigger('click')
    await wrapper.find('[data-test="confirm-cancel"]').trigger('click')
    expect(removeSpy).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(false)
  })

  it('renames a view', async () => {
    const wrapper = await mountSavedViewMenu()
    const updateSpy = vi.spyOn(useSavedViewsStore(), 'update')
    await wrapper.find('[data-test="view-rename-start"]').trigger('click')
    await wrapper.find('[data-test="view-rename-input"]').setValue('Renamed')
    await wrapper.find('[data-test="view-rename-save"]').trigger('click')
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Renamed' }),
      expect.objectContaining({ name: 'August retainer' }),
    )
  })

  it('toasts when saving a view fails, instead of failing silently', async () => {
    const wrapper = await mountSavedViewMenu()
    const repo = await getRepository()
    vi.spyOn(repo, 'createSavedView').mockRejectedValue(new Error('disk full'))
    const toastSpy = vi.spyOn(useToastsStore(), 'show')

    await wrapper.find('[data-test="view-name"]').setValue('Acme only')
    await wrapper.find('[data-test="view-save"]').trigger('click')
    await flushPromises()

    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('disk full') }),
    )
  })

  it('toasts when deleting a view fails, instead of failing silently', async () => {
    const wrapper = await mountSavedViewMenu()
    const repo = await getRepository()
    vi.spyOn(repo, 'deleteSavedView').mockRejectedValue(new Error('locked'))
    const toastSpy = vi.spyOn(useToastsStore(), 'show')

    await wrapper.find('[data-test="view-delete"]').trigger('click')
    await wrapper.find('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()

    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('locked') }),
    )
  })

  it('toasts when renaming a view fails, instead of failing silently', async () => {
    const wrapper = await mountSavedViewMenu()
    const repo = await getRepository()
    vi.spyOn(repo, 'updateSavedView').mockRejectedValue(new Error('read only'))
    const toastSpy = vi.spyOn(useToastsStore(), 'show')

    await wrapper.find('[data-test="view-rename-start"]').trigger('click')
    await wrapper.find('[data-test="view-rename-input"]').setValue('Renamed')
    await wrapper.find('[data-test="view-rename-save"]').trigger('click')
    await flushPromises()

    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('read only') }),
    )
  })

  it('toasts when there is no workspace to save into, instead of doing nothing', async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    // no workspace selected and none created — currentWorkspaceId() resolves to ''
    await useSavedViewsStore().load()
    const toastSpy = vi.spyOn(useToastsStore(), 'show')

    const wrapper = mountAttached(SavedViewMenu, {
      props: { query: baseQuery, dimensions: ['client'], mode: 'overview' },
    })
    await flushPromises()
    await openMenu(wrapper)
    await wrapper.find('[data-test="view-name"]').setValue('Acme only')
    await wrapper.find('[data-test="view-save"]').trigger('click')

    expect(toastSpy).toHaveBeenCalled()
  })

  it('saves the mode alongside the query, so the view opens the way it was saved', async () => {
    const wrapper = await mountSavedViewMenu({ mode: 'detailed' })
    await wrapper.find('[data-test="view-name"]').setValue('Detailed August')
    await wrapper.find('[data-test="view-save"]').trigger('click')
    expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({ mode: 'detailed' }))
  })

  // Views hang under a workspace everywhere they are shown, so the menu must
  // not pool another workspace's views into the current one's list.
  it('lists only the views of the selected workspace', async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    await seedTwoViews()
    const repo = await getRepository()
    await repo.createSavedView({
      workspaceId: 'w2',
      name: 'Other workspace',
      query: baseQuery,
      groupBy: ['client'],
      mode: 'overview',
    })
    useViewStore().selectWorkspace('w1')
    await useSavedViewsStore().load()

    const wrapper = mountAttached(SavedViewMenu, {
      props: { query: baseQuery, dimensions: ['client'], mode: 'overview' },
    })
    await flushPromises()
    await openMenu(wrapper)

    expect(wrapper.findAll('[data-test="saved-view"]')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('Other workspace')
  })

  // Derived from the state on screen rather than from what was last clicked,
  // so it survives a reload or a shared link.
  it('names the view the report currently matches on the trigger', async () => {
    const wrapper = await mountSavedViewMenu()
    expect(wrapper.find('[data-test="views-toggle"]').text()).toContain('August retainer')
  })

  it('falls back to the generic label when the report matches no saved view', async () => {
    const wrapper = await mountSavedViewMenu({ query: { clientIds: ['unsaved'] } })
    const label = wrapper.find('[data-test="views-toggle"]').text()
    expect(label).toContain('Saved views')
    expect(label).not.toContain('August retainer')
  })

  it('closes after applying a view, so the report is visible again', async () => {
    const wrapper = await mountSavedViewMenu()
    await wrapper.find('[data-test="saved-view"]').trigger('click')
    expect(wrapper.find('[data-test="views-dropdown"]').exists()).toBe(false)
  })

  it('closes on Escape', async () => {
    const wrapper = await mountSavedViewMenu()
    await wrapper.trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[data-test="views-dropdown"]').exists()).toBe(false)
  })

  // One keypress, one layer: Escape while renaming must not also dismiss the
  // menu the rename is happening inside.
  it('Escape leaves a rename before it leaves the menu', async () => {
    const wrapper = await mountSavedViewMenu()
    await wrapper.find('[data-test="view-rename-start"]').trigger('click')
    await wrapper.trigger('keydown', { key: 'Escape' })

    expect(wrapper.find('[data-test="view-rename-input"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="views-dropdown"]').exists()).toBe(true)
  })

  it('abandons a rename without writing it', async () => {
    const wrapper = await mountSavedViewMenu()
    const updateSpy = vi.spyOn(useSavedViewsStore(), 'update')
    await wrapper.find('[data-test="view-rename-start"]').trigger('click')
    await wrapper.find('[data-test="view-rename-input"]').setValue('Never saved')
    await wrapper.find('[data-test="view-rename-cancel"]').trigger('click')

    expect(updateSpy).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="saved-view"]').text()).toBe('August retainer')
  })

  it('shows the empty state when there are no saved views', async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    useViewStore().selectWorkspace('w1')
    await useSavedViewsStore().load()
    const wrapper = mountAttached(SavedViewMenu, {
      props: { query: baseQuery, dimensions: ['client'], mode: 'overview' },
    })
    await flushPromises()
    await openMenu(wrapper)
    expect(wrapper.text()).toContain('No saved views yet.')
    expect(wrapper.findAll('[data-test="saved-view"]')).toHaveLength(0)
  })
})
