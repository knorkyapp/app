// Carries the GitHub pull requests and issues a Linear issue is connected to
// (Linear's GitHub integration attaches their pages to it) over to the tasks
// holding that Linear issue, as links of their own. Runs with the status sync,
// which reads the attached pages along with the states.
//
// Each one is carried over once. Remembered per device: a link the user takes
// off again stays off, rather than coming back with the next sync.

import type { NewTaskLink, Repository, TaskLink } from '@/storage/Repository'

/** Which `linearId>githubKey` pairs were carried over already. Device-local. */
export interface CarriedStore {
  load(): Promise<string[]>
  save(value: string[]): Promise<void>
}

export interface CarryInput {
  repo: Repository
  /** the Linear issues just read, with their attached pages */
  reports: { externalId: string; attachedUrls?: string[] }[]
  carried: CarriedStore
}

// The page of an issue or pull request, and nothing past its number: a link
// to one of its comments names the same one.
const PAGE =
  /^https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/(?:issues|pull)\/(\d+)(?=$|[/?#])/

/** The GitHub link a page names, or null for any page that is no issue or PR. */
export function githubLinkFromUrl(
  url: string,
): Required<Pick<NewTaskLink, 'source' | 'externalId' | 'identifier' | 'url'>> | null {
  const match = PAGE.exec(url)
  if (!match) return null
  const [page, owner, name, number] = match
  return {
    source: 'github',
    // the same key the GitHub provider stores (`owner/repo#123`)
    externalId: `${owner}/${name}#${number}`,
    identifier: `${name}#${number}`,
    url: page,
  }
}

// GitHub names a repository in any case, so one key can be written several ways
const sameKey = (githubKey: string) => githubKey.toLowerCase()
const pairOf = (linearId: string, githubKey: string) => `${linearId}>${sameKey(githubKey)}`

/** The tasks holding each issue of one tracker, by `key` of its id. */
function holdersOf(
  all: TaskLink[],
  source: TaskLink['source'],
  key: (externalId: string) => string,
): Map<string, Set<string>> {
  const holders = new Map<string, Set<string>>()
  for (const l of all) {
    if (l.source !== source) continue
    const k = key(l.externalId)
    holders.set(k, (holders.get(k) ?? new Set()).add(l.taskId))
  }
  return holders
}

/**
 * Links what is new, and returns the links it made. Several tasks may hold
 * one Linear issue: each of them gets its pages.
 */
export async function carryGithubLinks(input: CarryInput): Promise<TaskLink[]> {
  const { repo } = input
  const all = await repo.listTaskLinks()
  const linearHolders = holdersOf(all, 'linear', (id) => id)
  const githubHolders = holdersOf(all, 'github', sameKey)
  // what a Linear issue no task holds any more carried is of no use to keep
  const stored = await input.carried.load()
  const carried = new Set(stored.filter((p) => linearHolders.has(p.split('>')[0])))
  const before = carried.size
  const pruned = before !== stored.length
  const added: TaskLink[] = []

  for (const report of input.reports) {
    const tasks = [...(linearHolders.get(report.externalId) ?? [])]
    if (!tasks.length) continue
    for (const url of report.attachedUrls ?? []) {
      const link = githubLinkFromUrl(url)
      if (!link) continue
      const pair = pairOf(report.externalId, link.externalId)
      if (carried.has(pair)) continue
      const held = githubHolders.get(sameKey(link.externalId)) ?? new Set<string>()
      // a task that does not hold the Linear issue has it: left there, and not
      // remembered, should it let go
      if ([...held].some((id) => !tasks.includes(id))) continue
      for (const taskId of tasks) {
        // on this task already, by hand or from another device: nothing to do
        if (held.has(taskId)) continue
        const made = await linkUnlessThere(repo, taskId, link)
        if (made) added.push(made)
        held.add(taskId)
      }
      githubHolders.set(sameKey(link.externalId), held)
      carried.add(pair)
    }
  }
  if (pruned || carried.size !== before) await input.carried.save([...carried])
  return added
}

/** Links the page to the task; null when the task got it since the list was read. */
async function linkUnlessThere(
  repo: Repository,
  taskId: string,
  link: NonNullable<ReturnType<typeof githubLinkFromUrl>>,
): Promise<TaskLink | null> {
  try {
    return await repo.linkTask(taskId, { ...link, status: null, statusName: null })
  } catch (err) {
    const now = await repo.listTaskLinks()
    const there = now.some(
      (l) =>
        l.taskId === taskId &&
        l.source === 'github' &&
        sameKey(l.externalId) === sameKey(link.externalId),
    )
    if (there) return null
    throw err
  }
}
