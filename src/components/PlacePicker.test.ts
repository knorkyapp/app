import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref, type Ref } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import type { Place } from '@/domain/place'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useToastsStore } from '@/stores/toasts'
import { useWorkspacesStore } from '@/stores/workspaces'
import { axeViolations } from '@/a11y/axeTesting'
import { cleanUpAfterEach, mountAttached } from './ui/dialogTesting'
import { page } from './ui/menuTesting'
import PlacePicker from './PlacePicker.vue'

cleanUpAfterEach()

const color = '#3257e8'

// two workspaces: Work with a client, its projects and a project without one;
// Home with a client and no project at all
async function world() {
  const repo = createMemoryAdapter()
  __setRepository(repo)
  setActivePinia(createPinia())
  const work = await repo.createWorkspace({ name: 'Work', color })
  const home = await repo.createWorkspace({ name: 'Home', color })
  const acme = await repo.createClient({ workspaceId: work.id, name: 'Acme', color })
  const zoo = await repo.createClient({ workspaceId: home.id, name: 'Zoo', color })
  const site = await repo.createProject({
    workspaceId: work.id,
    clientId: acme.id,
    name: 'Site',
    color,
  })
  const garden = await repo.createProject({
    workspaceId: work.id,
    clientId: null,
    name: 'Garden',
    color,
  })
  await Promise.all([
    useWorkspacesStore().load(),
    useClientsStore().load(),
    useProjectsStore().load(),
  ])
  return { work, home, acme, zoo, site, garden }
}

let w: Awaited<ReturnType<typeof world>>
beforeEach(async () => {
  w = await world()
})

type Mode = { filter?: boolean; optional?: boolean; suggest?: boolean; hideWorkspace?: boolean }

function mountPicker(start: Place, mode: Mode = {}) {
  const place = ref(start) as Ref<Place>
  const wrapper = mountAttached(
    defineComponent({
      setup: () => () =>
        h(PlacePicker, {
          name: 'x',
          modelValue: place.value,
          'onUpdate:modelValue': (next: Place) => (place.value = next),
          workspaces: useWorkspacesStore().items,
          clients: useClientsStore().items,
          projects: useProjectsStore().items,
          ...mode,
        }),
    }),
  )
  const box = (name: string) => wrapper.find(`[data-test="x-${name}"]`)
  async function open(name: string): Promise<string[]> {
    if (box(name).attributes('aria-expanded') !== 'true') await box(name).trigger('click')
    await flushPromises()
    return page()
      .findAll(`[data-test="x-${name}-opt"]`)
      .map((o) => o.text())
  }
  async function pick(name: string, label: string): Promise<void> {
    await open(name)
    await page()
      .findAll(`[data-test="x-${name}-opt"]`)
      .find((o) => o.text() === label)!
      .trigger('click')
    await flushPromises()
  }
  return { wrapper, place, box, open, pick }
}

const at = (workspaceId: string, clientId: string | null, projectId: string | null): Place => ({
  workspaceId,
  clientId,
  projectId,
})

describe('the place picker', () => {
  it('offers clients and projects without one in the second box, under headings', async () => {
    const m = mountPicker(at(w.work.id, null, w.garden.id))
    expect(m.box('client').text()).toBe('Garden')
    expect(await m.open('client')).toEqual(['Acme', 'Garden', '＋ New client', '＋ New project'])
    const groups = page().findAll('[role="group"]')
    expect(groups.map((g) => g.attributes('aria-label'))).toEqual(['Clients', 'Projects'])
    expect(await axeViolations(document.body)).toEqual([])
  })

  it('shows the third box only once a client is chosen, with that client’s projects', async () => {
    const m = mountPicker(at(w.work.id, null, w.garden.id))
    expect(m.box('project').exists()).toBe(false)
    await m.pick('client', 'Acme')
    expect(await m.open('project')).toEqual(['No project', 'Site', '＋ New project'])
  })

  it('brings the clients of the workspace switched to, from a project without one', async () => {
    const m = mountPicker(at(w.work.id, null, w.garden.id))
    await m.pick('workspace', 'Home')
    expect(m.place.value).toEqual(at(w.home.id, null, null))
    expect(await m.open('client')).toEqual(['Zoo', '＋ New client', '＋ New project'])
  })

  it('goes on to the first thing below a pick when asked to', async () => {
    const m = mountPicker(at(w.home.id, w.zoo.id, null), { suggest: true })
    await m.pick('workspace', 'Work')
    expect(m.place.value).toEqual(at(w.work.id, w.acme.id, w.site.id))
    await m.pick('client', 'Garden')
    expect(m.place.value).toEqual(at(w.work.id, null, w.garden.id))
  })

  it('finds the client of a project given alone, as a note stores it', () => {
    const m = mountPicker(at(w.work.id, null, w.site.id))
    expect(m.box('client').text()).toBe('Acme')
    expect(m.box('project').text()).toBe('Site')
  })

  it('offers the workspace alone only where that is a place', async () => {
    const m = mountPicker(at(w.work.id, null, w.garden.id), { optional: true })
    await m.pick('client', 'No client or project')
    expect(m.place.value).toEqual(at(w.work.id, null, null))
  })

  it('as a filter offers "All" everywhere, and makes nothing', async () => {
    const m = mountPicker(at('', null, null), { filter: true })
    expect(m.box('workspace').text()).toBe('All workspaces')
    expect(await m.open('client')).toEqual(['All clients and projects', 'Acme', 'Zoo', 'Garden'])
    await m.pick('client', 'Acme')
    expect(m.place.value).toEqual(at(w.work.id, w.acme.id, null))
    expect(await m.open('project')).toEqual(['All projects', 'Site'])
  })

  it('makes a project in the chosen client, or without one, by the box it was asked in', async () => {
    const m = mountPicker(at(w.work.id, w.acme.id, null))
    await m.pick('project', '＋ New project')
    const field = m.wrapper.get('[data-test="x-new-name"]')
    await field.setValue('Shop')
    await field.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const shop = useProjectsStore().items.find((p) => p.name === 'Shop')!
    expect(shop.clientId).toBe(w.acme.id)
    expect(m.place.value).toEqual(at(w.work.id, w.acme.id, shop.id))

    await m.pick('client', '＋ New project')
    const second = m.wrapper.get('[data-test="x-new-name"]')
    await second.setValue('Attic')
    await second.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const attic = useProjectsStore().items.find((p) => p.name === 'Attic')!
    expect(attic.clientId).toBeNull()
    expect(m.place.value).toEqual(at(w.work.id, null, attic.id))
  })

  it('drops a name being typed when the workspace changes', async () => {
    const m = mountPicker(at(w.work.id, w.acme.id, null))
    await m.pick('client', '＋ New client')
    await m.wrapper.get('[data-test="x-new-name"]').setValue('Half')
    await m.pick('workspace', 'Home')
    expect(m.wrapper.find('[data-test="x-new-name"]').exists()).toBe(false)
  })

  // a create that answers only when told to
  async function slowProjects() {
    const repo = await getRepository()
    const real = repo.createProject.bind(repo)
    let go = () => {}
    const gate = new Promise<void>((resolve) => (go = resolve))
    const create = vi.spyOn(repo, 'createProject').mockImplementation(async (input) => {
      await gate
      return real(input)
    })
    return { create, go: () => go() }
  }
  async function typeName(m: ReturnType<typeof mountPicker>, text: string) {
    const field = m.wrapper.get('[data-test="x-new-name"]')
    await field.setValue(text)
    await field.trigger('keydown', { key: 'Enter' })
    return field
  }

  it('makes one project when Enter is pressed twice', async () => {
    const { create, go } = await slowProjects()
    const m = mountPicker(at(w.work.id, w.acme.id, null))
    await m.pick('project', '＋ New project')
    const field = await typeName(m, 'Shop')
    await field.trigger('keydown', { key: 'Enter' })
    go()
    await flushPromises()
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('keeps a workspace chosen while a project was still being made', async () => {
    const { go } = await slowProjects()
    const m = mountPicker(at(w.work.id, w.acme.id, null))
    await m.pick('project', '＋ New project')
    await typeName(m, 'Shop')
    await m.pick('workspace', 'Home')
    go()
    await flushPromises()
    expect(m.place.value).toEqual(at(w.home.id, null, null))
  })

  it('says so when it could not be made, and keeps the name', async () => {
    vi.spyOn(await getRepository(), 'createProject').mockRejectedValue(new Error('disk full'))
    const m = mountPicker(at(w.work.id, w.acme.id, null))
    await m.pick('project', '＋ New project')
    await typeName(m, 'Shop')
    await flushPromises()
    expect(
      useToastsStore()
        .items.map((toast) => toast.message)
        .join(),
    ).toContain('disk full')
    const field = m.wrapper.get<HTMLInputElement>('[data-test="x-new-name"]')
    expect(field.element.value).toBe('Shop')
  })

  it('does not take the Enter that accepts a word of an input method', async () => {
    const m = mountPicker(at(w.work.id, w.acme.id, null))
    await m.pick('project', '＋ New project')
    const field = m.wrapper.get('[data-test="x-new-name"]')
    await field.setValue('日')
    await field.trigger('keydown', { key: 'Enter', isComposing: true })
    await flushPromises()
    expect(m.wrapper.find('[data-test="x-new-name"]').exists()).toBe(true)
  })

  it('puts the cursor in the first project’s name, also when the client is stored late', async () => {
    const place = ref(at(w.work.id, null, null)) as Ref<Place>
    const wrapper = mountAttached(
      defineComponent({
        setup: () => () =>
          h(PlacePicker, {
            name: 'x',
            optional: true,
            modelValue: place.value,
            'onUpdate:modelValue': (next: Place) => setTimeout(() => (place.value = next), 20),
            workspaces: useWorkspacesStore().items,
            clients: useClientsStore().items,
            projects: useProjectsStore().items,
          }),
      }),
    )
    await wrapper.get('[data-test="x-client"]').trigger('click')
    const option = page().findAll('[data-test="x-client-opt"]')
    await option.find((o) => o.text() === '＋ New client')!.trigger('click')
    const field = wrapper.get('[data-test="x-new-name"]')
    await field.setValue('Nova')
    await field.trigger('keydown', { key: 'Enter' })
    await vi.waitFor(() => {
      const next = wrapper.get('[data-test="x-new-name"]').element
      expect(next.getAttribute('aria-label')).toBe('New project')
      expect(document.activeElement).toBe(next)
    })
  })

  it('offers every workspace’s clients still, after a pick in a filter without a workspace box', async () => {
    const m = mountPicker(at('', null, w.site.id), { filter: true, hideWorkspace: true })
    expect(m.box('client').text()).toBe('Acme')
    expect(await m.open('client')).toContain('Zoo')
  })
})
