import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import MarkdownEditor from './MarkdownEditor.vue'

/**
 * Mounted with a real two-way binding, since every command here writes through
 * the model and then reads the result back off the textarea — a one-way prop
 * would let a broken round trip pass.
 */
function mountEditor(initial = '') {
  let model = initial
  // eslint-disable-next-line prefer-const -- the handler below closes over it
  let wrapper: VueWrapper = mount(MarkdownEditor, {
    props: {
      modelValue: initial,
      placeholder: 'Add a description…',
      label: 'Description',
      'onUpdate:modelValue': (next: string) => {
        model = next
        void wrapper.setProps({ modelValue: next })
      },
    },
  })
  return { wrapper, model: () => model }
}

/** Enter the editor and hand back the textarea, with the caret where asked. */
async function edit(wrapper: VueWrapper, start?: number, end = start) {
  const rest = wrapper.find('[data-test="md-view"]')
  await (rest.exists() ? rest : wrapper.find('[data-test="md-empty"]')).trigger('click')
  const input = wrapper.find('[data-test="md-input"]')
  const el = input.element as HTMLTextAreaElement
  if (start !== undefined) el.setSelectionRange(start, end!)
  return { input, el }
}

/** Dispatched by hand, since the assertion is on the event trigger() swallows. */
function pressEnter(el: HTMLTextAreaElement) {
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  el.dispatchEvent(event)
  return event
}

describe('MarkdownEditor', () => {
  it('renders the markdown rather than the source until it is clicked', async () => {
    const { wrapper } = mountEditor('- one\n- two')
    expect(wrapper.find('[data-test="md-input"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-test="md-view"] li')).toHaveLength(2)

    await edit(wrapper)
    expect((wrapper.find('[data-test="md-input"]').element as HTMLTextAreaElement).value).toBe(
      '- one\n- two',
    )
    expect(wrapper.find('[data-test="md-toolbar"]').exists()).toBe(true)
  })

  it('offers the placeholder to click when nothing is written yet', async () => {
    const { wrapper } = mountEditor('')
    expect(wrapper.find('[data-test="md-empty"]').text()).toBe('Add a description…')
    await edit(wrapper)
    expect(wrapper.find('[data-test="md-input"]').exists()).toBe(true)
  })

  // Above the box, the toolbar pushed everything under the field down by its
  // own height on every click. Inside it, under the text, the box keeps its size.
  it('keeps the toolbar inside the box, under the text, so clicking moves nothing', async () => {
    const { wrapper } = mountEditor('')
    const { el } = await edit(wrapper)
    const box = wrapper.find('.md-box').element
    const toolbar = wrapper.find('[data-test="md-toolbar"]').element
    expect(box.contains(el) && box.contains(toolbar)).toBe(true)
    expect(el.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // the browser's two-row default would be taller than the room left for it
    expect(el.getAttribute('rows')).toBe('1')
  })

  it('wraps the selection from the toolbar', async () => {
    const { wrapper, model } = mountEditor('hello')
    await edit(wrapper, 0, 5)
    await wrapper.find('[data-test="md-tool-bold"]').trigger('click')
    await flushPromises()
    expect(model()).toBe('**hello**')
  })

  it('wraps the selection from the keyboard shortcut', async () => {
    const { wrapper, model } = mountEditor('hello')
    const { input } = await edit(wrapper, 0, 5)
    await input.trigger('keydown', { key: 'b', ctrlKey: true })
    await flushPromises()
    expect(model()).toBe('**hello**')
  })

  it('turns the current line into a list from the toolbar', async () => {
    const { wrapper, model } = mountEditor('one\ntwo')
    await edit(wrapper, 0, 7)
    await wrapper.find('[data-test="md-tool-task"]').trigger('click')
    await flushPromises()
    expect(model()).toBe('- [ ] one\n- [ ] two')
  })

  it('keeps a list going on Enter, and takes the newline over to do it', async () => {
    const { wrapper, model } = mountEditor('- one')
    const { el } = await edit(wrapper, 5)
    const event = pressEnter(el)
    await flushPromises()
    expect(model()).toBe('- one\n- ')
    // jsdom inserts nothing of its own, so only defaultPrevented shows that the
    // browser's own newline was taken over rather than added on top of ours
    expect(event.defaultPrevented).toBe(true)
  })

  it('leaves Enter to the browser outside a list', async () => {
    const { wrapper, model } = mountEditor('plain')
    const { el } = await edit(wrapper, 5)
    const event = pressEnter(el)
    await flushPromises()
    expect(model()).toBe('plain')
    expect(event.defaultPrevented).toBe(false)
  })

  it('saves on blur, and only when something changed', async () => {
    const { wrapper, model } = mountEditor('hello')
    const { input } = await edit(wrapper)
    await input.trigger('blur')
    expect(wrapper.emitted('save')).toBeUndefined()

    const second = await edit(wrapper)
    await second.input.setValue('hello there')
    await second.input.trigger('blur')
    await flushPromises()
    expect(wrapper.emitted('save')).toHaveLength(1)
    expect(model()).toBe('hello there')
  })

  it('puts the original text back on Escape without saving', async () => {
    const { wrapper, model } = mountEditor('hello')
    const { input } = await edit(wrapper)
    await input.setValue('scribbled over')
    await input.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(model()).toBe('hello')
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(wrapper.find('[data-test="md-input"]').exists()).toBe(false)
  })

  it('finishes on Ctrl+Enter', async () => {
    const { wrapper } = mountEditor('hello')
    const { input } = await edit(wrapper)
    await input.setValue('hello there')
    await input.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(wrapper.emitted('save')).toHaveLength(1)
    expect(wrapper.find('[data-test="md-input"]').exists()).toBe(false)
  })

  it('does not start an edit when a link in the rendered text is clicked', async () => {
    const { wrapper } = mountEditor('see [docs](https://a.example)')
    await wrapper.find('[data-test="md-view"] a').trigger('click')
    expect(wrapper.find('[data-test="md-input"]').exists()).toBe(false)
  })

  it('turns off spell checking and the like for a private text only', async () => {
    const plain = mountEditor('x')
    const { input: normal } = await edit(plain.wrapper)
    expect(normal.attributes('spellcheck')).toBeUndefined()
    expect(normal.attributes('autocorrect')).toBeUndefined()

    const wrapper = mount(MarkdownEditor, { props: { modelValue: 'x', private: true } })
    const { input } = await edit(wrapper)
    expect(input.attributes('spellcheck')).toBe('false')
    expect(input.attributes('autocorrect')).toBe('off')
    expect(input.attributes('autocapitalize')).toBe('off')
    expect(input.attributes('data-gramm')).toBe('false')
  })

  it('shows the owner’s text again when the owner keeps its own', async () => {
    const wrapper = mount(MarkdownEditor, {
      // a one-way binding that refuses every change
      props: { modelValue: 'kept', 'onUpdate:modelValue': () => {} },
    })
    const { input, el } = await edit(wrapper)
    el.setSelectionRange(2, 3)
    el.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    await input.setValue('kept and refused')
    await flushPromises()
    expect(el.value).toBe('kept')
    expect([el.selectionStart, el.selectionEnd]).toEqual([2, 3])

    // the next input comes without a `beforeinput`: the old caret is not used again
    el.value = 'kept and refused again'
    el.setSelectionRange(1, 1)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    expect(el.value).toBe('kept')
    expect([el.selectionStart, el.selectionEnd]).toEqual([1, 1])
  })
})

describe('MarkdownEditor: a to-do from the caret line', () => {
  function mountTodo(initial: string, todoFromLine = true) {
    const todos: string[] = []
    const wrapper = mount(MarkdownEditor, {
      props: {
        modelValue: initial,
        label: 'Text',
        todoFromLine,
        onTodo: (title: string) => todos.push(title),
      },
    })
    return { wrapper, todos }
  }

  it('has no such action unless the host asks for it', async () => {
    const { wrapper } = mountTodo('- [ ] Call **Anna**', false)
    await edit(wrapper)
    expect(wrapper.find('[data-test="md-tool-todo"]').exists()).toBe(false)
  })

  it('hands on the caret line, without its marks, and nothing else of the text', async () => {
    const { wrapper, todos } = mountTodo('secret first\n- [ ] Call **Anna**\nsecret last')
    const { el } = await edit(wrapper, 20)
    el.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true }))
    await flushPromises()
    await wrapper.find('[data-test="md-tool-todo"]').trigger('click')
    expect(todos).toEqual(['Call **Anna**'])
    expect(JSON.stringify(wrapper.emitted())).not.toContain('secret')
  })

  it('follows the caret from line to line', async () => {
    const { wrapper, todos } = mountTodo('one\ntwo')
    const { el } = await edit(wrapper, 0)
    el.setSelectionRange(5, 5)
    el.dispatchEvent(new Event('mouseup', { bubbles: true }))
    await flushPromises()
    await wrapper.find('[data-test="md-tool-todo"]').trigger('click')
    expect(todos).toEqual(['two'])
  })

  it('is disabled on a line without words, and does nothing there', async () => {
    const { wrapper, todos } = mountTodo('one\n- [ ] \ntwo')
    const { el } = await edit(wrapper, 6)
    el.dispatchEvent(new Event('focus'))
    await flushPromises()
    const button = wrapper.find('[data-test="md-tool-todo"]')
    expect((button.element as HTMLButtonElement).disabled).toBe(true)
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true }),
    )
    expect(todos).toEqual([])
  })

  it('follows the caret after an input, as a paste moves it', async () => {
    const { wrapper } = mountTodo('one\ntwo')
    const { el } = await edit(wrapper, 0)
    el.dispatchEvent(new Event('focus'))
    await flushPromises()
    const button = wrapper.find('[data-test="md-tool-todo"]')
    expect((button.element as HTMLButtonElement).disabled).toBe(false)
    el.value = 'one\n- [ ] \n'
    el.setSelectionRange(el.value.length, el.value.length)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    expect((button.element as HTMLButtonElement).disabled).toBe(true)
  })

  it('names its shortcut for assistive technology and in its title', async () => {
    const { wrapper } = mountTodo('one')
    await edit(wrapper)
    const button = wrapper.find('[data-test="md-tool-todo"]')
    expect(button.attributes('aria-keyshortcuts')).toBe('Control+Shift+Enter')
    expect(button.attributes('title')).toContain('Ctrl+Shift+Enter')
  })

  it('names ⌘⇧Enter on a Mac, and says Meta for assistive technology', async () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
    const { wrapper } = mountTodo('one')
    await edit(wrapper)
    const button = wrapper.find('[data-test="md-tool-todo"]')
    expect(button.attributes('aria-keyshortcuts')).toBe('Shift+Meta+Enter')
    expect(button.attributes('title')).toContain('⌘⇧Enter')
    expect(button.attributes('title')).not.toContain('Ctrl')
    platform.mockRestore()
  })

  it('has a key for it, Ctrl+Shift+Enter, which keeps the editor open', async () => {
    const { wrapper, todos } = mountTodo('one\ntwo')
    const { el } = await edit(wrapper, 5)
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true }),
    )
    expect(todos).toEqual(['two'])
    expect(wrapper.find('[data-test="md-input"]').exists()).toBe(true)
  })
})
