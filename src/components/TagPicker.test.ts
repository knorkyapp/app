import { describe, it, expect, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useTagsStore } from '@/stores/tags'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import TagPicker from './TagPicker.vue'
import type { Tag } from '@/domain/types'

function tag(id: string, name: string, archived = false): Tag {
  return {
    id,
    workspaceId: 'w1',
    name,
    color: '#3257e8',
    archived,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}

async function mountPicker(props: { modelValue: string[]; workspaceId?: string }) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const tags = useTagsStore()
  // seeded directly: TagPicker is a controlled reader of `allItems`, it never
  // fetches on its own — the host page owns loading (see TaskDetails.vue)
  tags.allItems = [
    tag('g1', 'Urgent'),
    tag('g2', 'Later'),
    tag('archived-1', 'Old', true),
    tag('archived-2', 'Older', true),
  ]
  const wrapper = mount(TagPicker, {
    props: { workspaceId: 'w1', ...props },
    global: { plugins: [pinia] },
  })
  await flushPromises()
  return wrapper
}

afterEach(() => __setRepository(null))

describe('TagPicker', () => {
  it('lists the workspace tags and marks the selected ones', async () => {
    const wrapper = await mountPicker({ modelValue: ['g1'] })
    expect(wrapper.find('[data-test="tag-option-g1"]').classes()).toContain('selected')
    expect(wrapper.find('[data-test="tag-option-g2"]').classes()).not.toContain('selected')
  })

  it('emits a new array rather than mutating the prop', async () => {
    const modelValue = ['g1']
    const wrapper = await mountPicker({ modelValue })
    await wrapper.find('[data-test="tag-option-g2"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]?.[0]).toEqual(['g1', 'g2'])
    expect(modelValue).toEqual(['g1'])
  })

  it('deselects a tag that was already selected', async () => {
    const wrapper = await mountPicker({ modelValue: ['g1'] })
    await wrapper.find('[data-test="tag-option-g1"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]?.[0]).toEqual([])
  })

  it('hides archived tags from the picker but keeps an already-selected one visible', async () => {
    const wrapper = await mountPicker({ modelValue: ['archived-1'] })
    expect(wrapper.find('[data-test="tag-option-archived-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tag-option-archived-2"]').exists()).toBe(false)
  })

  it('creates a tag from the picker and puts it straight on the task', async () => {
    __setRepository(createMemoryAdapter())
    const wrapper = await mountPicker({ modelValue: ['g1'] })
    await wrapper.find('[data-test="tag-create-open"]').trigger('click')
    await wrapper.find('[data-test="tag-create-name"]').setValue('  Billable  ')
    await wrapper.find('[data-test="tag-create-submit"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const created = (await repo.listAllTags()).find((t) => t.name === 'Billable')
    expect(created).toBeDefined()
    expect(created?.workspaceId).toBe('w1')
    // selected as well as created — making it is only half of what was asked
    expect(wrapper.emitted('update:modelValue')?.[0]?.[0]).toEqual(['g1', created!.id])
    expect(wrapper.find('[data-test="tag-create-row"]').exists()).toBe(false)
  })

  it('refuses a name an existing tag already has, archived ones included', async () => {
    __setRepository(createMemoryAdapter())
    const wrapper = await mountPicker({ modelValue: [] })
    await wrapper.find('[data-test="tag-create-open"]').trigger('click')
    await wrapper.find('[data-test="tag-create-name"]').setValue('old')
    await wrapper.find('[data-test="tag-create-submit"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="tag-create-error"]').exists()).toBe(true)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(await (await getRepository()).listAllTags()).toEqual([])
  })

  it('reports an empty name instead of creating a nameless tag', async () => {
    __setRepository(createMemoryAdapter())
    const wrapper = await mountPicker({ modelValue: [] })
    await wrapper.find('[data-test="tag-create-open"]').trigger('click')
    await wrapper.find('[data-test="tag-create-name"]').setValue('   ')
    await wrapper.find('[data-test="tag-create-submit"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="tag-create-error"]').exists()).toBe(true)
    expect(await (await getRepository()).listAllTags()).toEqual([])
  })

  it('offers no way in when the task has no workspace to create the tag in', async () => {
    const wrapper = await mountPicker({ modelValue: [], workspaceId: '' })
    expect(wrapper.find('[data-test="tag-create-open"]').exists()).toBe(false)
  })
})
