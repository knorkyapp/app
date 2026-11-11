import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useUiStore } from '@/stores/ui'
import { useTimerStore } from '@/stores/timer'
import { useToastsStore } from '@/stores/toasts'
import { useViewStore } from '@/stores/view'
import { usePlanStore } from '@/stores/plan'
import { readOnlyWorld } from '@/capabilities/testing/readOnlyWorld'
import { formatBindingText } from '@/keymap/format'
import { isMacPlatform } from '@/keymap/stroke'
import CommandPalette from './CommandPalette.vue'
import { cleanUpAfterEach, mountAttached } from '../ui/dialogTesting'

cleanUpAfterEach()

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/settings', component: { template: '<div />' } },
    { path: '/task/:id/edit', component: { template: '<div />' } },
  ],
})

function press(el: Element, key: string, mods: { alt?: boolean; ctrl?: boolean } = {}) {
  el.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      altKey: mods.alt ?? false,
      ctrlKey: mods.ctrl ?? false,
      bubbles: true,
      cancelable: true,
    }),
  )
}

describe('CommandPalette', () => {
  let pinia: Pinia
  let loginTaskId: string
  let navbarTaskId: string
  let projectId: string

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const c = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: c.id,
      workspaceId: 'w1',
    })
    projectId = p.id
    loginTaskId = (await repo.createTask({ projectId: p.id, title: 'Build login page' })).id
    navbarTaskId = (await repo.createTask({ projectId: p.id, title: 'Fix navbar' })).id
    await router.push('/')
    await router.isReady()
  })
  afterEach(() => __setRepository(null))

  async function open(): Promise<VueWrapper> {
    useUiStore().openSearch()
    const wrapper = mountAttached(CommandPalette, { global: { plugins: [pinia, router] } })
    await flushPromises()
    return wrapper
  }

  async function type(wrapper: VueWrapper, text: string) {
    await wrapper.get('[data-test="search-input"]').setValue(text)
    await flushPromises()
  }

  const input = (w: VueWrapper) => w.get('[data-test="search-input"]').element
  const rows = (w: VueWrapper) => w.findAll('[role="option"]')
  const activeRow = (w: VueWrapper) => w.find('[role="option"][aria-selected="true"]')

  it('arrow_keys_move_the_active_option_and_wrap', async () => {
    const wrapper = await open()
    await type(wrapper, 'i') // "Build login page", "Fix navbar", and commands
    const all = rows(wrapper)
    expect(all.length).toBeGreaterThan(2)
    expect(activeRow(wrapper).element).toBe(all[0].element) // the first is active

    press(input(wrapper), 'ArrowDown')
    await flushPromises()
    expect(activeRow(wrapper).element).toBe(rows(wrapper)[1].element)

    press(input(wrapper), 'ArrowUp')
    press(input(wrapper), 'ArrowUp') // past the first: round to the last
    await flushPromises()
    expect(activeRow(wrapper).element).toBe(rows(wrapper).at(-1)!.element)

    press(input(wrapper), 'ArrowDown') // past the last: round to the first
    await flushPromises()
    expect(activeRow(wrapper).element).toBe(rows(wrapper)[0].element)

    // Home and End move only with Ctrl: alone they move the caret in the field
    press(input(wrapper), 'End')
    await flushPromises()
    expect(activeRow(wrapper).element).toBe(rows(wrapper)[0].element)
    press(input(wrapper), 'End', { ctrl: true })
    await flushPromises()
    expect(activeRow(wrapper).element).toBe(rows(wrapper).at(-1)!.element)
    press(input(wrapper), 'Home', { ctrl: true })
    await flushPromises()
    expect(activeRow(wrapper).element).toBe(rows(wrapper)[0].element)

    // a new query starts again at the first
    press(input(wrapper), 'ArrowDown')
    await type(wrapper, 'ix')
    expect(activeRow(wrapper).element).toBe(rows(wrapper)[0].element)
    // the focus never left the field
    expect(document.activeElement).toBe(input(wrapper))
  })

  it('the_input_names_the_active_option', async () => {
    const wrapper = await open()
    await type(wrapper, 'i')
    const field = wrapper.get('[data-test="search-input"]')
    expect(field.attributes('role')).toBe('combobox')
    expect(field.attributes('aria-expanded')).toBe('true')
    expect(field.attributes('aria-controls')).toBe('palette-list')
    expect(wrapper.get('#palette-list').attributes('role')).toBe('listbox')
    expect(field.attributes('aria-activedescendant')).toBe(activeRow(wrapper).attributes('id'))
    press(input(wrapper), 'ArrowDown')
    await flushPromises()
    expect(field.attributes('aria-activedescendant')).toBe('palette-opt-1')
    expect(activeRow(wrapper).attributes('id')).toBe('palette-opt-1')
    // the rows sit in groups named for their kind
    const groups = wrapper.findAll('[role="group"]').map((g) => g.attributes('aria-label'))
    expect(groups).toEqual(expect.arrayContaining(['Tasks', 'Commands']))
  })

  it('enter_starts_a_timed_open_task', async () => {
    const wrapper = await open()
    await type(wrapper, 'login')
    press(input(wrapper), 'Enter')
    await flushPromises()
    const timer = useTimerStore()
    expect(timer.runningEntries.map((e) => e.taskId)).toEqual([loginTaskId])
    expect(useUiStore().searchOpen).toBe(false)
    expect(router.currentRoute.value.path).toBe('/') // started, not opened
  })

  it('switches from the running task to the one chosen', async () => {
    const timer = useTimerStore()
    await timer.start(navbarTaskId, '')
    const wrapper = await open()
    await type(wrapper, 'login')
    press(input(wrapper), 'Enter')
    await flushPromises()
    expect(timer.runningEntries.map((e) => e.taskId)).toEqual([loginTaskId])
  })

  it('alt_enter_opens_the_task', async () => {
    const wrapper = await open()
    await type(wrapper, 'login')
    press(input(wrapper), 'Enter', { alt: true })
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${loginTaskId}/edit`)
    expect(useTimerStore().runningEntries).toHaveLength(0)
    expect(useViewStore().selectedProjectId).toBe(projectId)
    expect(useUiStore().searchOpen).toBe(false)
  })

  it('enter_opens_a_done_task_instead_of_starting_it', async () => {
    const repo = await getRepository()
    await repo.setTaskDone(loginTaskId, true)
    const todo = await repo.createTask({ projectId, title: 'Call the bank', taskType: 'todo' })
    const wrapper = await open()
    await type(wrapper, 'login')
    press(input(wrapper), 'Enter')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${loginTaskId}/edit`)
    expect(useTimerStore().runningEntries).toHaveLength(0)

    // a task that tracks no time opens too
    wrapper.unmount()
    const again = await open()
    await type(again, 'bank')
    press(input(again), 'Enter')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${todo.id}/edit`)
    expect(useTimerStore().runningEntries).toHaveLength(0)
  })

  it('a_refused_start_shows_a_toast_and_keeps_the_palette_usable', async () => {
    // a generic failure: a translated toast, the palette stays open and usable
    const timer = useTimerStore()
    const start = vi.spyOn(timer, 'start').mockRejectedValue(new Error('disk full'))
    const wrapper = await open()
    await type(wrapper, 'login')
    press(input(wrapper), 'Enter')
    await flushPromises()
    expect(useToastsStore().items.map((t) => t.message)).toEqual([
      'Could not start the timer: disk full',
    ])
    expect(useUiStore().searchOpen).toBe(true)
    press(input(wrapper), 'Enter', { alt: true }) // still usable: Alt+Enter opens the task
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${loginTaskId}/edit`)
    start.mockRestore()
  })

  it('leaves a read-only refusal to the upgrade window: no toast, the palette open', async () => {
    const { readOnlyTask, applyPlan } = await readOnlyWorld()
    await applyPlan()
    const wrapper = await open()
    await type(wrapper, 'read-only')
    expect(activeRow(wrapper).text()).toContain('Read-only')
    press(input(wrapper), 'Enter')
    await flushPromises()
    expect(usePlanStore().upgradeFor).toBe('read-only')
    expect(useToastsStore().items).toEqual([])
    expect(useTimerStore().runningEntries.map((e) => e.taskId)).not.toContain(readOnlyTask.id)
    expect(useUiStore().searchOpen).toBe(true)
    expect(document.activeElement).toBe(input(wrapper))
  })

  it('a_command_row_shows_its_shortcut_and_runs', async () => {
    const wrapper = await open()
    await type(wrapper, 'keyboard')
    const row = rows(wrapper).find((r) => r.text().includes('Keyboard shortcuts'))!
    const shown = formatBindingText('mod-slash', isMacPlatform())
    expect(row.get('kbd').text()).toBe(shown)
    expect(row.attributes('aria-keyshortcuts')).toBe(isMacPlatform() ? 'Meta+/' : 'Control+/')

    await row.trigger('click')
    await flushPromises()
    const ui = useUiStore()
    expect(ui.searchOpen).toBe(false) // the palette closes first
    expect(ui.shortcutsOpen).toBe(true)
  })

  it('lists no command that cannot run here, nor the palette itself', async () => {
    const wrapper = await open()
    const text = rows(wrapper).map((r) => r.text())
    expect(text.some((t) => t.includes('Quit'))).toBe(false) // desktop only
    expect(text.some((t) => t.includes('Command palette'))).toBe(false)
    expect(text.some((t) => t.includes('Keyboard shortcuts'))).toBe(true)
  })

  it('opens a project on the task list', async () => {
    const wrapper = await open()
    await router.push('/settings')
    await type(wrapper, 'website')
    const row = rows(wrapper).find((r) => r.text().includes('Website'))!
    await row.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
    expect(useViewStore().selectedProjectId).toBe(projectId)
  })

  it('finds a task by name, shows its context and marks the match', async () => {
    const wrapper = await open()
    await type(wrapper, 'login')
    const found = rows(wrapper).filter((r) => r.text().includes('login'))
    expect(found).toHaveLength(1)
    expect(found[0].text()).toContain('Acme') // shows context
    expect(found[0].get('mark').text()).toBe('login')
  })

  it('finds a task by the text in its task fields', async () => {
    const repo = await getRepository()
    const field = await repo.createTaskField({ workspaceId: 'w1', label: 'Ticket', type: 'text' })
    await repo.setTaskFieldValue(loginTaskId, field.id, 'ACME-4711')
    const wrapper = await open()
    await type(wrapper, 'acme-47')
    const found = rows(wrapper)
    expect(found).toHaveLength(1)
    expect(found[0].text()).toContain('Build login page')
  })

  it('shows the Linear identifier on a hit that came from an issue', async () => {
    const repo = await getRepository()
    await repo.createTaskFromIssue(
      { projectId, title: 'Fix login flow' },
      {
        source: 'linear',
        externalId: 'uuid-1',
        identifier: 'ENG-214',
        url: 'https://linear.app/acme/issue/ENG-214',
      },
    )
    const wrapper = await open()
    await type(wrapper, 'login')
    const linked = rows(wrapper).find((r) => r.text().includes('Fix login flow'))!
    expect(linked.find('[data-test="task-link-badge"]').text()).toContain('ENG-214')
    expect(linked.find('[data-test="linear-logo"]').exists()).toBe(true)
    // the row itself acts, so the badge must not be a nested anchor
    expect(linked.find('[data-test="task-link-badge"]').element.tagName).toBe('SPAN')
    const plain = rows(wrapper).find((r) => r.text().includes('Build login page'))!
    expect(plain.find('[data-test="task-link-badge"]').exists()).toBe(false)
  })

  it('finds a task by the identifier of the issue it came from', async () => {
    const repo = await getRepository()
    await repo.createTaskFromIssue(
      { projectId, title: 'Fix login flow' },
      {
        source: 'linear',
        externalId: 'uuid-1',
        identifier: 'ENG-214',
        url: 'https://linear.app/acme/issue/ENG-214',
      },
    )
    await repo.createTaskFromIssue(
      { projectId, title: 'Rotate keys' },
      {
        source: 'github',
        externalId: 'gh-7',
        identifier: 'app#42',
        url: 'https://github.com/acme/app/issues/42',
      },
    )
    const wrapper = await open()
    for (const q of ['eng-214', '214']) {
      await type(wrapper, q)
      expect(rows(wrapper).map((r) => r.text())).toEqual([
        expect.stringContaining('Fix login flow'),
      ])
    }
    await type(wrapper, '#42')
    expect(rows(wrapper).map((r) => r.text())).toEqual([expect.stringContaining('Rotate keys')])
  })

  it('shows an empty state when nothing matches', async () => {
    const wrapper = await open()
    await type(wrapper, 'zzzzz')
    expect(wrapper.find('[data-test="search-empty"]').exists()).toBe(true)
    expect(rows(wrapper)).toHaveLength(0)
    const field = wrapper.get('[data-test="search-input"]')
    expect(field.attributes('aria-expanded')).toBe('false')
    expect(field.attributes('aria-activedescendant')).toBeUndefined()
  })

  it('keeps the focus in the field: rows are not Tab stops', async () => {
    const wrapper = await open()
    await type(wrapper, 'i')
    expect(rows(wrapper).length).toBeGreaterThan(1)
    for (const r of rows(wrapper)) expect(r.attributes('tabindex')).toBeUndefined()
    expect(document.activeElement).toBe(input(wrapper))
  })
})
