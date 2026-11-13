// Writes an ImportPlan to the repository, merging into what an earlier import
// of the same data already wrote (see ./importMatch).

import type { Task, TimeEntry } from '@/domain/types'
import type { Repository } from '@/storage/Repository'
import { entriesByStart, loadImportMatch, type ImportMatch } from './importMatch'
import { previewImport, type ImportPreview } from './importPreview'
import type {
  ImportPlan,
  ImportProgress,
  ImportSummary,
  LinkLookup,
  LinkResolver,
  PlannedEntry,
  PlannedLink,
  PlannedTask,
} from './superProductivityImport'

interface Writer {
  repo: Repository
  workspaceId: string
  match: ImportMatch
  resolveLink?: LinkResolver
  counts: ImportSummary
  /** Counts one more record handled, written or skipped. */
  step: () => Promise<void>
}

/**
 * Asked before anything is written, with what the import will add; throws to
 * stop the import (the account's plan does, past its limits).
 */
export type ImportCheck = (preview: ImportPreview) => void | Promise<void>

/** Write an ImportPlan to the repository, returning how much it added. */
export async function applyImportPlan(
  repo: Repository,
  plan: ImportPlan,
  workspaceId: string,
  resolveLink?: LinkResolver,
  onProgress?: ImportProgress,
  beforeWrite?: ImportCheck,
): Promise<ImportSummary> {
  if (beforeWrite) await beforeWrite(await previewImport(repo, plan, workspaceId))
  const counts: ImportSummary = {
    clients: 0,
    projects: 0,
    tasks: 0,
    entries: 0,
    links: 0,
    linksPending: 0,
    linksSkipped: 0,
  }
  const total = plan.clients.length + plan.projects.length + plan.tasks.length + plan.entries.length
  const w: Writer = {
    repo,
    workspaceId,
    match: await loadImportMatch(repo, workspaceId),
    resolveLink,
    counts,
    step: progressCounter(total, onProgress),
  }
  onProgress?.(0, total)

  const clientId = await writeClients(w, plan)
  const projectId = await writeProjects(w, plan, clientId)
  const { taskId, mergedTasks } = await writeTasks(w, plan, projectId)
  await writeEntries(w, plan, taskId, mergedTasks)
  await writeBreaks(repo, plan)
  return counts
}

/**
 * Breaks belong to no workspace. One whose start is already stored was
 * written by an earlier import of the same file and is skipped. One the
 * repository refuses (an end still in the future, from a clock that ran
 * ahead) is skipped too: it must not undo the rest of the import.
 */
async function writeBreaks(repo: Repository, plan: ImportPlan): Promise<void> {
  if (plan.breaks.length === 0) return
  const stored = await repo.listBreaks('0001-01-01T00:00:00.000Z', '9999-12-31T23:59:59.999Z')
  const starts = new Set(stored.map((b) => Date.parse(b.startTime)))
  for (const b of plan.breaks) {
    if (starts.has(Date.parse(b.startTime))) continue
    try {
      await repo.addBreak('', b.startTime, b.endTime, b.note)
      starts.add(Date.parse(b.startTime))
    } catch {
      // refused: see above
    }
  }
}

/**
 * Reports each handled record. Lets the page draw the bar now and then: an
 * import that never waits on real I/O (the in-memory demo) would otherwise
 * run without one repaint.
 */
function progressCounter(total: number, onProgress?: ImportProgress): () => Promise<void> {
  let done = 0
  let lastPaint = performance.now()
  return async () => {
    onProgress?.(++done, total)
    if (onProgress && performance.now() - lastPaint > 50) {
      await new Promise((r) => setTimeout(r, 0))
      lastPaint = performance.now()
    }
  }
}

async function writeClients(w: Writer, plan: ImportPlan): Promise<Map<string, string>> {
  const clientId = new Map<string, string>()
  for (const c of plan.clients) {
    let id = w.match.client(c.name)
    if (!id) {
      const input = { name: c.name, color: c.color, workspaceId: w.workspaceId }
      id = (await w.repo.createClient(input)).id
      w.counts.clients++
    }
    clientId.set(c.key, id)
    await w.step()
  }
  return clientId
}

async function writeProjects(
  w: Writer,
  plan: ImportPlan,
  clientId: Map<string, string>,
): Promise<Map<string, string>> {
  const projectId = new Map<string, string>()
  for (const p of plan.projects) {
    const cid = clientId.get(p.clientKey)
    if (cid) {
      let id = w.match.project(cid, p.name)
      if (!id) {
        const input = { name: p.name, color: p.color, clientId: cid, workspaceId: w.workspaceId }
        id = (await w.repo.createProject(input)).id
        w.counts.projects++
      }
      projectId.set(p.key, id)
    }
    await w.step()
  }
  return projectId
}

async function writeTasks(w: Writer, plan: ImportPlan, projectId: Map<string, string>) {
  const linkByTask = new Map(plan.links.map((l) => [l.taskKey, l]))
  const taskId = new Map<string, string>()
  const mergedTasks = new Set<string>()
  for (const t of plan.tasks) {
    const pid = projectId.get(t.projectKey)
    if (pid) {
      const link = linkByTask.get(t.key)
      const existing = w.match.task(pid, t.title, link)
      const task = existing ? await mergeTask(w, existing, t, link) : await addTask(w, pid, t, link)
      if (existing) mergedTasks.add(task.id)
      taskId.set(t.key, task.id)
    }
    await w.step()
  }
  return { taskId, mergedTasks }
}

async function writeEntries(
  w: Writer,
  plan: ImportPlan,
  taskId: Map<string, string>,
  mergedTasks: Set<string>,
): Promise<void> {
  const known = new Map<string, Promise<Map<number, TimeEntry>>>()
  for (const e of plan.entries) {
    const tid = taskId.get(e.taskKey)
    if (tid) await writeEntry(w, tid, e, mergedTasks.has(tid) ? known : null)
    await w.step()
  }
}

/** One day entry; `known` holds the entries of tasks an earlier import wrote. */
async function writeEntry(
  w: Writer,
  taskId: string,
  e: PlannedEntry,
  known: Map<string, Promise<Map<number, TimeEntry>>> | null,
): Promise<void> {
  if (known) {
    if (!known.has(taskId)) known.set(taskId, entriesByStart(w.repo, taskId))
    const same = (await known.get(taskId))?.get(Date.parse(e.startTime))
    if (same) {
      if (await lengthen(w.repo, same, e.endTime)) w.counts.entries++
      return
    }
  }
  await w.repo.createEntry({ taskId, startTime: e.startTime, endTime: e.endTime })
  w.counts.entries++
}

/** A task the plan has and the repository does not. */
async function addTask(
  w: Writer,
  projectId: string,
  t: PlannedTask,
  link: PlannedLink | undefined,
): Promise<Task> {
  // an import writes time, so its tasks are timed whatever the project's default
  const input = { projectId, title: t.title, taskType: 'timed' as const, dueDate: t.dueDate }
  let created: Task | null = null
  if (link) {
    // A task that cannot be linked is still a task worth importing, so every
    // failure here (a deleted issue, a tracker that cannot be asked) falls
    // through to a plain task rather than aborting the import.
    try {
      const found = await lookUp(link, w.resolveLink)
      if (found !== 'gone') {
        created = await w.repo.createTaskFromIssue(input, {
          source: link.source,
          externalId: link.externalId,
          ...found,
        })
        countLink(w.counts, found)
      }
    } catch {
      created = null
    }
  }
  if (!created) {
    if (link) w.counts.linksSkipped++
    created = await w.repo.createTask(input)
  }
  w.counts.tasks++
  if (t.done) await w.repo.setTaskDone(created.id, true)
  return created
}

/**
 * A task an earlier import wrote. Only what the backup adds is applied: done
 * now, or an issue it did not have. Undone, renamed or unlinked here stays so.
 */
async function mergeTask(
  w: Writer,
  existing: Task,
  t: PlannedTask,
  link: PlannedLink | undefined,
): Promise<Task> {
  if (t.done && !existing.done) await w.repo.setTaskDone(existing.id, true)
  if (link && !(await w.repo.getTaskLink(existing.id))) {
    try {
      const found = await lookUp(link, w.resolveLink)
      if (found === 'gone') {
        w.counts.linksSkipped++
      } else {
        await w.repo.linkTask(existing.id, {
          source: link.source,
          externalId: link.externalId,
          ...found,
        })
        countLink(w.counts, found)
      }
    } catch {
      w.counts.linksSkipped++
    }
  }
  return existing
}

/**
 * A day the task already has is not written twice. When the backup holds more
 * time for that day (tracked since the last import), the entry is lengthened.
 */
async function lengthen(repo: Repository, entry: TimeEntry, endTime: string): Promise<boolean> {
  if (!entry.endTime || Date.parse(endTime) <= Date.parse(entry.endTime)) return false
  const baseline = { startTime: entry.startTime, endTime: entry.endTime, note: entry.note }
  await repo.updateEntry(entry.id, { ...baseline, endTime }, baseline)
  return true
}

function countLink(counts: ImportSummary, found: LinkLookup): void {
  if (found) counts.links++
  else counts.linksPending++
}

/** The details a backup this app wrote already carries, else the resolver's answer. */
async function lookUp(link: PlannedLink, resolveLink?: LinkResolver): Promise<LinkLookup> {
  if (link.identifier && link.url) return { identifier: link.identifier, url: link.url }
  return resolveLink ? resolveLink(link) : null
}
