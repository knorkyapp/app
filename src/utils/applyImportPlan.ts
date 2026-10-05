// Writes an ImportPlan to the repository, merging into what an earlier import
// of the same data already wrote (see ./importMatch).

import type { Task, TimeEntry } from '@/domain/types'
import type { Repository } from '@/storage/Repository'
import { entriesByStart, loadImportMatch, type ImportMatch } from './importMatch'
import type {
  ImportPlan,
  ImportSummary,
  LinkLookup,
  LinkResolver,
  PlannedLink,
  PlannedTask,
} from './superProductivityImport'

interface Writer {
  repo: Repository
  match: ImportMatch
  resolveLink?: LinkResolver
  counts: ImportSummary
}

/** Write an ImportPlan to the repository, returning how much it added. */
export async function applyImportPlan(
  repo: Repository,
  plan: ImportPlan,
  workspaceId: string,
  resolveLink?: LinkResolver,
): Promise<ImportSummary> {
  const counts: ImportSummary = {
    clients: 0,
    projects: 0,
    tasks: 0,
    entries: 0,
    links: 0,
    linksPending: 0,
    linksSkipped: 0,
  }
  const w: Writer = { repo, match: await loadImportMatch(repo, workspaceId), resolveLink, counts }

  const clientId = new Map<string, string>()
  for (const c of plan.clients) {
    let id = w.match.client(c.name)
    if (!id) {
      id = (await repo.createClient({ name: c.name, color: c.color, workspaceId })).id
      counts.clients++
    }
    clientId.set(c.key, id)
  }
  const projectId = new Map<string, string>()
  for (const p of plan.projects) {
    const cid = clientId.get(p.clientKey)
    if (!cid) continue
    let id = w.match.project(cid, p.name)
    if (!id) {
      const input = { name: p.name, color: p.color, clientId: cid, workspaceId }
      id = (await repo.createProject(input)).id
      counts.projects++
    }
    projectId.set(p.key, id)
  }

  const linkByTask = new Map(plan.links.map((l) => [l.taskKey, l]))
  const taskId = new Map<string, string>()
  const mergedTasks = new Set<string>()
  for (const t of plan.tasks) {
    const pid = projectId.get(t.projectKey)
    if (!pid) continue
    const link = linkByTask.get(t.key)
    const existing = w.match.task(pid, t.title, link)
    const task = existing ? await mergeTask(w, existing, t, link) : await addTask(w, pid, t, link)
    if (existing) mergedTasks.add(task.id)
    taskId.set(t.key, task.id)
  }

  const known = new Map<string, Promise<Map<number, TimeEntry>>>()
  for (const e of plan.entries) {
    const tid = taskId.get(e.taskKey)
    if (!tid) continue
    if (mergedTasks.has(tid)) {
      if (!known.has(tid)) known.set(tid, entriesByStart(repo, tid))
      const same = (await known.get(tid))?.get(Date.parse(e.startTime))
      if (same) {
        if (await lengthen(repo, same, e.endTime)) counts.entries++
        continue
      }
    }
    await repo.createEntry({ taskId: tid, startTime: e.startTime, endTime: e.endTime })
    counts.entries++
  }
  return counts
}

/** A task the plan has and the repository does not. */
async function addTask(
  w: Writer,
  projectId: string,
  t: PlannedTask,
  link: PlannedLink | undefined,
): Promise<Task> {
  const input = { projectId, title: t.title }
  let created: Task | null = null
  if (link) {
    // A task that cannot be linked is still a task worth importing, so every
    // failure here (a deleted issue, an issue another task is linked to)
    // falls through to a plain task rather than aborting the import.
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
