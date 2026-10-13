/**
 * Every finished time entry as one CSV row, laid out the way Toggl Track and
 * Clockify import time and spreadsheets read it.
 *
 * The column headers stay English in every language on purpose: Toggl's and
 * Clockify's importers accept English headers only. The file is data for
 * another program, not text the app shows. Dates and times are this device's
 * local time; durations are the credited time (what reports and invoices
 * use), not the span between start and end, which differ while timers ran in
 * parallel.
 *
 * Text that starts with `=` or `@`, or a tab or carriage return, gets a
 * leading `'`, so a spreadsheet shows it instead of running it as a formula.
 * `+` and `-` are left alone: notes like "-5 min fix" are common, and the
 * importers would keep the `'`. Tags are joined with ", ", as Toggl and
 * Clockify read them; a tag whose name holds a comma reads as two.
 */

import type { Client, Project, Tag, Task, TimeEntry } from '@/domain/types'
import type { Repository } from '@/storage/Repository'
import { toCsv } from '@/utils/csv'

export const ENTRIES_CSV_HEADERS = [
  'Client',
  'Project',
  'Task',
  'Description',
  'Billable',
  'Tags',
  'Start date',
  'Start time',
  'End date',
  'End time',
  'Duration',
  'Duration (decimal)',
] as const

/** Widest range `listEntries` accepts: everything. */
const ALL_TIME = { from: '0001-01-01T00:00:00.000Z', to: '9999-12-31T23:59:59.999Z' }

export interface EntriesCsvData {
  entries: TimeEntry[]
  tasks: Task[]
  projects: Project[]
  clients: Client[]
  tags: Tag[]
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** User-written text, kept from being read as a spreadsheet formula. */
export function safeText(value: string): string {
  return /^[=@\t\r]/.test(value) ? `'${value}` : value
}

const localDate = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

const localTime = (d: Date): string =>
  `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`

/** `H:MM:SS`, hours unbounded: a 30-hour entry stays `30:00:00`. */
export function clockDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(total / 3600)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`
}

/** The CSV text: a header row, then one row per finished entry, oldest first. */
export function buildEntriesCsv(data: EntriesCsvData): string {
  const tasks = new Map(data.tasks.map((t) => [t.id, t]))
  const projects = new Map(data.projects.map((p) => [p.id, p]))
  const clients = new Map(data.clients.map((c) => [c.id, c]))
  const tags = new Map(data.tags.map((t) => [t.id, t.name]))

  const finished = data.entries
    .filter((e) => e.endTime !== null)
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime))

  const rows = finished.map((e) => {
    const task = tasks.get(e.taskId)
    const project = task ? projects.get(task.projectId) : undefined
    const client = project?.clientId ? clients.get(project.clientId) : undefined
    const start = new Date(e.startTime)
    const end = new Date(e.endTime as string)
    return [
      safeText(client?.name ?? ''),
      safeText(project?.name ?? ''),
      safeText(task?.title ?? ''),
      safeText(e.note),
      task?.billable === false ? 'No' : 'Yes',
      safeText(
        (task?.tagIds ?? [])
          .map((id) => tags.get(id) ?? '')
          .filter(Boolean)
          .join(', '),
      ),
      localDate(start),
      localTime(start),
      localDate(end),
      localTime(end),
      clockDuration(e.durationMs),
      (e.durationMs / 3_600_000).toFixed(2),
    ]
  })
  return toCsv([[...ENTRIES_CSV_HEADERS], ...rows])
}

/** Everything the CSV needs, archived clients and projects and done tasks included. */
export async function loadEntriesCsvData(repo: Repository): Promise<EntriesCsvData> {
  const [entries, tasks, projects, clients, tags] = await Promise.all([
    repo.listEntries({ ...ALL_TIME, includeArchived: true }),
    repo.listTasks({ includeDone: true }),
    repo.listAllProjects(),
    repo.listAllClients(),
    repo.listAllTags(),
  ])
  return { entries, tasks, projects, clients, tags }
}
