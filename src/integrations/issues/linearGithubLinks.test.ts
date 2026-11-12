// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { carryGithubLinks, githubLinkFromUrl, type CarriedStore } from './linearGithubLinks'

describe('githubLinkFromUrl', () => {
  it('reads an issue and a pull request off their GitHub pages', () => {
    expect(githubLinkFromUrl('https://github.com/acme/web/issues/12')).toEqual({
      source: 'github',
      externalId: 'acme/web#12',
      identifier: 'web#12',
      url: 'https://github.com/acme/web/issues/12',
    })
    expect(githubLinkFromUrl('https://github.com/acme/web/pull/51#issuecomment-1')).toEqual({
      source: 'github',
      externalId: 'acme/web#51',
      identifier: 'web#51',
      url: 'https://github.com/acme/web/pull/51',
    })
  })

  it('names nothing for any other page', () => {
    expect(githubLinkFromUrl('https://github.com/acme/web')).toBeNull()
    expect(githubLinkFromUrl('https://github.com/acme/web/commit/abc123')).toBeNull()
    expect(githubLinkFromUrl('https://gitlab.com/acme/web/issues/12')).toBeNull()
    expect(githubLinkFromUrl('https://evil.example/github.com/acme/web/pull/1')).toBeNull()
  })
})

async function seed() {
  const repo = createMemoryAdapter()
  const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
  const client = await repo.createClient({ name: 'C', color: '#000000', workspaceId: ws.id })
  const project = await repo.createProject({
    name: 'P',
    color: '#000000',
    clientId: client.id,
    workspaceId: ws.id,
  })
  const task = (title: string, externalId: string) =>
    repo.createTaskFromIssue(
      { projectId: project.id, title },
      { source: 'linear', externalId, identifier: title, url: `https://linear.app/x/${title}` },
    )
  return { repo, project, task }
}

function memoryCarried(initial: string[] = []) {
  const store = { value: [...initial] }
  const carried: CarriedStore = {
    load: async () => [...store.value],
    save: async (v) => {
      store.value = [...v]
    },
  }
  return { store, carried }
}

const PR = 'https://github.com/acme/web/pull/51'

describe('carryGithubLinks', () => {
  it('links the GitHub pages Linear has attached to the task holding the Linear issue', async () => {
    const { repo, task } = await seed()
    const t = await task('ENG-1', 'lin-1')
    const { store, carried } = memoryCarried()

    const added = await carryGithubLinks({
      repo,
      reports: [{ externalId: 'lin-1', attachedUrls: [PR, 'https://figma.com/file/x'] }],
      carried,
    })

    expect(added.map((l) => [l.taskId, l.externalId])).toEqual([[t.id, 'acme/web#51']])
    const links = await repo.listTaskLinks()
    expect(links.filter((l) => l.source === 'github')).toHaveLength(1)
    expect(store.value).toEqual(['lin-1>acme/web#51'])
  })

  it('links the pages to every task holding the Linear issue', async () => {
    const { repo, task } = await seed()
    const a = await task('ENG-1', 'lin-1')
    const b = await task('ENG-1 again', 'lin-1')
    const { store, carried } = memoryCarried()

    const added = await carryGithubLinks({
      repo,
      reports: [{ externalId: 'lin-1', attachedUrls: [PR] }],
      carried,
    })

    expect(added.map((l) => l.taskId).sort()).toEqual([a.id, b.id].sort())
    expect(store.value).toEqual(['lin-1>acme/web#51'])
  })

  it('links the pages to the holder still missing them', async () => {
    const { repo, task } = await seed()
    const a = await task('ENG-1', 'lin-1')
    const b = await task('ENG-1 again', 'lin-1')
    await repo.linkTask(a.id, githubLinkFromUrl(PR)!)
    const { carried } = memoryCarried()

    const added = await carryGithubLinks({
      repo,
      reports: [{ externalId: 'lin-1', attachedUrls: [PR] }],
      carried,
    })

    expect(added.map((l) => l.taskId)).toEqual([b.id])
  })

  // the user took it off: carrying it over again every few minutes would undo that
  it('never links one again once it was carried over', async () => {
    const { repo, task } = await seed()
    await task('ENG-1', 'lin-1')
    const { carried } = memoryCarried(['lin-1>acme/web#51'])

    const added = await carryGithubLinks({
      repo,
      reports: [{ externalId: 'lin-1', attachedUrls: [PR] }],
      carried,
    })

    expect(added).toEqual([])
    expect((await repo.listTaskLinks()).filter((l) => l.source === 'github')).toEqual([])
  })

  it('leaves a pull request another task holds where it is', async () => {
    const { repo, project, task } = await seed()
    await task('ENG-1', 'lin-1')
    const other = await repo.createTaskFromIssue(
      { projectId: project.id, title: 'Other' },
      { source: 'github', externalId: 'acme/web#51', identifier: 'web#51', url: PR },
    )
    const { store, carried } = memoryCarried()

    const added = await carryGithubLinks({
      repo,
      reports: [{ externalId: 'lin-1', attachedUrls: [PR] }],
      carried,
    })

    expect(added).toEqual([])
    const holders = (await repo.listTaskLinks()).filter((l) => l.externalId === 'acme/web#51')
    expect(holders.map((l) => l.taskId)).toEqual([other.id])
    // not remembered: should the other task let go of it, it is still Linear's to carry
    expect(store.value).toEqual([])
  })

  // GitHub names a repository in any case; the same PR is still the same PR
  it('knows a pull request this task holds already, written in another case', async () => {
    const { repo, task } = await seed()
    const t = await task('ENG-1', 'lin-1')
    await repo.linkTask(t.id, {
      source: 'github',
      externalId: 'acme/web#51',
      identifier: 'web#51',
      url: PR,
    })
    const { store, carried } = memoryCarried()

    const added = await carryGithubLinks({
      repo,
      reports: [{ externalId: 'lin-1', attachedUrls: ['https://github.com/Acme/Web/pull/51'] }],
      carried,
    })

    expect(added).toEqual([])
    expect((await repo.listTaskLinks()).filter((l) => l.source === 'github')).toHaveLength(1)
    expect(store.value).toEqual(['lin-1>acme/web#51'])
  })

  it('forgets what it carried for a Linear issue no task holds any more', async () => {
    const { repo, task } = await seed()
    await task('ENG-1', 'lin-1')
    const { store, carried } = memoryCarried(['gone>acme/web#9', 'lin-1>acme/web#51'])

    await carryGithubLinks({ repo, reports: [], carried })

    expect(store.value).toEqual(['lin-1>acme/web#51'])
  })
})
