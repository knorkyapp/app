// Carries the GitHub pull requests and issues a Linear issue is connected to
// (Linear's GitHub integration attaches their pages to it) over to the task
// holding that Linear issue, as links of their own. Runs with the status sync,
// which reads the attached pages along with the states.
//
// Each one is carried over once. Remembered per device: a link the user takes
// off again stays off, rather than coming back with the next sync.

import type { NewTaskLink, Repository, TaskLink } from '@/storage/Repository'
import { IssueAlreadyLinkedError } from '@/storage/linkErrors'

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

/** Links what is new, and returns the links it made. */
export async function carryGithubLinks(input: CarryInput): Promise<TaskLink[]> {
  const { repo } = input
  const all = await repo.listTaskLinks()
  const linearHolder = new Map(
    all.filter((l) => l.source === 'linear').map((l) => [l.externalId, l.taskId]),
  )
  const githubHolder = new Map(
    all.filter((l) => l.source === 'github').map((l) => [sameKey(l.externalId), l.taskId]),
  )
  // what a Linear issue no task holds any more carried is of no use to keep
  const stored = await input.carried.load()
  const carried = new Set(stored.filter((p) => linearHolder.has(p.split('>')[0])))
  const before = carried.size
  const pruned = before !== stored.length
  const added: TaskLink[] = []

  for (const report of input.reports) {
    const taskId = linearHolder.get(report.externalId)
    if (!taskId) continue
    for (const url of report.attachedUrls ?? []) {
      const link = githubLinkFromUrl(url)
      if (!link) continue
      const pair = pairOf(report.externalId, link.externalId)
      if (carried.has(pair)) continue
      const holder = githubHolder.get(sameKey(link.externalId))
      // on this task already, by hand or from another device: nothing to do
      if (holder === taskId) carried.add(pair)
      // another task's: left there, and not remembered, should it let go
      if (holder !== undefined) continue
      try {
        const created = await repo.linkTask(taskId, { ...link, status: null, statusName: null })
        added.push(created)
        githubHolder.set(sameKey(link.externalId), taskId)
        carried.add(pair)
      } catch (err) {
        // taken since the list was read: the same as another task's
        if (!(err instanceof IssueAlreadyLinkedError)) throw err
      }
    }
  }
  if (pruned || carried.size !== before) await input.carried.save([...carried])
  return added
}
