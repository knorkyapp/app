// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useViewStore } from '@/stores/view'
import { defaultProjectId } from '@/domain/defaultProject'
import type { Project, Task } from '@/domain/types'

const push = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))

import { useGoToTask } from './useGoToTask'

const project = (id: string, clientId: string | null, workspaceId = 'w1') =>
  ({ id, name: id, color: '#000', clientId, workspaceId }) as Project
const task = (id: string, projectId: string) => ({ id, projectId, title: id }) as Task

describe('useGoToTask', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    push.mockReset()
    const projects = useProjectsStore()
    projects.items = [project('web', 'acme'), project('learn', null, 'w2')]
    projects.lookup = new Map(projects.items.map((p) => [p.id, p]))
    useTasksStore().lookup = new Map(
      [task('t1', 'web'), task('t2', 'learn'), task('t3', defaultProjectId('acme'))].map((t) => [
        t.id,
        t,
      ]),
    )
  })

  it("opens a client's task on its client and project", () => {
    const view = useViewStore()
    view.selectLooseProject('learn')

    useGoToTask()('t1')

    expect(view.selectedClientId).toBe('acme')
    expect(view.selectedProjectId).toBe('web')
    expect(view.selectedLooseProjectId).toBeNull()
    expect(view.highlightTaskId).toBe('t1')
    expect(push).toHaveBeenCalledWith('/')
  })

  /** The bug: with a client open, the task's project tab filtered that client's list to nothing. */
  it('opens a task of a project without a client on that project, leaving the open client', () => {
    const view = useViewStore()
    view.selectClient('other')

    useGoToTask()('t2')

    expect(view.selectedLooseProjectId).toBe('learn')
    expect(view.selectedClientId).toBeNull()
    expect(view.selectedProjectId).toBe('all')
    expect(view.selectedWorkspaceId).toBe('w2')
    expect(view.highlightTaskId).toBe('t2')
  })

  it("opens a task in a client's no-project on that client, loaded as a project or not", () => {
    const view = useViewStore()
    view.selectClient('other')

    useGoToTask()('t3')

    expect(view.selectedClientId).toBe('acme')
    expect(view.selectedProjectId).toBe(defaultProjectId('acme'))
  })
})
