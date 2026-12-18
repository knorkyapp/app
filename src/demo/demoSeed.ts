import type { Task, TaskField } from '@/domain/types'
import type { Repository, SeedAgentWork } from '@/storage/Repository'
import { localDateKey } from '@/utils/contributions'
import { uuid } from '@/utils/uuid'
import { localDay } from '@/utils/dueDate'
import { DEMO, type DemoAgentWork, type DemoTask } from './demoData'
import { seedDemoNotes } from './demoNotes'

/**
 * Sample data for looking at the app with something in it — layout work,
 * screenshots, trying a screen on a phone, and a first look at the web app
 * ("Try with demo data", `loadDemoData.ts`). The dev server also offers it as
 * `window.__seedDemo()` and `?seed`. The data itself is in `demoData.ts`.
 */

const MINUTE = 60_000

/** 09:00 on the workday `n` workdays before `now` (weekends skipped). */
function workdayStart(now: Date, n: number): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0)
  let left = n
  while (left > 0) {
    d.setDate(d.getDate() - 1)
    if (d.getDay() !== 0 && d.getDay() !== 6) left--
  }
  return d
}

/** A repository that can take agent work in: the in-memory one. The app never
 *  writes agent work, so the SQL ones (desktop, signed-in web) get none. */
type AgentWorkSeedable = Repository & { seedAgentWork(rows: SeedAgentWork[]): Promise<void> }

function canSeedAgentWork(repo: Repository): repo is AgentWorkSeedable {
  return typeof (repo as Partial<AgentWorkSeedable>).seedAgentWork === 'function'
}

/** A demo agent row: today's ends at `now`, earlier days' start at 09:00. */
function agentWorkRow(now: Date, taskId: string, w: DemoAgentWork, n: number): SeedAgentWork {
  const workMs = w.minutes * MINUTE
  const start = w.daysAgo === 0 ? now.getTime() - workMs : workdayStart(now, w.daysAgo).getTime()
  const day = localDateKey(new Date(start + workMs))
  const sessionId = `demo-${w.agent}-${n}`
  const [inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens] = w.tokens
  return {
    id: `aw:${w.agent}:${day}:${taskId}:${sessionId}`,
    agent: w.agent,
    sessionId,
    day,
    taskId,
    projectId: null,
    model: w.model,
    startedAt: new Date(start).toISOString(),
    lastAt: new Date(start + workMs).toISOString(),
    workMs,
    turns: w.turns,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
  }
}

/**
 * Writes the demo data through `repo`, into its first workspace (made if there
 * is none). Today's entries are laid end to end, finishing at `now`; earlier
 * days' start at 09:00, one after another.
 */
/** The local day `days` from `now`'s, as YYYY-MM-DD. */
function dayFrom(now: Date, days: number): string {
  return localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days))
}

/** A demo task's star, My Day pick and due date, so the My Day page has something to show. */
async function markForMyDay(repo: Repository, task: Task, t: DemoTask, now: Date): Promise<void> {
  if (!t.starred && t.myDayAgo === undefined && t.dueIn === undefined) return
  await repo.updateTask(
    {
      ...task,
      starred: t.starred ?? false,
      myDay: t.myDayAgo === undefined ? null : dayFrom(now, -t.myDayAgo),
      dueDate: t.dueIn === undefined ? null : dayFrom(now, t.dueIn),
    },
    task,
  )
}

export async function seedDemo(repo: Repository, now = new Date()): Promise<void> {
  let workspace = (await repo.listAllWorkspaces())[0]
  if (!workspace) {
    workspace = await repo.createWorkspace({
      name: 'Demo',
      color: '#3257e8',
      hourlyRateCents: DEMO.workspaceRateCents,
    })
  } else if (workspace.hourlyRateCents === null) {
    workspace = await repo.updateWorkspace(
      { ...workspace, hourlyRateCents: DEMO.workspaceRateCents },
      workspace,
    )
  }
  const workspaceId = workspace.id

  const tagId = new Map<string, string>()
  for (const t of DEMO.tags) {
    tagId.set(t.name, (await repo.createTag({ workspaceId, ...t })).id)
  }

  // task fields: one of each type, so the details show each kind of input
  const fieldByLabel = new Map<string, TaskField>()
  for (const f of DEMO.fields) {
    const options = (f.options ?? []).map((label) => ({ id: uuid(), label }))
    const field = await repo.createTaskField({ workspaceId, ...f, config: { options } })
    fieldByLabel.set(f.label, field)
  }

  const clientId = new Map<string, string>()
  for (const c of DEMO.clients) {
    const client = await repo.createClient({
      workspaceId,
      name: c.name,
      color: c.color,
      hourlyRateCents: c.hourlyRateCents,
      taxType: c.taxType,
      taxRatePercentage: c.taxRatePercentage,
      goals: (c.goalHours ?? []).map((h, i) => ({
        label: i === 0 ? 'Projekte' : 'Wartung',
        minutes: h * 60,
      })),
    })
    clientId.set(c.name, client.id)
  }

  let todayCursor = now.getTime()
  const dayCursor = new Map<number, number>()
  const agentRows: SeedAgentWork[] = []

  const projectId = new Map<string, string>()
  for (const p of DEMO.projects) {
    const project = await repo.createProject({
      workspaceId,
      clientId: p.client ? (clientId.get(p.client) ?? null) : null,
      name: p.name,
      color: p.color,
      hourlyRateCents: p.hourlyRateCents ?? null,
      defaultTaskType: p.defaultTaskType,
    })
    projectId.set(p.name, project.id)
    for (const t of p.tasks) {
      const task = await repo.createTask({
        projectId: project.id,
        title: t.title,
        estimateMinutes: t.estimateMinutes ?? null,
        billable: t.billable ?? true,
        tagIds: (t.tags ?? []).map((name) => tagId.get(name)!).filter(Boolean),
      })
      await markForMyDay(repo, task, t, now)
      for (const [label, value] of Object.entries(t.fields ?? {})) {
        const field = fieldByLabel.get(label)
        if (!field) continue
        const option = field.config.options.find((o) => o.label === value)
        await repo.setTaskFieldValue(task.id, field.id, option ? option.id : value)
      }
      if (t.today) {
        // Backwards from now, so nothing lands in the future. Seeded in the
        // small hours, the earliest of them reach back into yesterday.
        const end = todayCursor
        todayCursor -= t.today * MINUTE
        await repo.createEntry({
          taskId: task.id,
          startTime: new Date(todayCursor).toISOString(),
          endTime: new Date(end).toISOString(),
          note: '',
        })
      }
      for (const [daysAgo, minutes] of t.past ?? []) {
        const start = dayCursor.get(daysAgo) ?? workdayStart(now, daysAgo).getTime()
        const end = start + minutes * MINUTE
        dayCursor.set(daysAgo, end)
        await repo.createEntry({
          taskId: task.id,
          startTime: new Date(start).toISOString(),
          endTime: new Date(end).toISOString(),
          note: '',
        })
      }
      for (const w of t.agentWork ?? []) {
        agentRows.push(agentWorkRow(now, task.id, w, agentRows.length + 1))
      }
      if (t.done) await repo.setTaskDone(task.id, true)
    }
  }
  if (canSeedAgentWork(repo)) await repo.seedAgentWork(agentRows)
  await seedDemoNotes(repo, { workspaceId, clientId, projectId, today: now })
}
