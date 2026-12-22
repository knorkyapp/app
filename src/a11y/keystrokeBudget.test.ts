// The keystroke budget: the main actions stay this cheap from the keyboard.
// A new default that turns one of them into a chord, or a palette that needs a
// click or an extra key before Enter starts the task, fails here.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useUiStore } from '@/stores/ui'
import { useTimerStore } from '@/stores/timer'
import { DEFAULT_KEYMAP } from '@/keymap/defaults'
import { resolveKeymap } from '@/keymap/resolve'
import { createCommands } from '@/keymap/commands'
import { installDispatcher } from '@/keymap/dispatcher'
import { readContext } from '@/keymap/context'
import { isMacPlatform } from '@/keymap/stroke'
import TaskSearch from '@/components/TaskSearch.vue'
import { cleanUpAfterEach, mountAttached, settle } from '@/components/ui/dialogTesting'

cleanUpAfterEach()

/** One stroke each, from anywhere outside a dialog. */
const ONE_STROKE = [
  'palette.open',
  'timer.toggle',
  'timer.stopAll',
  'break.toggle',
  'timer.previous',
  'task.new',
  'shortcuts.show',
]

describe('keystroke budget: the defaults', () => {
  const { bindings } = resolveKeymap([...DEFAULT_KEYMAP], [])

  it.each(ONE_STROKE)('%s is one stroke', (command) => {
    const own = bindings.filter((b) => b.command === command)
    expect(own.length).toBeGreaterThan(0)
    expect(Math.min(...own.map((b) => b.chord.length))).toBe(1)
    // and never only inside a text field or a dialog
    expect(own.some((b) => !b.when || b.when.trim() === '!modalOpen')).toBe(true)
  })
})

describe('keystroke budget: start a task from the palette', () => {
  let pinia: Pinia
  let taskId: string
  let uninstall: () => void = () => {}
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { template: '<div />' } }],
  })

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const c = await repo.createClient({ name: 'ACME', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Billing',
      color: '#00ff00',
      clientId: c.id,
      workspaceId: 'w1',
    })
    taskId = (await repo.createTask({ projectId: p.id, title: 'Invoice ACME' })).id
    await repo.createTask({ projectId: p.id, title: 'Reconcile accounts' })
    await router.push('/')
    await router.isReady()

    const ui = useUiStore()
    const commands = createCommands({
      router,
      settings: {
        sidebarCollapsed: false,
        soundsMuted: false,
        taskSort: 'own',
        taskGrouping: 'lastWorked',
        showMyDay: true,
      },
      ui,
      timerControls: { toggle: vi.fn(), stopAll: vi.fn(), startPrevious: vi.fn() },
      breaks: { toggle: vi.fn() },
      desktop: false,
      canAddTask: () => true,
      openKeymapFile: vi.fn(),
      quit: vi.fn(),
      togglePanel: vi.fn(),
    })
    const { bindings } = resolveKeymap([...DEFAULT_KEYMAP], [])
    uninstall = installDispatcher(window, {
      getBindings: () => bindings,
      getCommand: (id) => commands.get(id),
      readContext: () => readContext(document),
      isMac: isMacPlatform(),
    })
  })
  afterEach(() => {
    uninstall()
    __setRepository(null)
  })

  it('takes mod-k, the name, and Enter: two strokes besides typing', async () => {
    const wrapper = mountAttached(TaskSearch, { global: { plugins: [pinia, router] } })
    await flushPromises()
    let strokes = 0
    const press = (key: string, mod = false) => {
      strokes++
      const mac = isMacPlatform()
      ;(document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', {
          key,
          code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
          ctrlKey: mod && !mac,
          metaKey: mod && mac,
          bubbles: true,
          cancelable: true,
        }),
      )
    }

    press('k', true)
    await settle()
    // the palette opened with the focus in its field: typing needs no click
    const field = document.querySelector<HTMLInputElement>('[data-test="search-input"]')
    expect(field).not.toBeNull()
    expect(document.activeElement).toBe(field)

    // typing: characters, not strokes of the budget
    field!.value = 'invoice acme'
    field!.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()

    press('Enter')
    await flushPromises()

    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([taskId])
    expect(useUiStore().searchOpen).toBe(false)
    expect(strokes).toBe(2)
    wrapper.unmount()
  })
})
