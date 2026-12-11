import { vi } from 'vitest'
import type { Limits } from '@/capabilities/editableSet'
import type { AccountAnswer } from '@/capabilities/accountAnswer'
import type { Project, Task, Workspace } from '@/domain/types'
import { useAccountStore } from '@/stores/account'
import { usePlanStore } from '@/stores/plan'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useWorkspacesStore } from '@/stores/workspaces'

export const FREE_LIMITS: Limits = { workspaces: 1, clients: 1, projects: 1, tasks: null }

/** The answer the server gives for an account with `limits`. */
export function planAnswer(limits: Limits): AccountAnswer {
  return {
    capabilities: { version: 1, label: 'Free', limits, features: [] },
    upgradeUrl: 'https://example.com/upgrade',
    manageUrl: null,
    canDeleteAccount: false,
  }
}

export interface ReadOnlyWorld {
  older: Workspace
  newer: Workspace
  editable: Project
  readOnly: Project
  editableTask: Task
  readOnlyTask: Task
  /** Puts the plan in place: until then nothing is limited. */
  applyPlan: (limits?: Limits) => Promise<void>
}

/**
 * For tests, with a repository and a fresh pinia in place: a signed-in
 * account with two workspaces a day apart, a project and a task in each.
 * Once `applyPlan()` puts the Free plan in place, the older one's are
 * editable and the newer one's read-only.
 */
export async function readOnlyWorld(): Promise<ReadOnlyWorld> {
  useAccountStore().account = { endpoint: 'e', subject: 'u1', email: null, name: null }
  const workspaces = useWorkspacesStore()
  const projects = useProjectsStore()
  const tasks = useTasksStore()
  // a day apart: created in the same millisecond, the random ids would decide
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  const older = (await workspaces.create({ name: 'Old', color: '#ff0000' }))!
  vi.setSystemTime(new Date('2026-01-02T00:00:00Z'))
  const newer = (await workspaces.create({ name: 'New', color: '#00ff00' }))!
  vi.useRealTimers()
  const project = (name: string, workspaceId: string) =>
    projects.create({ name, color: '#0000ff', clientId: null, workspaceId })
  const editable = await project('In the older one', older.id)
  const readOnly = await project('In the newer one', newer.id)
  const editableTask = await tasks.create({ projectId: editable.id, title: 'Editable' })
  const readOnlyTask = await tasks.create({ projectId: readOnly.id, title: 'Read-only' })

  async function applyPlan(limits: Limits = FREE_LIMITS): Promise<void> {
    const plan = usePlanStore()
    plan.cached = { subject: 'u1', answer: planAnswer(limits) }
    await plan.refreshItems()
  }
  return { older, newer, editable, readOnly, editableTask, readOnlyTask, applyPlan }
}
