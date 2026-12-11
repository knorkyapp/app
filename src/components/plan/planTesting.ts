// For tests only: puts the plan in a known state without a server or a
// database. A signed-in Free account whose older workspace `w-old` is
// editable and whose newer `w-new` is read-only, with a project in each:
// `p-old` and `p-new` (no client).
import type { Client, Project, Workspace } from '@/domain/types'
import { useAccountStore } from '@/stores/account'
import { usePlanStore } from '@/stores/plan'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import type { AccountAnswer } from '@/capabilities/accountAnswer'
import type { Limits } from '@/capabilities/editableSet'

export const FREE: Limits = { workspaces: 1, clients: 1, projects: 1, tasks: null }
export const PLUS: Limits = { workspaces: null, clients: null, projects: null, tasks: null }

const workspace = (id: string, createdAt: string) => ({ id, createdAt }) as Workspace
const project = (id: string, workspaceId: string, createdAt: string) =>
  ({ id, workspaceId, clientId: null, createdAt }) as Project

/** Signs in and sets the plan's answer; the lists hold the two workspaces and projects, and no tasks. */
export function planWith(limits: Limits, upgradeUrl: string | null = 'https://example.com/up') {
  useAccountStore().account = { endpoint: 'e', subject: 'u1', email: null, name: null }
  const answer: AccountAnswer = {
    capabilities: { version: 1, label: 'Free', limits, features: [] },
    upgradeUrl,
    manageUrl: null,
    canDeleteAccount: false,
  }
  const plan = usePlanStore()
  plan.cached = { subject: 'u1', answer }
  const workspaces = useWorkspacesStore()
  workspaces.lookup = new Map([
    ['w-old', workspace('w-old', '2026-01-01T00:00:00.000Z')],
    ['w-new', workspace('w-new', '2026-01-02T00:00:00.000Z')],
  ])
  workspaces.allLoaded = true
  const clients = useClientsStore()
  clients.lookup = new Map<string, Client>()
  clients.allLoaded = true
  const projects = useProjectsStore()
  projects.lookup = new Map([
    ['p-old', project('p-old', 'w-old', '2026-01-03T00:00:00.000Z')],
    ['p-new', project('p-new', 'w-new', '2026-01-04T00:00:00.000Z')],
  ])
  projects.allLoaded = true
  useTasksStore().allLoaded = true
  return plan
}
