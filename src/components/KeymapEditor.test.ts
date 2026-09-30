import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useKeymapStore } from '@/stores/keymap'
import { useUiStore } from '@/stores/ui'
import { installDispatcher } from '@/keymap/dispatcher'
import { resolveKeymap } from '@/keymap/resolve'
import KeymapEditor from './KeymapEditor.vue'

vi.mock('@/storage', () => ({ isTauri: () => false }))

const commands = [
  { id: 'search.open', labelKey: 'cmd.search.open' },
  { id: 'task.new', labelKey: 'cmd.task.new' },
]

// house pattern: one pinia, active in the test body AND installed in the app,
// so `useKeymapStore()` below is the same store the component uses.
// (i18n is installed globally by vitest.setup.ts — do not pass it again.)
function mountEditor() {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(KeymapEditor, { props: { commands }, global: { plugins: [pinia] } })
}

describe('KeymapEditor', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('lists every command with its default binding', async () => {
    const wrapper = mountEditor()
    await flushPromises()
    const rows = wrapper.findAll('[data-test^="keymap-row-"]')
    expect(rows).toHaveLength(2)
    expect(wrapper.find('[data-test="keymap-keys-search.open"]').text()).toBe('Ctrl+Shift+F')
  })

  it('records a new binding', async () => {
    const wrapper = mountEditor()
    await flushPromises()

    await wrapper.find('[data-test="keymap-record-search.open"]').trigger('click')
    await wrapper
      .find('[data-test="keymap-recorder"]')
      .trigger('keydown', { key: 'p', code: 'KeyP', ctrlKey: true })
    await wrapper
      .find('[data-test="keymap-recorder"]')
      .trigger('keydown', { key: 'Enter', code: 'Enter' })
    await flushPromises()

    const keymap = useKeymapStore()
    expect(keymap.userRecords).toContainEqual({ keys: 'mod-p', command: 'search.open' })
    expect(wrapper.find('[data-test="keymap-keys-search.open"]').text()).toBe('Ctrl+P')
  })

  it('cancels recording on Escape', async () => {
    const wrapper = mountEditor()
    await flushPromises()

    await wrapper.find('[data-test="keymap-record-search.open"]').trigger('click')
    await wrapper
      .find('[data-test="keymap-recorder"]')
      .trigger('keydown', { key: 'Escape', code: 'Escape' })
    await flushPromises()

    expect(useKeymapStore().userRecords).toEqual([])
    expect(wrapper.find('[data-test="keymap-recorder"]').exists()).toBe(false)
  })

  it('clears a binding', async () => {
    const wrapper = mountEditor()
    await flushPromises()

    await wrapper.find('[data-test="keymap-clear-search.open"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="keymap-keys-search.open"]').text()).toBe('—')
  })

  it('resets everything to the defaults', async () => {
    const wrapper = mountEditor()
    await flushPromises()

    await wrapper.find('[data-test="keymap-clear-search.open"]').trigger('click')
    await wrapper.find('[data-test="keymap-reset"]').trigger('click')
    await flushPromises()

    expect(useKeymapStore().userRecords).toEqual([])
    expect(wrapper.find('[data-test="keymap-keys-search.open"]').text()).toBe('Ctrl+Shift+F')
  })

  it('shows validation problems from the file', async () => {
    const wrapper = mountEditor()
    await flushPromises()
    useKeymapStore().problems = [{ index: 2, message: 'unknown command "nope"' }]
    await flushPromises()
    expect(wrapper.find('[data-test="keymap-problems"]').text()).toContain('unknown command')
    expect(wrapper.text()).toContain('Problems in keymap.json')
  })

  it('marks a rebound global-capable binding with the global marker', async () => {
    const wrapper = mountEditor()
    await flushPromises()
    const keymap = useKeymapStore()
    keymap.applyText('[{ "keys": "mod-x", "command": "task.new", "global": true }]', {
      commands: new Set(['search.open', 'task.new']),
      globalCapable: new Set(['task.new']),
    })
    await flushPromises()
    expect(wrapper.find('[data-test="keymap-global-task.new"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="keymap-global-search.open"]').exists()).toBe(false)
  })

  it('marks a conflicting binding', async () => {
    const wrapper = mountEditor()
    await flushPromises()
    const keymap = useKeymapStore()
    keymap.applyText('[{ "keys": "mod-shift-f", "command": "task.new" }]', {
      commands: new Set(['search.open', 'task.new']),
      globalCapable: new Set(),
    })
    await flushPromises()
    expect(wrapper.find('[data-test="keymap-conflict-task.new"]').exists()).toBe(true)
  })

  it('marks a binding the OS refused to register globally', async () => {
    const wrapper = mountEditor()
    await flushPromises()
    const keymap = useKeymapStore()
    // search.open's default binding is mod-shift-f; the global-shortcut sync layer
    // reports failures against `keymap.globalErrors` keyed by the same keys
    keymap.globalErrors = [
      { keys: 'mod-shift-f', message: 'shortcut already owned by another app' },
    ]
    await flushPromises()
    expect(wrapper.find('[data-test="keymap-global-error-search.open"]').exists()).toBe(true)
  })

  it('surfaces a save error when recording a binding fails to persist, then clears it on the next successful action', async () => {
    const wrapper = mountEditor()
    await flushPromises()
    const keymap = useKeymapStore()
    vi.spyOn(keymap, 'setBinding').mockRejectedValueOnce(new Error('disk full'))

    await wrapper.find('[data-test="keymap-record-search.open"]').trigger('click')
    await wrapper
      .find('[data-test="keymap-recorder"]')
      .trigger('keydown', { key: 'p', code: 'KeyP', ctrlKey: true })
    await wrapper
      .find('[data-test="keymap-recorder"]')
      .trigger('keydown', { key: 'Enter', code: 'Enter' })
    await flushPromises()

    const error = wrapper.find('[data-test="keymap-save-error"]')
    expect(error.exists()).toBe(true)
    expect(error.text()).toBe('Could not save the keymap file')

    // the sticky-error case is the one most likely to be wrong: a later,
    // successful write must clear the stale message, not leave it showing
    await wrapper.find('[data-test="keymap-clear-search.open"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="keymap-save-error"]').exists()).toBe(false)
  })

  it('surfaces a save error from Reset all too', async () => {
    const wrapper = mountEditor()
    await flushPromises()
    const keymap = useKeymapStore()
    vi.spyOn(keymap, 'resetAll').mockRejectedValueOnce(new Error('read-only file'))

    await wrapper.find('[data-test="keymap-reset"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="keymap-save-error"]').exists()).toBe(true)
  })

  describe('recording suspends the live dispatcher', () => {
    let uninstall: (() => void) | null = null

    afterEach(() => {
      uninstall?.()
      uninstall = null
    })

    it('lets the recorder capture a key that is already bound, instead of the dispatcher firing its command', async () => {
      // a real dispatcher on window, wired the way useKeymap.ts wires it — Ctrl+K
      // resolves to search.open, and `suspended` reads the same ui store flag
      // the editor sets while recording.
      const pinia = createPinia()
      setActivePinia(pinia)
      const ui = useUiStore()
      const { bindings } = resolveKeymap([{ keys: 'mod-k', command: 'search.open' }], [])
      uninstall = installDispatcher(window, {
        getBindings: () => bindings,
        getCommand: (id) =>
          id === 'search.open'
            ? { id, labelKey: 'cmd.search.open', run: () => ui.openSearch() }
            : undefined,
        readContext: () => ({ editing: false, modalOpen: false }),
        isMac: false,
        suspended: () => ui.recordingKeys,
      })

      const wrapper = mount(KeymapEditor, { props: { commands }, global: { plugins: [pinia] } })
      await flushPromises()

      await wrapper.find('[data-test="keymap-record-search.open"]').trigger('click')
      await flushPromises()

      await wrapper
        .find('[data-test="keymap-recorder"]')
        .trigger('keydown', { key: 'k', code: 'KeyK', ctrlKey: true })
      await flushPromises()

      // the dispatcher must not have fired search.open...
      expect(ui.searchOpen).toBe(false)
      // ...and the recorder must have captured the stroke instead (canonical
      // form, as shown while recording — formatBindingText only applies once saved)
      expect(wrapper.find('[data-test="keymap-recorder"]').text()).toContain('mod-k')

      wrapper.unmount()
    })
  })
})
