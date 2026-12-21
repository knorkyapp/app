import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import Calendar from './index.vue'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

let taskId = ''

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/calendar', component: Calendar },
    { path: '/reports', component: { template: '<div />' } },
    { path: '/clients', component: { template: '<div />' } },
    { path: '/', component: { template: '<div />' } },
  ],
})

async function seed() {
  const repo = await getRepository()
  const c = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
  const p = await repo.createProject({
    name: 'Website',
    color: '#00ff00',
    clientId: c.id,
    workspaceId: 'w1',
  })
  const t = await repo.createTask({ projectId: p.id, title: 'Build login' })
  await repo.createEntry({
    taskId: t.id,
    startTime: new Date('2026-07-13T09:00:00').toISOString(),
    endTime: new Date('2026-07-13T10:00:00').toISOString(),
    note: '',
  })
  return t.id
}

async function mountPage(pinia: Pinia) {
  await router.push('/calendar')
  await router.isReady()
  // stub the calendar; a click emits select with the seeded task id
  const wrapper = mountAttached(Calendar, {
    global: {
      plugins: [pinia, router],
      stubs: {
        CalendarView: {
          props: ['events', 'shownView', 'shownDate'],
          template: `<div>
            <span data-test="shown">{{ shownView }} {{ shownDate }}</span>
            <button data-test="fake-next" @click="$emit('navigate', 'week', '2026-07-20')" />
            <button data-test="fake-month" @click="$emit('navigate', 'month', '2026-07-01')" />
            <span data-test="event-count">{{ events.length }}</span>
            <button data-test="fake-event" @click="$emit('select', '${taskId}')" />
            <button data-test="fake-day" @click="$emit('add-time', '2026-07-14', 600)" />
          </div>`,
          emits: ['select', 'add-time', 'navigate'],
        },
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('Calendar page', () => {
  let pinia: Pinia
  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    taskId = await seed()
  })

  it('keeps the shown week and view in the address, so Back returns to them', async () => {
    const wrapper = await mountPage(pinia)
    await wrapper.find('[data-test="fake-next"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ view: 'week', date: '2026-07-20' })
    await wrapper.find('[data-test="fake-month"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="shown"]').text()).toBe('month 2026-07-01')
    router.back()
    await flushPromises()
    expect(wrapper.find('[data-test="shown"]').text()).toBe('week 2026-07-20')
  })

  it('opens the task sidebar when a calendar event is selected', async () => {
    const wrapper = await mountPage(pinia)
    expect(wrapper.find('[data-test="fake-event"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="task-drawer"]').exists()).toBe(false)

    await wrapper.find('[data-test="fake-event"]').trigger('click')
    await flushPromises()

    const drawer = wrapper.find('[data-test="task-drawer"]')
    expect(drawer.exists()).toBe(true)
    // the title renders as plain text (click-to-edit)
    expect(drawer.find('[data-test="drawer-title"]').text()).toBe('Build login')
  })

  it('adds time to a task from a clicked day', async () => {
    const wrapper = await mountPage(pinia)
    await wrapper.find('[data-test="fake-day"]').trigger('click')
    await flushPromises()

    await wrapper.find('[data-test="add-day-time-task"]').trigger('click')
    await wrapper.find('[data-test="task-picker-input"]').setValue('login')
    await wrapper.find('[data-test="task-picker-result"]').trigger('click')
    await wrapper.find('[data-test="add-day-time-duration-hours"]').setValue('2')
    await wrapper.find('[data-test="add-day-time"]').trigger('submit')
    await flushPromises()

    const added = (await (await getRepository()).listEntriesByTask(taskId)).find(
      (e) => e.startTime === new Date('2026-07-14T10:00:00').toISOString(),
    )
    expect(added?.endTime).toBe(new Date('2026-07-14T12:00:00').toISOString())
    expect(wrapper.find('[data-test="add-day-time"]').exists()).toBe(false)
  })

  it('drops time deleted in the task drawer from the calendar', async () => {
    const wrapper = await mountPage(pinia)
    expect(wrapper.find('[data-test="event-count"]').text()).toBe('1')

    await wrapper.find('[data-test="fake-event"]').trigger('click')
    await flushPromises()
    const drawer = wrapper.find('[data-test="task-drawer"]')
    if (drawer.find('[data-test="history-toggle"]').exists())
      await drawer.find('[data-test="history-toggle"]').trigger('click')
    await drawer.find('[data-test="history-delete"]').trigger('click')
    await flushPromises()
    const ok = wrapper.find('[data-test="confirm-ok"]')
    if (ok.exists()) await ok.trigger('click')
    await flushPromises()

    expect(await (await getRepository()).listEntriesByTask(taskId)).toHaveLength(0)
    expect(wrapper.find('[data-test="event-count"]').text()).toBe('0')
  })
})
