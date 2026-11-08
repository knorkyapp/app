import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import {
  cleanUpAfterEach,
  mountAttached,
  pressEscape,
  pressTab,
  settle,
} from '@/components/ui/dialogTesting'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { i18n } from '@/i18n'
import { useSettingsStore } from '@/stores/settings'
import { useTasksStore } from '@/stores/tasks'
import AddDayTimeModal from './AddDayTimeModal.vue'

cleanUpAfterEach()

/** Local wall clock, so the tests never depend on the runner's time zone. */
const local = (d: number, h: number, min = 0) => new Date(2026, 9, d, h, min).toISOString()

let taskId = ''
let clientId = ''

// The task picker inside asks for the router.
const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/:any(.*)*', component: { template: '<div />' } }],
})

async function mountModal(startMinutes = 14 * 60, presetClientId: string | null = null) {
  const wrapper = mountAttached(AddDayTimeModal, {
    props: { dayKey: '2026-10-05', startMinutes, presetClientId },
    global: { plugins: [router] },
  })
  await flushPromises()
  return wrapper
}

async function pickTask(wrapper: Awaited<ReturnType<typeof mountModal>>) {
  await wrapper.find('[data-test="add-day-time-task"]').trigger('click')
  await wrapper.find('[data-test="task-picker-input"]').setValue('login')
  await wrapper.find('[data-test="task-picker-result"]').trigger('click')
}

async function typeDuration(
  wrapper: Awaited<ReturnType<typeof mountModal>>,
  hours: string,
  minutes: string,
) {
  await wrapper.find('[data-test="add-day-time-duration-hours"]').setValue(hours)
  await wrapper.find('[data-test="add-day-time-duration-minutes"]').setValue(minutes)
}

const save = (wrapper: Awaited<ReturnType<typeof mountModal>>) =>
  wrapper.find('[data-test="add-day-time-save"]')

describe('AddDayTimeModal', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    const settings = useSettingsStore()
    settings.locale = 'en'
    settings.timeFormat = '24h'
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
    const c = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: ws.id })
    clientId = c.id
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: c.id,
      workspaceId: ws.id,
    })
    taskId = (await repo.createTask({ projectId: p.id, title: 'Build login' })).id
    await useTasksStore().loadAll()
  })
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('opens the form at once, starting at the clicked hour', async () => {
    const wrapper = await mountModal(14 * 60 + 30)
    expect(wrapper.find('[data-test="add-day-time"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="task-picker"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="add-day-time-task"]').text()).toBe('Choose task')
    const value = (sel: string) => (wrapper.find(sel).element as HTMLInputElement).value
    expect(value('[data-test="add-day-time-start-hours"]')).toBe('14')
    expect(value('[data-test="add-day-time-start-minutes"]')).toBe('30')
  })

  it('fills in the duration of a span dragged out in the calendar', async () => {
    const wrapper = mountAttached(AddDayTimeModal, {
      props: { dayKey: '2026-10-05', startMinutes: 9 * 60 + 15, durationMs: 105 * 60_000 },
      global: { plugins: [router] },
    })
    await flushPromises()
    const value = (sel: string) => (wrapper.find(sel).element as HTMLInputElement).value
    expect(value('[data-test="add-day-time-duration-hours"]')).toBe('1')
    expect(value('[data-test="add-day-time-duration-minutes"]')).toBe('45')
    expect(wrapper.find('[data-test="add-day-time-ends"]').text()).toBe('Ends at 11:00')
  })

  it('adds hours and minutes typed by hand to the chosen task', async () => {
    const wrapper = await mountModal()
    await pickTask(wrapper)
    expect(wrapper.find('[data-test="task-picker"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="add-day-time-task"]').text()).toBe('Build login')

    await typeDuration(wrapper, '1', '30')
    expect(wrapper.find('[data-test="add-day-time-ends"]').text()).toBe('Ends at 15:30')
    await wrapper.find('[data-test="add-day-time"]').trigger('submit')
    await flushPromises()

    const entries = await (await getRepository()).listEntriesByTask(taskId)
    expect(entries).toHaveLength(1)
    expect(entries[0].startTime).toBe(local(5, 14))
    expect(entries[0].endTime).toBe(local(5, 15, 30))
    expect(wrapper.emitted('added')).toHaveLength(1)
  })

  it('starts where the user says, and takes minutes alone', async () => {
    const wrapper = await mountModal()
    await pickTask(wrapper)
    await wrapper.find('[data-test="add-day-time-start-hours"]').setValue('8')
    await wrapper.find('[data-test="add-day-time-start-minutes"]').setValue('15')
    await typeDuration(wrapper, '', '45')
    await wrapper.find('[data-test="add-day-time"]').trigger('submit')
    await flushPromises()

    const [entry] = await (await getRepository()).listEntriesByTask(taskId)
    expect(entry.startTime).toBe(local(5, 8, 15))
    expect(entry.endTime).toBe(local(5, 9))
  })

  it('new task is timed in a to-do project', async () => {
    const repo = await getRepository()
    for (const p of await repo.listAllProjects()) {
      await repo.updateProject({ ...p, defaultTaskType: 'todo' }, p)
    }
    const wrapper = await mountModal(14 * 60, clientId)
    await wrapper.find('[data-test="add-day-time-new-task"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="task-title-input"]').setValue('Sweep')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    await flushPromises()

    const made = (await repo.listTasks({ includeDone: true })).find((t) => t.title === 'Sweep')
    expect(made).toBeDefined()
    expect(made?.taskType).toBe('timed')
    // time goes onto the task, so the dialog offers no choice of type
    expect(wrapper.find('[data-test="task-type"]').exists()).toBe(false)
  })

  it('picker lists no to-dos', async () => {
    const repo = await getRepository()
    const [project] = await repo.listAllProjects()
    await repo.createTask({ projectId: project.id, title: 'Build sweep', taskType: 'todo' })
    await useTasksStore().loadAll()
    const wrapper = await mountModal()
    await wrapper.find('[data-test="add-day-time-task"]').trigger('click')
    await wrapper.find('[data-test="task-picker-input"]').setValue('build')
    const titles = wrapper.findAll('[data-test="task-picker-result"]').map((r) => r.text())
    expect(titles).toHaveLength(1)
    expect(titles[0]).toContain('Build login')
    expect(titles.join()).not.toContain('sweep')
  })

  it('adds nothing until a task is chosen', async () => {
    const wrapper = await mountModal()
    await typeDuration(wrapper, '2', '0')
    expect(save(wrapper).attributes('disabled')).toBeDefined()
    await wrapper.find('[data-test="add-day-time"]').trigger('submit')
    await flushPromises()
    expect(wrapper.emitted('added')).toBeUndefined()
  })

  it('says which numbers a field takes, in German', async () => {
    i18n.global.locale.value = 'de'
    const wrapper = await mountModal()
    await pickTask(wrapper)
    await typeDuration(wrapper, '1', '75')

    expect(wrapper.find('[data-test="add-day-time-duration-invalid"]').text()).toBe(
      'Stunden von 0 bis 24, Minuten von 0 bis 59.',
    )
    expect(wrapper.find('[data-test="add-day-time-start-invalid"]').exists()).toBe(false)
    expect(save(wrapper).attributes('disabled')).toBeDefined()
  })

  it('labels the fields in German', async () => {
    i18n.global.locale.value = 'de'
    const wrapper = await mountModal()
    const text = wrapper.text()
    for (const word of [
      'Aufgabe wählen',
      'Beginn',
      'Stunde',
      'Minute',
      'Dauer',
      'Stunden',
      'Minuten',
    ])
      expect(text).toContain(word)
  })

  it('refuses time that would run past midnight, and says so in German', async () => {
    i18n.global.locale.value = 'de'
    const wrapper = await mountModal(23 * 60)
    await pickTask(wrapper)
    await typeDuration(wrapper, '2', '0')

    expect(wrapper.find('[data-test="add-day-time-past-midnight"]').text()).toContain('Mitternacht')
    expect(save(wrapper).attributes('disabled')).toBeDefined()
    await wrapper.find('[data-test="add-day-time"]').trigger('submit')
    await flushPromises()
    expect(await (await getRepository()).listEntriesByTask(taskId)).toHaveLength(0)
  })

  it('makes a new task and adds the time to it', async () => {
    const wrapper = await mountModal(10 * 60, clientId)
    await wrapper.find('[data-test="add-day-time-new-task"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="task-client"]').text()).toContain('Acme')

    await wrapper.find('[data-test="task-title-input"]').setValue('Call with Acme')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="task-create"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="add-day-time-task"]').text()).toBe('Call with Acme')

    await typeDuration(wrapper, '0', '30')
    await wrapper.find('[data-test="add-day-time"]').trigger('submit')
    await flushPromises()

    const repo = await getRepository()
    const created = (await repo.listTasks({ includeDone: true })).find(
      (t) => t.title === 'Call with Acme',
    )
    const [entry] = await repo.listEntriesByTask(created!.id)
    expect(entry.startTime).toBe(local(5, 10))
    expect(entry.endTime).toBe(local(5, 10, 30))
  })

  it('shows "New task" in German', async () => {
    i18n.global.locale.value = 'de'
    const wrapper = await mountModal()
    expect(wrapper.find('[data-test="add-day-time-new-task"]').text()).toBe('Neue Aufgabe')
  })

  it('keeps the form when the task search is closed', async () => {
    const wrapper = await mountModal()
    await wrapper.find('[data-test="add-day-time-task"]').trigger('click')
    pressEscape(wrapper.get('[data-test="task-picker-input"]').element)
    await settle()

    expect(wrapper.find('[data-test="task-picker"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="add-day-time"]').exists()).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('closes on Escape in the form', async () => {
    const wrapper = await mountModal()
    pressEscape(wrapper.get('[data-test="add-day-time-duration-hours"]').element)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})

describe('AddDayTimeModal, keyboard', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    useSettingsStore().locale = 'en'
  })

  async function openFrom(opener: HTMLElement) {
    document.body.appendChild(opener)
    opener.focus()
    const wrapper = await mountModal()
    await settle()
    return wrapper
  }

  it('is a dialog named by its title, with the cursor in the duration', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const dlg = document.querySelector('[role="dialog"]')!
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toContain(
      'Add time',
    )
    expect(document.activeElement).toBe(
      wrapper.get('[data-test="add-day-time-duration-hours"]').element,
    )
  })

  it('keeps Tab inside: from Cancel it comes round to the close button', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    // Save is disabled until a task is picked, so Cancel is the last stop
    const cancel = wrapper.get('[data-test="add-day-time-cancel"]').element as HTMLElement
    cancel.focus()
    pressTab(cancel)
    expect(document.activeElement).toBe(wrapper.get('[data-test="add-day-time-close"]').element)
    expect(wrapper.get('[data-test="add-day-time-close"]').attributes('aria-label')).toBe('Close')
    pressTab(wrapper.get('[data-test="add-day-time-close"]').element, { shift: true })
    expect(document.activeElement).toBe(cancel)
  })

  it('closes on Escape and gives the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    const wrapper = await openFrom(opener)
    pressEscape(wrapper.get('[data-test="add-day-time-duration-hours"]').element)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
    expect(document.activeElement).toBe(opener)
  })

  it('Escape in the task search closes only the search, and the focus returns to its button', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const pick = wrapper.get('[data-test="add-day-time-task"]').element as HTMLElement
    pick.focus()
    await wrapper.get('[data-test="add-day-time-task"]').trigger('click')
    await settle()
    expect(document.activeElement).toBe(wrapper.get('[data-test="task-picker-input"]').element)
    pressEscape(wrapper.get('[data-test="task-picker-input"]').element)
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.find('[data-test="task-picker"]').exists()).toBe(false)
    expect(document.activeElement).toBe(pick)
  })
})
