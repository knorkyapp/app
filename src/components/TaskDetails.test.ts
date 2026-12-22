import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached as baseMountAttached } from '@/components/ui/dialogTesting'
import { page } from '@/components/ui/menuTesting'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTasksStore } from '@/stores/tasks'
import { useSettingsStore } from '@/stores/settings'
import { useToastsStore } from '@/stores/toasts'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useAccountStore } from '@/stores/account'
import { useSyncStore, type SyncStatusView } from '@/stores/sync'
import type { Client, Project, Workspace } from '@/domain/types'
import {
  issueProvidersKey,
  type ExternalIssue,
  type IssueProvider,
} from '@/integrations/issues/types'
import TaskDetails from './TaskDetails.vue'
import type { Task } from '@/domain/types'
import { withTestRouter } from '@/components/ui/routerTesting'

// what it renders asks for a router; a test that needs routes brings its own
const mountAttached = withTestRouter(baseMountAttached)

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

function makeTask(over: Partial<Task> = {}): Task {
  return {
    id: 't1',
    projectId: 'p1',
    parentId: null,
    title: 'Build',
    estimateMinutes: null,
    billable: true,
    done: false,
    taskType: 'timed',
    dueDate: null,
    starred: false,
    myDay: null,
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '2026-06-09T10:00:00.000Z',
    updatedAt: '2026-06-09T10:00:00.000Z',
    deletedAt: null,
    ...over,
  }
}

/** The issue the fake providers answer "#ENG-555" with. */
function issue(title: string): ExternalIssue {
  return {
    source: 'linear',
    externalId: 'uuid-1',
    identifier: 'ENG-555',
    title,
    url: 'https://linear.app/acme/issue/ENG-555',
    stateName: 'Todo',
    status: null,
    kind: 'issue',
  }
}

function providers(found: ExternalIssue): Record<'linear' | 'github', IssueProvider> {
  const fake = (id: IssueProvider['id']): IssueProvider => ({
    id,
    configuration: async () => 'ready',
    search: async () => [],
    suggest: async () => [],
    get: async () => null,
    resolve: async () => (id === 'linear' ? [found] : []),
  })
  return { linear: fake('linear'), github: fake('github') }
}

/** A task that really exists in the repository — connecting renames it. */
async function seedTask(title: string): Promise<Task> {
  const repo = await getRepository()
  const p = await repo.createProject({ name: 'Web', color: '#00ff00', workspaceId: 'w1' })
  return repo.createTask({ projectId: p.id, title })
}

async function describedTask(notes: string): Promise<Task> {
  __setRepository(createMemoryAdapter())
  const repo = await getRepository()
  const p = await repo.createProject({ name: 'Web', color: '#00ff00', workspaceId: 'w1' })
  return repo.createTask({ projectId: p.id, title: 'Build', notes })
}

async function storedTitle(taskId: string): Promise<string | undefined> {
  const repo = await getRepository()
  const all = await repo.listTasks({ includeDone: true })
  return all.find((t) => t.id === taskId)?.title
}

/** Mount, press Connect, and settle — the state every title test starts from. */
async function connect(task: Task, found: ExternalIssue) {
  const wrapper = mountAttached(TaskDetails, {
    props: { task },
    global: { provide: { [issueProvidersKey as symbol]: providers(found) } },
  })
  await flushPromises()
  await wrapper.find('[data-test="issue-connect"]').trigger('click')
  await flushPromises()
  return wrapper
}

describe('TaskDetails', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => __setRepository(null))

  it('shows the creation date and current description', async () => {
    const task = await describedTask('hello')
    const wrapper = mountAttached(TaskDetails, { props: { task } })
    // the text is not there yet: nothing to click into, so nothing to save over it
    expect(wrapper.find('[data-test="md-empty"]').exists()).toBe(false)
    await flushPromises()
    expect(wrapper.find('[data-test="drawer-created"]').text()).toMatch(/\d{2}\/\d{2}\/\d{4}/)
    // the description is rendered markdown until it is clicked into
    expect(wrapper.find('[data-test="md-view"]').text()).toBe('hello')
    expect(wrapper.find('[data-test="md-input"]').exists()).toBe(false)
  })

  it('links a to-do to the note it was made from, and says nothing for a plain task', async () => {
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
    const note = await repo.createNote({
      workspaceId: ws.id,
      clientId: null,
      projectId: null,
      type: 'normal',
      title: 'Kickoff',
      body: '',
      noteDate: '2026-12-17',
    })
    const plain = mountAttached(TaskDetails, { props: { task: makeTask() } })
    await flushPromises()
    expect(plain.find('[data-test="task-note-link"]').exists()).toBe(false)

    const linked = mountAttached(TaskDetails, { props: { task: makeTask({ noteId: note.id }) } })
    await flushPromises()
    expect(linked.get('[data-test="task-note-link"]').text()).toBe('From note: Kickoff')
  })

  it("shows the task's own hourly rate, to override the client's", async () => {
    const wrapper = mountAttached(TaskDetails, {
      props: { task: makeTask({ hourlyRateCents: 9500 }) },
    })
    await wrapper.find('[data-test="task-fields-toggle"]').trigger('click')
    const input = wrapper.find<HTMLInputElement>('[data-test="task-rate-input"]')
    expect(input.element.value).toBe('95')
  })

  it('keeps the rate in a fields section below the description, closed at first', async () => {
    const wrapper = mountAttached(TaskDetails, { props: { task: makeTask() } })
    const toggle = wrapper.find('[data-test="task-fields-toggle"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[data-test="task-rate"]').exists()).toBe(false)

    const description = wrapper.find('[data-test="task-description"]').element
    const section = wrapper.find('[data-test="task-fields"]').element
    expect(description.compareDocumentPosition(section)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('[data-test="task-rate"]').exists()).toBe(true)
  })

  it('shows an Open status and no completion info for an open task', () => {
    const wrapper = mountAttached(TaskDetails, { props: { task: makeTask({ done: false }) } })
    expect(wrapper.find('[data-test="task-status"]').text()).toContain('Open')
    expect(wrapper.find('[data-test="task-completed"]').exists()).toBe(false)
    // the tracked total is not a completion detail: an open task is exactly the
    // one whose time you still need to correct, so it shows for both states
    expect(wrapper.find('[data-test="task-total"]').exists()).toBe(true)
  })

  async function mountReal(taskType: string) {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const wrapper = mountAttached(TaskDetails, { props: { task: { ...task, taskType } } })
    await flushPromises()
    return { wrapper, repo, task }
  }

  it('shows them on a timed task', async () => {
    const { wrapper } = await mountReal('timed')
    expect(wrapper.find('[data-test="task-total"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="history-add"]').exists()).toBe(true)
    await wrapper.find('[data-test="task-fields-toggle"]').trigger('click')
    expect(wrapper.find('[data-test="task-rate"]').exists()).toBe(true)
  })

  it('hides time, history and rate on a todo', async () => {
    const { wrapper } = await mountReal('todo')
    expect(wrapper.find('[data-test="task-total"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="history-empty"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="history-add"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="edit-time-modal"]').exists()).toBe(false)
    await wrapper.find('[data-test="task-fields-toggle"]').trigger('click')
    expect(wrapper.find('[data-test="task-rate"]').exists()).toBe(false)
  })

  it('keeps the created date and agent work on a todo', async () => {
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build', taskType: 'todo' })
    await repo.seedAgentWork([
      {
        id: 'a1',
        agent: 'claude-code',
        sessionId: 's1',
        day: '2026-10-29',
        taskId: task.id,
        projectId: null,
        model: 'claude-opus-5-5',
        startedAt: '2026-10-29T08:00:00.000Z',
        lastAt: '2026-10-29T09:00:00.000Z',
        workMs: 60 * 60_000,
        turns: 1,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    ])
    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()
    expect(wrapper.find('[data-test="drawer-created"]').text()).toMatch(/\d{2}\/\d{2}\/\d{4}/)
    expect(wrapper.find('[data-test="task-agent-work"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="agent-you-time"]').exists()).toBe(false)
  })

  it('names the time control fully, since its visible text is only the duration', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()

    const control = wrapper.find('[data-test="task-total"]')
    expect(control.attributes('aria-label')).toBe('Tracked today: 0m')
    // the edit affordance stands on its own rather than waiting for a hover
    expect(wrapper.find('.time-pencil').exists()).toBe(true)
  })

  it('opens the edit-time modal from the tracked total', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()

    expect(wrapper.find('[data-test="edit-time-modal"]').exists()).toBe(false)
    await wrapper.find('[data-test="task-total"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="edit-time-modal"]').exists()).toBe(true)

    await wrapper.find('[data-test="edit-time-close"]').trigger('click')
    expect(wrapper.find('[data-test="edit-time-modal"]').exists()).toBe(false)
  })

  it('reflects an applied time edit in the tracked total without a remount', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()
    expect(wrapper.find('[data-test="task-total"]').text()).toBe('0m')

    await wrapper.find('[data-test="task-total"]').trigger('click')
    await flushPromises()
    // the history is on the page already, so the dialog leaves it out
    const dialog = wrapper.find('[data-test="edit-time-modal"]')
    expect(dialog.find('.history').exists()).toBe(false)
    await dialog.find('[data-test="duration-field"]').setValue('2:30')
    await dialog.find('form').trigger('submit')

    // saving, reloading and refreshing the totals is a chain of reads whose
    // length is not what this test is about: wait for the number, not a count
    // of ticks (under a loaded full run, one flush was not always enough)
    await vi.waitFor(() => expect(wrapper.find('[data-test="task-total"]').text()).toBe('2h 30m'), {
      timeout: 5000,
    })
  })

  it('shows a Done badge, the last-worked date as completed, and total time', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const e = await repo.startTimer(task.id, '', 'test-device')
    const stopped = await repo.stopTimer(e.id, 0)
    // pin the last worked session to a known day (09:00 UTC stays that day in any tz)
    await repo.updateEntry(
      e.id,
      {
        startTime: '2026-07-01T08:00:00.000Z',
        endTime: '2026-07-01T09:00:00.000Z',
        note: '',
      },
      {
        startTime: stopped.startTime,
        endTime: stopped.endTime,
        note: stopped.note,
        taskId: task.id,
      },
    )

    // updatedAt is a different (earlier) date — completed must use last-worked, not updatedAt
    const done: Task = { ...task, done: true, updatedAt: '2026-06-10T12:00:00.000Z' }
    const wrapper = mountAttached(TaskDetails, { props: { task: done } })
    await flushPromises()

    expect(wrapper.find('[data-test="task-status"]').text()).toContain('Done')
    expect(wrapper.find('[data-test="task-completed"]').text()).toContain('07/01/2026')
    // that hour was another day: today's field leaves it out, the history keeps it
    expect(wrapper.find('[data-test="task-total"]').text()).toBe('0m')
    expect(wrapper.find('[data-test="history-total"]').text()).toBe('1h 0m 0s')
  })

  it('saves a changed description on blur', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build', notes: 'hello' })
    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()
    await wrapper.find('[data-test="md-view"]').trigger('click')
    const ta = wrapper.find('[data-test="md-input"]')
    await ta.setValue('updated notes')
    await ta.trigger('blur')
    await flushPromises()
    expect(await repo.taskDescription(task.id)).toBe('updated notes')
  })

  describe('a description changed on another device', () => {
    async function opened() {
      const task = await describedTask('old')
      const repo = await getRepository()
      const wrapper = mountAttached(TaskDetails, { props: { task } })
      await flushPromises()
      const fromElsewhere = async (notes: string) => {
        await repo.updateTask({ ...task, notes }, { ...task, notes: 'old' })
        useSyncStore().announceReload(new Set(['tasks'] as const))
        await flushPromises()
      }
      return { task, repo, wrapper, fromElsewhere }
    }

    it('shows here, and is not written over by a look into the field', async () => {
      const { task, repo, wrapper, fromElsewhere } = await opened()
      await fromElsewhere('new')
      expect(wrapper.find('[data-test="md-view"]').text()).toBe('new')
      await wrapper.find('[data-test="md-view"]').trigger('click')
      await wrapper.find('[data-test="md-input"]').trigger('blur')
      await flushPromises()
      expect(await repo.taskDescription(task.id)).toBe('new')
    })

    it('leaves words typed here and not saved yet alone', async () => {
      const { wrapper, fromElsewhere } = await opened()
      await wrapper.find('[data-test="md-view"]').trigger('click')
      const field = wrapper.find('[data-test="md-input"]')
      await field.setValue('typing')
      await fromElsewhere('new')
      expect((field.element as HTMLTextAreaElement).value).toBe('typing')
    })
  })

  it('does not save when the description is unchanged', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build', notes: 'hello' })
    const store = useTasksStore()
    store.lookup.set(task.id, task) // seed store with original task
    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()
    await wrapper.find('[data-test="md-view"]').trigger('click')
    await wrapper.find('[data-test="md-input"]').trigger('blur')
    await flushPromises()
    expect(store.lookup.get(task.id)?.updatedAt).toBe(task.updatedAt) // untouched
  })

  it('renames the task on title blur (click-to-edit)', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()
    const label = wrapper.find('[data-test="drawer-title"]')
    expect(label.text()).toBe('Build')
    await label.trigger('click')
    const editor = wrapper.find('[data-test="drawer-title"]')
    await editor.setValue('Build login')
    await editor.trigger('blur')
    await flushPromises()
    expect(useTasksStore().lookup.get(task.id)?.title).toBe('Build login')
  })

  it('does not rename to an empty title (reverts)', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()
    await wrapper.find('[data-test="drawer-title"]').trigger('click')
    await wrapper.find('[data-test="drawer-title"]').setValue('   ')
    await wrapper.find('[data-test="drawer-title"]').trigger('blur')
    await flushPromises()
    expect(wrapper.find('[data-test="drawer-title"]').text()).toBe('Build')
  })

  it('selecting a tag in the picker persists it onto the task', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const tag = await repo.createTag({ workspaceId: 'w1', name: 'urgent', color: '#ff0000' })

    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()

    await wrapper.find('[data-test="tag-add-open"]').trigger('click')
    await flushPromises() // the popover renders its content a tick later
    await page().find(`[data-test="tag-option-${tag.id}"]`).trigger('click')
    await flushPromises()

    expect(useTasksStore().lookup.get(task.id)?.tagIds).toEqual([tag.id])
  })

  it('toasts when persisting a tag change fails, instead of failing silently', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const tag = await repo.createTag({ workspaceId: 'w1', name: 'urgent', color: '#ff0000' })

    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()

    vi.spyOn(repo, 'updateTask').mockRejectedValue(new Error('locked'))
    const toastSpy = vi.spyOn(useToastsStore(), 'show')

    await wrapper.find('[data-test="tag-add-open"]').trigger('click')
    await flushPromises() // the popover renders its content a tick later
    await page().find(`[data-test="tag-option-${tag.id}"]`).trigger('click')
    await flushPromises()

    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('locked') }),
    )
  })

  it('shows a history empty state when the task has no entries', async () => {
    __setRepository(createMemoryAdapter())
    const wrapper = mountAttached(TaskDetails, { props: { task: makeTask() } })
    await flushPromises()
    expect(wrapper.find('[data-test="history-empty"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="history-list"]').exists()).toBe(false)
  })

  it('shows a link badge for a task created from an issue', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Web', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTaskFromIssue(
      { projectId: p.id, title: 'Fix login' },
      {
        source: 'linear',
        externalId: 'uuid-1',
        identifier: 'ENG-214',
        url: 'https://linear.app/acme/issue/ENG-214',
      },
    )

    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()

    const badge = wrapper.find('[data-test="task-link-badge"]')
    expect(badge.text()).toContain('ENG-214')
    expect(badge.attributes('href')).toBe('https://linear.app/acme/issue/ENG-214')
  })

  it('shows no badge for a task with no link', async () => {
    __setRepository(createMemoryAdapter())
    const wrapper = mountAttached(TaskDetails, { props: { task: makeTask() } })
    await flushPromises()
    expect(wrapper.find('[data-test="task-link-badge"]').exists()).toBe(false)
  })

  describe('after connecting an issue', () => {
    it('takes the reference out of the title', async () => {
      const task = await seedTask('Fix login #ENG-555')
      // same title on both sides, so the cleanup is all that happens
      await connect(task, issue('Fix login'))
      expect(await storedTitle(task.id)).toBe('Fix login')
    })

    it('leaves the title alone when the cleanup setting is off', async () => {
      useSettingsStore().stripIssueReference = false
      const task = await seedTask('Fix login #ENG-555')
      await connect(task, issue('Fix login #ENG-555'))
      expect(await storedTitle(task.id)).toBe('Fix login #ENG-555')
    })

    // two names for one piece of work: only the user knows which one they want
    // to read in their own task list
    it('asks before taking the issue title, and quotes both', async () => {
      const task = await seedTask('Fix login #ENG-555')
      const wrapper = await connect(task, issue('Fix the login flow'))

      const dialog = wrapper.find('[data-test="confirm-dialog"]')
      expect(dialog.text()).toContain('Use the Linear title?')
      expect(dialog.text()).toContain('Fix the login flow')
      // the title as it now stands, not the one the reference was still in
      expect(dialog.text()).toContain('Fix login')
      expect(await storedTitle(task.id)).toBe('Fix login')

      await wrapper.find('[data-test="confirm-ok"]').trigger('click')
      await flushPromises()
      expect(await storedTitle(task.id)).toBe('Fix the login flow')
      expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(false)
    })

    it('keeps the task title when the question is declined', async () => {
      const task = await seedTask('Fix login #ENG-555')
      const wrapper = await connect(task, issue('Fix the login flow'))

      await wrapper.find('[data-test="confirm-cancel"]').trigger('click')
      await flushPromises()
      expect(await storedTitle(task.id)).toBe('Fix login')
      expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(false)
    })

    it('asks nothing when the two titles already agree', async () => {
      const task = await seedTask('Fix login #ENG-555')
      const wrapper = await connect(task, issue('Fix login'))
      expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(false)
    })

    // the cleanup is what makes them agree — without it this would ask about a
    // difference the user never sees
    it('compares against the cleaned-up title, not the one it started with', async () => {
      const task = await seedTask('#ENG-555 Fix login')
      const wrapper = await connect(task, issue('Fix login'))
      expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(false)
      expect(await storedTitle(task.id)).toBe('Fix login')
    })
  })

  it('offers to connect the issue an unlinked title names', async () => {
    __setRepository(createMemoryAdapter())
    const wrapper = mountAttached(TaskDetails, {
      props: { task: makeTask({ title: 'Fix login #ENG-555' }) },
    })
    await flushPromises()
    expect(wrapper.find('[data-test="issue-connect"]').text()).toContain('#ENG-555')
  })

  // the badge is what this space says once the link exists; offering the
  // title's issue again would be an offer already taken. More links can follow.
  it('stops offering the title’s issue once it is linked, and keeps "Link"', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Web', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTaskFromIssue(
      { projectId: p.id, title: 'Fix login #ENG-214' },
      {
        source: 'linear',
        externalId: 'uuid-1',
        identifier: 'ENG-214',
        url: 'https://linear.app/acme/issue/ENG-214',
      },
    )

    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()
    expect(wrapper.find('[data-test="task-link-badge"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="issue-connect"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="issue-link-start"]').exists()).toBe(true)
  })

  it('shows a badge for each link, and still offers another', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Web', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTaskFromIssue(
      { projectId: p.id, title: 'Fix login' },
      {
        source: 'linear',
        externalId: 'uuid-1',
        identifier: 'ENG-214',
        url: 'https://linear.app/acme/issue/ENG-214',
      },
    )
    await repo.linkTask(task.id, {
      source: 'github',
      externalId: 'acme/web#42',
      identifier: 'web#42',
      url: 'https://github.com/acme/web/issues/42',
    })

    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()
    const badges = wrapper.findAll('[data-test="task-link-badge"]')
    expect(badges.map((b) => b.text())).toEqual(['ENG-214', 'web#42'])
    expect(wrapper.find('[data-test="issue-link-start"]').exists()).toBe(true)
  })

  it('puts the link offer in the row of pills, beside the tags', async () => {
    __setRepository(createMemoryAdapter())
    const task = await seedTask('Login bug')
    const wrapper = mountAttached(TaskDetails, { props: { task } })
    await flushPromises()
    expect(wrapper.find('[data-test="task-tags"] [data-test="issue-link-start"]').exists()).toBe(
      true,
    )
  })

  // a task typed without a reference is linked by ID, and the same question
  // about the title follows
  it('links a task by a typed ID and offers the issue title', async () => {
    __setRepository(createMemoryAdapter())
    const task = await seedTask('Login bug')
    const found = issue('Fix login')
    const wrapper = mountAttached(TaskDetails, {
      props: { task },
      global: { provide: { [issueProvidersKey as symbol]: providers(found) } },
    })
    await flushPromises()
    await wrapper.find('[data-test="issue-link-start"]').trigger('click')
    await wrapper.find('[data-test="issue-link-input"]').setValue('ENG-555')
    await wrapper.find('[data-test="issue-link-form"]').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[data-test="confirm-dialog"]').text()).toContain('Fix login')
    await wrapper.find('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(await storedTitle(task.id)).toBe('Fix login')
  })
})

describe('TaskDetails change history currency', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => __setRepository(null))

  async function rateHistory(clientCurrency: string | null) {
    __setRepository(createMemoryAdapter())
    const projects = useProjectsStore()
    const clients = useClientsStore()
    const workspaces = useWorkspacesStore()
    projects.loadAll = vi.fn().mockResolvedValue(undefined)
    projects.lookup = new Map([
      ['p1', { id: 'p1', workspaceId: 'w1', clientId: clientCurrency ? 'c1' : null } as Project],
    ])
    clients.lookup = new Map(
      clientCurrency ? [['c1', { id: 'c1', currency: clientCurrency } as Client]] : [],
    )
    workspaces.lookup = new Map([['w1', { id: 'w1', currency: 'CHF' } as Workspace]])
    useAccountStore().account = { subject: 'u1' } as never
    const sync = useSyncStore()
    sync.status = { state: 'online' } as SyncStatusView
    sync.history = vi.fn().mockResolvedValue([
      {
        seq: 1,
        deviceId: 'x',
        operation: 'PATCH',
        status: 'applied',
        changed: { hourly_rate_cents: 12000 },
        previous: { hourly_rate_cents: 10000 },
        clientTime: null,
        appliedAt: '2026-09-28T10:00:00.000Z',
      },
    ])
    const wrapper = mountAttached(TaskDetails, { props: { task: makeTask() } })
    await flushPromises()
    await wrapper.find('[data-test="change-history-toggle"]').trigger('click')
    await flushPromises()
    return wrapper.find('[data-test="change-row"]').text()
  }

  it('shows a rate change in the client currency', async () => {
    const text = await rateHistory('USD')
    expect(text).toMatch(/\$|USD/)
    expect(text).not.toMatch(/€|CHF/)
  })

  it('falls back to the workspace currency when there is no client', async () => {
    expect(await rateHistory(null)).toMatch(/CHF/)
  })
})
