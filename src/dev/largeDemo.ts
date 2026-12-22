import type { Repository } from '@/storage/Repository'
import { localDay } from '@/utils/dueDate'

/**
 * Years of made-up work, to see and measure how the app copes with a lot of
 * it: `__seedDemo({ size: 'large' })` or `?seed=large` on the dev server, and
 * `scripts/perf-startup.mjs`. The same every time, so two measurements
 * compare. Not the demo a visitor gets (`src/demo/`): it is about amount.
 */

export interface LargeDemoSize {
  clients: number
  projectsPerClient: number
  tasksPerProject: number
  /** Finished time entries over all tasks, spread over `years`. */
  entries: number
  notes: number
  years: number
}

export const LARGE_DEMO: LargeDemoSize = {
  clients: 25,
  projectsPerClient: 4,
  tasksPerProject: 50,
  entries: 25_000,
  notes: 1_000,
  years: 4,
}

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** Numbers in [0, 1) that are the same on every run (mulberry32). */
function seededRandom(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const COLORS = ['#3257e8', '#0f9d58', '#c2410c', '#7c3aed', '#be185d', '#0e7490']
const VERBS = ['Fix', 'Design', 'Review', 'Migrate', 'Document', 'Test', 'Plan', 'Refactor']
const THINGS = [
  'the checkout form',
  'the invoice export',
  'the customer import',
  'the search index',
  'the monthly newsletter',
  'the booking calendar',
  'the login page',
  'the delivery status mails',
]
const SENTENCES = [
  'The customer wants the summary by **Thursday**, before the steering meeting.',
  'We agreed to keep the old address working for at least six months.',
  'Open question: who approves the texts once Marketing has seen them?',
  'The import stops at rows without a postcode; see the [log](https://example.com/log).',
  'Hosting moves in the second half of the year, together with the mail server.',
  'Phone call with Sabine: the budget covers the first two phases only.',
]
/** Of a project's tasks, the share that is done: a long history, a short open list. */
const DONE_SHARE = 0.8

/** A note's Markdown: a heading, a list with boxes and a few paragraphs, 1 to 6 KB. */
function noteText(random: () => number, n: number): string {
  const pick = () => SENTENCES[Math.floor(random() * SENTENCES.length)]
  const sections = 1 + Math.floor(random() * 5)
  const parts = [`# Meeting ${n}`]
  for (let s = 0; s < sections; s++) {
    parts.push(
      `## Topic ${s + 1}`,
      Array.from({ length: 6 }, pick).join(' '),
      Array.from({ length: 5 }, (_, i) => `- [${i % 2 ? 'x' : ' '}] ${pick()}`).join('\n'),
      Array.from({ length: 3 }, pick).join(' '),
    )
  }
  return parts.join('\n\n')
}

export async function seedLargeDemo(
  repo: Repository,
  size: LargeDemoSize = LARGE_DEMO,
  now = new Date(),
): Promise<void> {
  const random = seededRandom(1)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]
  const workspace =
    (await repo.listAllWorkspaces())[0] ??
    (await repo.createWorkspace({ name: 'Large demo', color: COLORS[0], hourlyRateCents: 9000 }))
  const workspaceId = workspace.id

  const tagIds: string[] = []
  for (const name of ['urgent', 'support', 'design', 'backend', 'meeting', 'travel']) {
    tagIds.push((await repo.createTag({ workspaceId, name, color: pick(COLORS) })).id)
  }

  const clientIds: string[] = []
  const projectIds: string[] = []
  const taskIds: string[] = []
  for (let c = 0; c < size.clients; c++) {
    const client = await repo.createClient({
      workspaceId,
      name: `Client ${String(c + 1).padStart(2, '0')}`,
      color: COLORS[c % COLORS.length],
      hourlyRateCents: 7000 + (c % 5) * 1000,
      goals: [{ label: 'Projects', minutes: 40 * 60 }],
    })
    clientIds.push(client.id)
    for (let p = 0; p < size.projectsPerClient; p++) {
      const project = await repo.createProject({
        workspaceId,
        clientId: client.id,
        name: `Project ${p + 1} for client ${c + 1}`,
        color: pick(COLORS),
      })
      projectIds.push(project.id)
      for (let t = 0; t < size.tasksPerProject; t++) {
        const task = await repo.createTask({
          projectId: project.id,
          title: `${pick(VERBS)} ${pick(THINGS)} (${t + 1})`,
          notes: random() < 0.5 ? `${pick(SENTENCES)}\n\n${pick(SENTENCES)}` : '',
          tagIds: random() < 0.6 ? [pick(tagIds)] : [],
        })
        taskIds.push(task.id)
        if (random() < DONE_SHARE) await repo.setTaskDone(task.id, true)
      }
    }
  }

  // spread evenly from `years` ago to an hour ago, 10 to 130 minutes each
  const span = size.years * 365 * DAY
  const latest = now.getTime() - 60 * MINUTE
  for (let e = 0; e < size.entries; e++) {
    const end = latest - Math.floor((span * e) / size.entries)
    const start = end - (10 + Math.floor(random() * 120)) * MINUTE
    await repo.createEntry({
      taskId: pick(taskIds),
      startTime: new Date(start).toISOString(),
      endTime: new Date(end).toISOString(),
      note: '',
    })
  }

  for (let n = 0; n < size.notes; n++) {
    const inProject = random() < 0.6
    await repo.createNote({
      workspaceId,
      clientId: inProject ? null : pick(clientIds),
      projectId: inProject ? pick(projectIds) : null,
      type: 'normal',
      title: `Meeting notes ${n + 1}`,
      body: noteText(random, n + 1),
      noteDate: localDay(new Date(now.getTime() - Math.floor((span * n) / size.notes))),
    })
  }
}
