import type { Client, Project, Task } from '@/domain/types'
import { tracksTime } from '@/domain/taskTypes'
import type { TaskLink } from '@/storage/Repository'
import { matchesTaskQuery } from '@/utils/taskMatch'

export type PaletteItem =
  | {
      kind: 'task'
      id: string
      title: string
      done: boolean
      timed: boolean
      context: string
      issue: TaskLink | null
    }
  | { kind: 'project'; id: string; name: string; clientId: string | null; color: string }
  | { kind: 'client'; id: string; name: string }
  | { kind: 'command'; id: string; label: string; keys: string | null }

export interface PaletteSource {
  tasks: Iterable<Task>
  projects: Map<string, Project>
  clients: Map<string, Client>
  linksFor(taskId: string): readonly TaskLink[]
  linkFor(taskId: string): TaskLink | null
  /** Ids of tasks whose custom fields hold the query, as the storage answers. */
  fieldMatches: ReadonlySet<string>
  /** Task id to the ISO time it was last worked on. */
  lastWorked: Map<string, string>
  /** Commands, labels already translated. */
  commands: { id: string; label: string; keys: string | null }[]
}

const MAX_RECENT = 5
const MAX_TASKS = 8
const MAX_PROJECTS = 5
const MAX_CLIENTS = 5
const MAX_COMMANDS = 8

function toCommandItem(c: PaletteSource['commands'][number]): PaletteItem {
  return { kind: 'command', id: c.id, label: c.label, keys: c.keys }
}

function toTaskItem(t: Task, source: PaletteSource): PaletteItem {
  const project = source.projects.get(t.projectId)
  const client = project?.clientId ? source.clients.get(project.clientId) : undefined
  const context = [client?.name, project?.name].filter((s): s is string => !!s).join(' · ')
  return {
    kind: 'task',
    id: t.id,
    title: t.title,
    done: t.done,
    timed: tracksTime(t.taskType),
    context,
    issue: source.linkFor(t.id),
  }
}

function recentTasks(source: PaletteSource): PaletteItem[] {
  return [...source.tasks]
    .filter((t) => !t.done && source.lastWorked.has(t.id))
    .sort((a, b) =>
      (source.lastWorked.get(b.id) ?? '').localeCompare(source.lastWorked.get(a.id) ?? ''),
    )
    .slice(0, MAX_RECENT)
    .map((t) => toTaskItem(t, source))
}

function foundTasks(q: string, source: PaletteSource): PaletteItem[] {
  const open: Task[] = []
  const done: Task[] = []
  for (const t of source.tasks) {
    // a task is found by its title, the issue it came from ("ENG-214"), or its fields
    if (!matchesTaskQuery(t.title, source.linksFor(t.id), q) && !source.fieldMatches.has(t.id)) {
      continue
    }
    ;(t.done ? done : open).push(t)
  }
  return [...open, ...done].slice(0, MAX_TASKS).map((t) => toTaskItem(t, source))
}

function foundProjects(q: string, source: PaletteSource): PaletteItem[] {
  return [...source.projects.values()]
    .filter((p) => p.name.toLowerCase().includes(q))
    .slice(0, MAX_PROJECTS)
    .map((p) => ({
      kind: 'project' as const,
      id: p.id,
      name: p.name,
      clientId: p.clientId,
      color: p.color,
    }))
}

function foundClients(q: string, source: PaletteSource): PaletteItem[] {
  return [...source.clients.values()]
    .filter((c) => c.name.toLowerCase().includes(q))
    .slice(0, MAX_CLIENTS)
    .map((c) => ({ kind: 'client' as const, id: c.id, name: c.name }))
}

/** What the command palette lists for a query: tasks, projects, clients, commands. */
export function paletteItems(query: string, source: PaletteSource): PaletteItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...recentTasks(source), ...source.commands.map(toCommandItem)]
  return [
    ...foundTasks(q, source),
    ...foundProjects(q, source),
    ...foundClients(q, source),
    ...source.commands
      .filter((c) => c.label.toLowerCase().includes(q))
      .slice(0, MAX_COMMANDS)
      .map(toCommandItem),
  ]
}
