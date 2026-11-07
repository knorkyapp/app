import { describe, it, expect, afterEach, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { i18n } from '@/i18n'
import ProjectSelect from './ProjectSelect.vue'
import AppDialog from '@/components/ui/AppDialog.vue'
import { POPOVER_LAYER } from '@/components/ui/layers'
import { mountAttached, pressEscape, settle } from '@/components/ui/dialogTesting'
import { fakeLayout, popupLeft } from '@/components/ui/layoutTesting'
import type { Project } from '@/domain/types'

// A list left open would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)
let undoLayout = () => {}
afterEach(() => {
  undoLayout()
  undoLayout = () => {}
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function project(id: string, name: string): Project {
  return {
    id,
    workspaceId: 'w1',
    clientId: null,
    name,
    color: '#1f9d57',
    hourlyRateCents: null,
    archived: false,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  } as Project
}

const projects = [
  project('p1', 'Website'),
  project('p2', 'Mobile app'),
  project('p3', 'Web shop'),
  project('p4', 'Accounting'),
]

/** ProjectSelect bound to a value, the way its parents use it. */
const Host = defineComponent({
  components: { ProjectSelect },
  setup() {
    const projectId = ref('p1')
    return { projectId, projects }
  },
  template: `<ProjectSelect v-model="projectId" :projects="projects" />`,
})

/** The same, inside a dialog: the list then lies over it. */
const InDialog = defineComponent({
  components: { AppDialog, ProjectSelect },
  setup() {
    const projectId = ref('p1')
    const open = ref(true)
    return { projectId, projects, open }
  },
  template: `
    <AppDialog v-if="open" hidden-title="New task" @close="open = false">
      <span data-test="dialog-body">New task</span>
      <ProjectSelect v-model="projectId" :projects="projects" />
    </AppDialog>`,
})

async function mountSelect() {
  const wrapper = mountAttached(Host)
  await settle()
  return wrapper
}

const field = (w: Awaited<ReturnType<typeof mountSelect>>) =>
  w.get<HTMLInputElement>('[data-test="issue-project"]')
const list = () => document.querySelector<HTMLElement>('[data-test="issue-project-list"]')
const options = () =>
  [...document.querySelectorAll<HTMLElement>('[data-test="issue-project-option"]')].map((o) =>
    o.textContent?.trim(),
  )
const highlighted = () =>
  document
    .querySelector('[data-test="issue-project-option"][data-highlighted]')
    ?.textContent?.trim()
const chosen = (w: Awaited<ReturnType<typeof mountSelect>>) =>
  (w.vm as unknown as { projectId: string }).projectId

async function key(w: Awaited<ReturnType<typeof mountSelect>>, k: string) {
  await field(w).trigger('keydown', { key: k })
  await settle()
}

describe('ProjectSelect', () => {
  it('shows the chosen project by name, in a field named for what it does', async () => {
    const wrapper = await mountSelect()
    expect(field(wrapper).element.value).toBe('Website')
    expect(field(wrapper).attributes('role')).toBe('combobox')
    const label = document.querySelector(`label[for="${field(wrapper).attributes('id')}"]`)
    expect(label?.textContent).toBe(i18n.global.t('issues.project'))
    expect(list()).toBeNull()
  })

  it('filters the list to the projects whose name holds what is typed', async () => {
    const wrapper = await mountSelect()
    await field(wrapper).setValue('web')
    await settle()
    expect(list()).not.toBeNull()
    expect(options()).toEqual(['Website', 'Web shop'])
    expect(document.querySelector('[data-test="issue-project-list"]')?.textContent).not.toContain(
      i18n.global.t('issues.noProjectMatch'),
    )
  })

  it('says so when nothing matches', async () => {
    const wrapper = await mountSelect()
    await field(wrapper).setValue('zzzz')
    await settle()
    expect(options()).toEqual([])
    expect(list()?.textContent).toContain(i18n.global.t('issues.noProjectMatch'))
  })

  it('picks with the keyboard alone: arrows move through the list, Enter picks', async () => {
    const wrapper = await mountSelect()
    field(wrapper).element.focus()
    await key(wrapper, 'ArrowDown') // opens the list on the chosen project
    expect(list()).not.toBeNull()
    expect(options()).toEqual(['Website', 'Mobile app', 'Web shop', 'Accounting'])
    expect(highlighted()).toBe('Website')

    await key(wrapper, 'ArrowDown')
    await key(wrapper, 'ArrowDown')
    expect(highlighted()).toBe('Web shop')
    await key(wrapper, 'Enter')

    expect(chosen(wrapper)).toBe('p3')
    expect(field(wrapper).element.value).toBe('Web shop')
    expect(list()).toBeNull()
    expect(document.activeElement).toBe(field(wrapper).element)
  })

  it('picks the first match of what was typed on Enter', async () => {
    const wrapper = await mountSelect()
    field(wrapper).element.focus()
    await field(wrapper).setValue('acc')
    await settle()
    await key(wrapper, 'Enter')
    expect(chosen(wrapper)).toBe('p4')
    expect(field(wrapper).element.value).toBe('Accounting')
  })

  it('closes on Escape without a change, the field showing the chosen project again', async () => {
    const wrapper = await mountSelect()
    field(wrapper).element.focus()
    await field(wrapper).setValue('mob')
    await settle()
    expect(list()).not.toBeNull()

    pressEscape(field(wrapper).element)
    await settle()

    expect(list()).toBeNull()
    expect(chosen(wrapper)).toBe('p1')
    expect(field(wrapper).element.value).toBe('Website')
    expect(document.activeElement).toBe(field(wrapper).element)
  })

  it('says to create a project first when there is none at all', async () => {
    const Empty = defineComponent({
      components: { ProjectSelect },
      setup: () => ({ projectId: ref('') }),
      template: `<ProjectSelect v-model="projectId" :projects="[]" />`,
    })
    const wrapper = mountAttached(Empty)
    await settle()
    await wrapper.get('[data-test="issue-project"]').trigger('click')
    await settle()
    const text = list()?.textContent ?? ''
    expect(text).toContain(i18n.global.t('issues.noProjects'))
    expect(text).not.toContain(i18n.global.t('issues.noProjectMatch'))
  })

  it('opens the whole list from the toggle and from a press on the field', async () => {
    const wrapper = await mountSelect()
    await wrapper.get('[data-test="issue-project-toggle"]').trigger('click')
    await settle()
    expect(options()).toHaveLength(4)
    expect(wrapper.get('[data-test="issue-project-toggle"]').attributes('aria-label')).toBe(
      i18n.global.t('issues.showProjects'),
    )
    pressEscape(field(wrapper).element)
    await settle()
    expect(list()).toBeNull()

    await field(wrapper).trigger('click')
    await settle()
    expect(options()).toHaveLength(4)
  })

  it('picks the project pressed in the list', async () => {
    const wrapper = await mountSelect()
    await field(wrapper).trigger('click')
    await settle()
    const mobile = [
      ...document.querySelectorAll<HTMLElement>('[data-test="issue-project-option"]'),
    ].find((o) => o.textContent?.includes('Mobile'))!
    mobile.click()
    await flushPromises()
    expect(chosen(wrapper)).toBe('p2')
  })

  it('floats the list over the page, at the popups’ layer, outside its own markup', async () => {
    const wrapper = await mountSelect()
    await field(wrapper).trigger('click')
    await settle()
    const content = list()!
    expect(wrapper.element.contains(content)).toBe(false)
    expect(content.style.zIndex).toBe(String(POPOVER_LAYER))
  })

  it('stays on a narrow screen, 8 px from its edge, when the field is near the edge', async () => {
    undoLayout = fakeLayout({
      width: 360,
      anchorLeft: 200,
      popWidth: 300,
      isAnchor: (el) => el.classList.contains('box'),
    })
    const wrapper = await mountSelect()
    await field(wrapper).trigger('click')
    await settle()
    // started at the field's left edge it would end at 500 px
    expect(popupLeft(list()!)).toBe(360 - 8 - 300)
    wrapper.unmount() // while the faked layout is still there for it to let go of
  })

  it('in a dialog, Escape closes the list alone; the next Escape is the dialog’s', async () => {
    const wrapper = mountAttached(InDialog)
    await settle()
    const input = document.querySelector<HTMLInputElement>('[data-test="issue-project"]')!
    input.focus()
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    await settle()
    expect(list()).not.toBeNull()

    pressEscape(input)
    await settle()
    expect(list()).toBeNull()
    expect(wrapper.find('[data-test="dialog-body"]').exists()).toBe(true)
    expect(document.activeElement).toBe(input)

    pressEscape(input)
    await settle()
    expect(document.querySelector('[data-test="dialog-body"]')).toBeNull()
  })
})
