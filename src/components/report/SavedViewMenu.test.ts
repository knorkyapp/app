import { describe, it, expect, beforeEach, vi, type MockInstance, afterEach } from 'vitest'
import { flushPromises, type VueWrapper, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached, pressEscape, settle } from '@/components/ui/dialogTesting'
import { page } from '@/components/ui/menuTesting'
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
  await settle()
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
    await mountSavedViewMenu()
    expect(page().findAll('[data-test="saved-view"]')).toHaveLength(2)
  })

  it('emits apply with the whole view so the page can write it into the URL', async () => {
    const wrapper = await mountSavedViewMenu()
    await page().find('[data-test="saved-view"]').trigger('click')
    expect(wrapper.emitted('apply')?.[0]?.[0]).toMatchObject({ name: 'August retainer' })
  })

  it('saves the current query under a new name', async () => {
    await mountSavedViewMenu({ query: { clientIds: ['c1'] } })
    await page().find('[data-test="view-name"]').setValue('Acme only')
    await page().find('[data-test="view-save"]').trigger('click')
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
    await mountSavedViewMenu()
    expect(page().find('[data-test="view-save"]').attributes('disabled')).toBeDefined()

    await page().find('[data-test="view-name"]').setValue('   ')
    await page().find('[data-test="view-save"]').trigger('click')
    expect(createSpy).not.toHaveBeenCalled()
    expect(page().find('[data-test="view-save"]').attributes('disabled')).toBeDefined()

    await page().find('[data-test="view-name"]').setValue('Real name')
    expect(page().find('[data-test="view-save"]').attributes('disabled')).toBeUndefined()
  })

  it('confirms before deleting a view', async () => {
    await mountSavedViewMenu()
    await page().find('[data-test="view-delete"]').trigger('click')
    expect(page().find('[data-test="confirm-dialog"]').exists()).toBe(true)
    expect(removeSpy).not.toHaveBeenCalled()
  })

  it('deletes only after the confirm dialog is accepted', async () => {
    await mountSavedViewMenu()
    await page().find('[data-test="view-delete"]').trigger('click')
    await page().find('[data-test="confirm-ok"]').trigger('click')
    expect(removeSpy).toHaveBeenCalled()
  })

  // The menu's dismiss backdrop covers the whole viewport. Left up under the
  // confirmation it catches the click meant for "Delete", closing the menu and
  // swallowing the press — the action then needs a second click to land.
  it('stays open behind the delete question, and a press in it does not close the menu', async () => {
    const wrapper = await mountSavedViewMenu()
    await page().find('[data-test="view-delete"]').trigger('click')
    await settle()
    const ok = page().get('[data-test="confirm-cancel"]')
    ok.element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    await ok.trigger('click')
    await settle()
    expect(page().find('[data-test="confirm-dialog"]').exists()).toBe(false)
    expect(page().find('[data-test="views-dropdown"]').exists()).toBe(true)
    expect(wrapper.exists()).toBe(true)
  })

  it('puts the cursor in the new view’s name as it opens', async () => {
    await mountSavedViewMenu()
    expect(document.activeElement).toBe(page().get('[data-test="view-name"]').element)
  })

  it('cancelling the delete confirmation leaves the view in place', async () => {
    await mountSavedViewMenu()
    await page().find('[data-test="view-delete"]').trigger('click')
    await page().find('[data-test="confirm-cancel"]').trigger('click')
    expect(removeSpy).not.toHaveBeenCalled()
    expect(page().find('[data-test="confirm-dialog"]').exists()).toBe(false)
  })

  it('selects the name once as the rename opens, not again on every keystroke', async () => {
    await mountSavedViewMenu()
    await page().find('[data-test="view-rename-start"]').trigger('click')
    await settle()
    const field = page().get('[data-test="view-rename-input"]')
    const input = field.element as HTMLInputElement
    // opened: the whole name selected, ready to type over
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length])
    // a keystroke: the cursor after it, nothing selected
    await field.setValue('R')
    await settle()
    await field.setValue('Re')
    await settle()
    expect(input.value).toBe('Re')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2])
  })

  it('Escape answers the delete question first, and leaves the menu open', async () => {
    await mountSavedViewMenu()
    await page().find('[data-test="view-delete"]').trigger('click')
    await settle()
    pressEscape(document.activeElement!)
    await settle()
    expect(page().find('[data-test="confirm-dialog"]').exists()).toBe(false)
    expect(page().find('[data-test="views-dropdown"]').exists()).toBe(true)
    expect(removeSpy).not.toHaveBeenCalled()
  })

  it('puts the focus back in the menu once the delete question is answered', async () => {
    await mountSavedViewMenu()
    await page().findAll('[data-test="view-delete"]')[1].trigger('click')
    await settle()
    await page().get('[data-test="confirm-cancel"]').trigger('click')
    await settle()
    // cancelled: back on the delete button that asked
    expect(document.activeElement).toBe(page().findAll('[data-test="view-delete"]')[1].element)

    await page().findAll('[data-test="view-delete"]')[1].trigger('click')
    await settle()
    await page().get('[data-test="confirm-ok"]').trigger('click')
    await settle()
    // deleted: that row is gone, so the new view's name field
    expect(document.activeElement).toBe(page().get('[data-test="view-name"]').element)
  })

  it('is named for what it is, not only for the view applied', async () => {
    await mountSavedViewMenu()
    // Reka names the popup after its trigger, whose own name a reader uses
    const popup = page().get('[data-test="views-dropdown"]').element
    const trigger = document.getElementById(popup.getAttribute('aria-labelledby') ?? '')
    expect(trigger?.getAttribute('data-test')).toBe('views-toggle')
    expect(trigger?.getAttribute('aria-label')).toBe('Saved views: August retainer')
  })

  it('renames a view', async () => {
    await mountSavedViewMenu()
    const updateSpy = vi.spyOn(useSavedViewsStore(), 'update')
    await page().find('[data-test="view-rename-start"]').trigger('click')
    await page().find('[data-test="view-rename-input"]').setValue('Renamed')
    await page().find('[data-test="view-rename-save"]').trigger('click')
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Renamed' }),
      expect.objectContaining({ name: 'August retainer' }),
    )
  })

  it('toasts when saving a view fails, instead of failing silently', async () => {
    await mountSavedViewMenu()
    const repo = await getRepository()
    vi.spyOn(repo, 'createSavedView').mockRejectedValue(new Error('disk full'))
    const toastSpy = vi.spyOn(useToastsStore(), 'show')

    await page().find('[data-test="view-name"]').setValue('Acme only')
    await page().find('[data-test="view-save"]').trigger('click')
    await flushPromises()

    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('disk full') }),
    )
  })

  it('toasts when deleting a view fails, instead of failing silently', async () => {
    await mountSavedViewMenu()
    const repo = await getRepository()
    vi.spyOn(repo, 'deleteSavedView').mockRejectedValue(new Error('locked'))
    const toastSpy = vi.spyOn(useToastsStore(), 'show')

    await page().find('[data-test="view-delete"]').trigger('click')
    await page().find('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()

    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('locked') }),
    )
  })

  it('toasts when renaming a view fails, instead of failing silently', async () => {
    await mountSavedViewMenu()
    const repo = await getRepository()
    vi.spyOn(repo, 'updateSavedView').mockRejectedValue(new Error('read only'))
    const toastSpy = vi.spyOn(useToastsStore(), 'show')

    await page().find('[data-test="view-rename-start"]').trigger('click')
    await page().find('[data-test="view-rename-input"]').setValue('Renamed')
    await page().find('[data-test="view-rename-save"]').trigger('click')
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
    await page().find('[data-test="view-name"]').setValue('Acme only')
    await page().find('[data-test="view-save"]').trigger('click')

    expect(toastSpy).toHaveBeenCalled()
  })

  it('saves the mode alongside the query, so the view opens the way it was saved', async () => {
    await mountSavedViewMenu({ mode: 'detailed' })
    await page().find('[data-test="view-name"]').setValue('Detailed August')
    await page().find('[data-test="view-save"]').trigger('click')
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

    expect(page().findAll('[data-test="saved-view"]')).toHaveLength(2)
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
    await mountSavedViewMenu()
    await page().find('[data-test="saved-view"]').trigger('click')
    expect(page().find('[data-test="views-dropdown"]').exists()).toBe(false)
  })

  it('closes on Escape, the focus back on its trigger', async () => {
    const wrapper = await mountSavedViewMenu()
    pressEscape(document.activeElement!)
    await settle()
    expect(page().find('[data-test="views-dropdown"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('[data-test="views-toggle"]').element)
  })

  // One keypress, one layer: Escape while renaming must not also dismiss the
  // menu the rename is happening inside.
  it('Escape leaves a rename before it leaves the menu', async () => {
    await mountSavedViewMenu()
    await page().find('[data-test="view-rename-start"]').trigger('click')
    pressEscape(page().get('[data-test="view-rename-input"]').element)
    await settle()

    expect(page().find('[data-test="view-rename-input"]').exists()).toBe(false)
    expect(page().find('[data-test="views-dropdown"]').exists()).toBe(true)
  })

  it('abandons a rename without writing it', async () => {
    await mountSavedViewMenu()
    const updateSpy = vi.spyOn(useSavedViewsStore(), 'update')
    await page().find('[data-test="view-rename-start"]').trigger('click')
    await page().find('[data-test="view-rename-input"]').setValue('Never saved')
    await page().find('[data-test="view-rename-cancel"]').trigger('click')

    expect(updateSpy).not.toHaveBeenCalled()
    expect(page().find('[data-test="saved-view"]').text()).toBe('August retainer')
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
    expect(page().text()).toContain('No saved views yet.')
    expect(page().findAll('[data-test="saved-view"]')).toHaveLength(0)
  })
})
