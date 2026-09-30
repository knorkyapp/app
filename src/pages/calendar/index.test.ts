import { describe, it, expect, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import Calendar from './index.vue'

let taskId = ''

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/calendar', component: Calendar },
    { path: '/dashboard', component: { template: '<div />' } },
    { path: '/client', component: { template: '<div />' } },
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
  const wrapper = mount(Calendar, {
    global: {
      plugins: [pinia, router],
      stubs: {
        CalendarView: {
          template: `<button data-test="fake-event" @click="$emit('select', '${taskId}')" />`,
          emits: ['select'],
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
})
