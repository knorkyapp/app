import { describe, it, expect, afterEach } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useTagsStore } from '@/stores/tags'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import TagPicker from './TagPicker.vue'
import type { Tag } from '@/domain/types'
import { mountAttached, pressEscape, settle } from './ui/dialogTesting'
import { page } from './ui/menuTesting'

// A popup left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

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
  const wrapper = mountAttached(TagPicker, {
    props: { workspaceId: 'w1', ...props },
    global: { plugins: [pinia] },
  })
  await flushPromises()
  return wrapper
}

afterEach(() => __setRepository(null))

describe('TagPicker', () => {
  it('shows only the tags on the task until "Add tag" is opened', async () => {
    const wrapper = await mountPicker({ modelValue: ['g1'] })
    expect(wrapper.find('[data-test="tag-chip-g1"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tag-chip-g2"]').exists()).toBe(false)
    expect(page().find('[data-test="tag-options"]').exists()).toBe(false)

    await wrapper.find('[data-test="tag-add-open"]').trigger('click')
    await flushPromises() // the popover renders its content a tick later
    // offered: what the task doesn't have yet, not what it has
    expect(page().find('[data-test="tag-option-g2"]').exists()).toBe(true)
    expect(page().find('[data-test="tag-option-g1"]').exists()).toBe(false)
  })

  it('emits a new array rather than mutating the prop', async () => {
    const modelValue = ['g1']
    const wrapper = await mountPicker({ modelValue })
    await wrapper.find('[data-test="tag-add-open"]').trigger('click')
    await page().find('[data-test="tag-option-g2"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]?.[0]).toEqual(['g1', 'g2'])
    expect(modelValue).toEqual(['g1'])
  })

  it('removes a tag from the task with its own button', async () => {
    const wrapper = await mountPicker({ modelValue: ['g1', 'g2'] })
    await wrapper.find('[data-test="tag-remove-g1"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]?.[0]).toEqual(['g2'])
  })

  it('closes the offered tags on Escape and gives the focus back to "Add tag"', async () => {
    const wrapper = await mountPicker({ modelValue: [] })
    const add = wrapper.get('[data-test="tag-add-open"]')
    await add.trigger('click')
    await settle()
    expect(add.attributes('aria-expanded')).toBe('true')

    pressEscape(page().get('[data-test="tag-option-g1"]').element)
    await settle()
    expect(page().find('[data-test="tag-options"]').exists()).toBe(false)
    expect(document.activeElement).toBe(add.element)
  })

  it('closes the offered tags on a press outside them', async () => {
    const wrapper = await mountPicker({ modelValue: [] })
    await wrapper.find('[data-test="tag-add-open"]').trigger('click')
    await settle()

    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    await settle()
    expect(page().find('[data-test="tag-options"]').exists()).toBe(false)
  })

  it('opens again without the new-tag form it was closed with', async () => {
    const wrapper = await mountPicker({ modelValue: [] })
    const add = wrapper.get('[data-test="tag-add-open"]')
    await add.trigger('click')
    await page().get('[data-test="tag-create-open"]').trigger('click')
    await settle()
    // Escape outside the name field closes the whole popup
    pressEscape(page().get('[data-test="tag-create-cancel"]').element)
    await settle()
    expect(page().find('[data-test="tag-options"]').exists()).toBe(false)

    await add.trigger('click')
    await settle()
    expect(page().find('[data-test="tag-create-row"]').exists()).toBe(false)
    expect(page().find('[data-test="tag-create-open"]').exists()).toBe(true)
  })

  it('closes only the new-tag form on Escape in it, keeping the offered tags open', async () => {
    const wrapper = await mountPicker({ modelValue: [] })
    await wrapper.find('[data-test="tag-add-open"]').trigger('click')
    await page().find('[data-test="tag-create-open"]').trigger('click')
    const name = page().find('[data-test="tag-create-name"]')
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    name.element.dispatchEvent(escape)
    await flushPromises()
    expect(page().find('[data-test="tag-create-row"]').exists()).toBe(false)
    expect(page().find('[data-test="tag-options"]').exists()).toBe(true)
    // taken: the drawer around the picker does not close on it too
    expect(escape.defaultPrevented).toBe(true)
    // the focus goes back to what opened the form, not to the page
    expect(document.activeElement).toBe(page().get('[data-test="tag-create-open"]').element)
  })

  it('names the new-tag fields so the browser does not take them for a login', async () => {
    const wrapper = await mountPicker({ modelValue: [] })
    await wrapper.find('[data-test="tag-add-open"]').trigger('click')
    await page().find('[data-test="tag-create-open"]').trigger('click')
    const name = page().find('[data-test="tag-create-name"]')
    expect(name.attributes('name')).toBe('tag-label')
    expect(name.attributes('autocomplete')).toBe('off')
    expect(page().find('[data-test="tag-create-color-custom"]').attributes('name')).toBe(
      'tag-color',
    )
  })

  it('never offers archived tags but keeps an archived one the task already has', async () => {
    const wrapper = await mountPicker({ modelValue: ['archived-1'] })
    expect(wrapper.find('[data-test="tag-chip-archived-1"]').exists()).toBe(true)
    await wrapper.find('[data-test="tag-add-open"]').trigger('click')
    expect(page().find('[data-test="tag-option-archived-2"]').exists()).toBe(false)
  })

  it('creates a tag from the picker and puts it straight on the task', async () => {
    __setRepository(createMemoryAdapter())
    const wrapper = await mountPicker({ modelValue: ['g1'] })
    await wrapper.find('[data-test="tag-add-open"]').trigger('click')
    await page().find('[data-test="tag-create-open"]').trigger('click')
    await page().find('[data-test="tag-create-name"]').setValue('  Billable  ')
    await page().find('[data-test="tag-create-submit"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const created = (await repo.listAllTags()).find((t) => t.name === 'Billable')
    expect(created).toBeDefined()
    expect(created?.workspaceId).toBe('w1')
    // selected as well as created — making it is only half of what was asked
    expect(wrapper.emitted('update:modelValue')?.[0]?.[0]).toEqual(['g1', created!.id])
    expect(page().find('[data-test="tag-create-row"]').exists()).toBe(false)
  })

  it('creates a tag in a colour picked outside the presets', async () => {
    __setRepository(createMemoryAdapter())
    const wrapper = await mountPicker({ modelValue: [] })
    await wrapper.find('[data-test="tag-add-open"]').trigger('click')
    await page().find('[data-test="tag-create-open"]').trigger('click')
    await page().find('[data-test="tag-create-color-custom"]').setValue('#123abc')
    await page().find('[data-test="tag-create-name"]').setValue('Custom')
    await page().find('[data-test="tag-create-submit"]').trigger('click')
    await flushPromises()

    const created = (await (await getRepository()).listAllTags()).find((t) => t.name === 'Custom')
    expect(created?.color).toBe('#123abc')
  })

  it('refuses a name an existing tag already has, archived ones included', async () => {
    __setRepository(createMemoryAdapter())
    const wrapper = await mountPicker({ modelValue: [] })
    await wrapper.find('[data-test="tag-add-open"]').trigger('click')
    await page().find('[data-test="tag-create-open"]').trigger('click')
    await page().find('[data-test="tag-create-name"]').setValue('old')
    await page().find('[data-test="tag-create-submit"]').trigger('click')
    await flushPromises()

    expect(page().find('[data-test="tag-create-error"]').exists()).toBe(true)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(await (await getRepository()).listAllTags()).toEqual([])
  })

  it('reports an empty name instead of creating a nameless tag', async () => {
    __setRepository(createMemoryAdapter())
    const wrapper = await mountPicker({ modelValue: [] })
    await wrapper.find('[data-test="tag-add-open"]').trigger('click')
    await page().find('[data-test="tag-create-open"]').trigger('click')
    await page().find('[data-test="tag-create-name"]').setValue('   ')
    await page().find('[data-test="tag-create-submit"]').trigger('click')
    await flushPromises()

    expect(page().find('[data-test="tag-create-error"]').exists()).toBe(true)
    expect(await (await getRepository()).listAllTags()).toEqual([])
  })

  it('offers no way in when the task has no workspace to create the tag in', async () => {
    const wrapper = await mountPicker({ modelValue: [], workspaceId: '' })
    expect(wrapper.find('[data-test="tag-add-open"]').exists()).toBe(false)
  })
})
