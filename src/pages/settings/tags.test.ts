import { describe, it, expect, vi, type MockInstance, afterEach } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTagsStore } from '@/stores/tags'
import { useViewStore } from '@/stores/view'
import { useToastsStore } from '@/stores/toasts'
import TagsSettings from './tags.vue'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

type TagsStore = ReturnType<typeof useTagsStore>
let createSpy: MockInstance<TagsStore['create']>
let deleteSpy: MockInstance<TagsStore['remove']>

async function seedTag(name = 'urgent') {
  const repo = await getRepository()
  return repo.createTag({ workspaceId: 'w1', name, color: '#ff0000' })
}

async function mountTagsSettings(opts: { seed?: boolean } = {}) {
  setActivePinia(createPinia())
  __setRepository(createMemoryAdapter())
  if (opts.seed !== false) await seedTag()
  // a resolvable workspace so the form doesn't have to fall back to nothing
  useViewStore().selectWorkspace('w1')

  const store = useTagsStore()
  await store.loadAll()
  createSpy = vi.spyOn(store, 'create')
  deleteSpy = vi.spyOn(store, 'remove')

  const wrapper = mountAttached(TagsSettings)
  await flushPromises()
  return wrapper
}

describe('Settings › Tags', () => {
  it('creates a tag with a trimmed name', async () => {
    const wrapper = await mountTagsSettings({ seed: false })
    await wrapper.find('[data-test="tag-name"]').setValue('  urgent  ')
    await wrapper.find('[data-test="tag-create"]').trigger('click')
    expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({ name: 'urgent' }))
  })

  it('names the new-tag field so the browser does not take it for a login', async () => {
    const wrapper = await mountTagsSettings({ seed: false })
    const name = wrapper.find('[data-test="tag-name"]')
    expect(name.attributes('name')).toBe('tag-label')
    expect(name.attributes('autocomplete')).toBe('off')
  })

  it('refuses an empty name and a name that already exists in the workspace', async () => {
    const wrapper = await mountTagsSettings() // seeds an 'urgent' tag
    await wrapper.find('[data-test="tag-name"]').setValue('   ')
    await wrapper.find('[data-test="tag-create"]').trigger('click')
    expect(createSpy).not.toHaveBeenCalled()

    await wrapper.find('[data-test="tag-name"]').setValue('urgent')
    await wrapper.find('[data-test="tag-create"]').trigger('click')
    expect(wrapper.find('[data-test="tag-error"]').text()).toContain('urgent')
    expect(createSpy).not.toHaveBeenCalled()
  })

  it('trims before the duplicate check, so " urgent " collides with the existing "urgent"', async () => {
    const wrapper = await mountTagsSettings() // seeds an 'urgent' tag
    await wrapper.find('[data-test="tag-name"]').setValue(' urgent ')
    await wrapper.find('[data-test="tag-create"]').trigger('click')
    expect(createSpy).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="tag-error"]').text()).toContain('urgent')
  })

  it('confirms before deleting, because deleting drops the tag from every task', async () => {
    const wrapper = await mountTagsSettings()
    const tag = useTagsStore().allItems[0]
    await wrapper.find(`[data-test="tag-delete-${tag.id}"]`).trigger('click')
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(true)
    expect(deleteSpy).not.toHaveBeenCalled()
  })

  it('deletes only after the confirm dialog is accepted', async () => {
    const wrapper = await mountTagsSettings()
    const tag = useTagsStore().allItems[0]
    await wrapper.find(`[data-test="tag-delete-${tag.id}"]`).trigger('click')
    await wrapper.find('[data-test="confirm-ok"]').trigger('click')
    expect(deleteSpy).toHaveBeenCalledWith(tag.id)
  })

  it('cancelling the delete confirmation leaves the tag in place', async () => {
    const wrapper = await mountTagsSettings()
    const tag = useTagsStore().allItems[0]
    await wrapper.find(`[data-test="tag-delete-${tag.id}"]`).trigger('click')
    await wrapper.find('[data-test="confirm-cancel"]').trigger('click')
    expect(deleteSpy).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(false)
  })

  it('archives and unarchives a tag', async () => {
    const wrapper = await mountTagsSettings()
    const tag = useTagsStore().allItems[0]
    await wrapper.find(`[data-test="tag-archive-${tag.id}"]`).trigger('click')
    await flushPromises()
    expect(wrapper.find(`[data-test="tag-unarchive-${tag.id}"]`).exists()).toBe(true)

    await wrapper.find(`[data-test="tag-unarchive-${tag.id}"]`).trigger('click')
    await flushPromises()
    expect(wrapper.find(`[data-test="tag-archive-${tag.id}"]`).exists()).toBe(true)
  })

  it('shows the empty state when the workspace has no tags', async () => {
    const wrapper = await mountTagsSettings({ seed: false })
    expect(wrapper.find('[data-test="tags-empty"]').exists()).toBe(true)
  })

  it('shows a repository failure inline instead of failing silently', async () => {
    const wrapper = await mountTagsSettings({ seed: false })
    const repo = await getRepository()
    vi.spyOn(repo, 'createTag').mockRejectedValue(new Error('disk full'))

    await wrapper.find('[data-test="tag-name"]').setValue('blocked')
    await wrapper.find('[data-test="tag-create"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="tag-error"]').text()).toContain('disk full')
  })

  it('toasts when deleting a tag fails, instead of failing silently', async () => {
    const wrapper = await mountTagsSettings()
    const tag = useTagsStore().allItems[0]
    const repo = await getRepository()
    vi.spyOn(repo, 'deleteTag').mockRejectedValue(new Error('locked'))
    const toastSpy = vi.spyOn(useToastsStore(), 'show')

    await wrapper.find(`[data-test="tag-delete-${tag.id}"]`).trigger('click')
    await wrapper.find('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()

    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('locked') }),
    )
  })
})
