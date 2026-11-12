// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { fillPendingLinks } from './fillPendingLinks'
import type { LinkResolver } from './superProductivityImport'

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
  const task = (title: string, externalId: string, details = {}) =>
    repo.createTaskFromIssue(
      { projectId: project.id, title },
      { source: 'linear', externalId, ...details },
    )
  return { repo, task }
}

const found: LinkResolver = async (link) => ({
  identifier: `ENG-${link.externalId}`,
  url: `https://linear.app/acme/issue/ENG-${link.externalId}`,
})

describe('fillPendingLinks', () => {
  it('stores the identifier and url of every waiting link', async () => {
    const { repo, task } = await seed()
    const t = await task('Imported', '7')

    expect(await fillPendingLinks(repo, found)).toEqual({ filled: 1, waiting: 0 })

    expect(await repo.getTaskLink(t.id)).toMatchObject({
      externalId: '7',
      identifier: 'ENG-7',
      url: 'https://linear.app/acme/issue/ENG-7',
    })
  })

  it('does not ask about links that already have their details', async () => {
    const { repo, task } = await seed()
    await task('Linked', '1', { identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' })
    const resolve = vi.fn(found)

    expect(await fillPendingLinks(repo, resolve)).toEqual({ filled: 0, waiting: 0 })
    expect(resolve).not.toHaveBeenCalled()
  })

  it('keeps a link waiting while the tracker cannot answer, or says the issue is gone', async () => {
    const { repo, task } = await seed()
    const notNow = await task('Offline', '2')
    const deleted = await task('Deleted', '3')
    const resolve: LinkResolver = async (link) => (link.externalId === '3' ? 'gone' : null)

    expect(await fillPendingLinks(repo, resolve)).toEqual({ filled: 0, waiting: 2 })

    expect((await repo.getTaskLink(notNow.id))?.identifier).toBeNull()
    expect((await repo.getTaskLink(deleted.id))?.identifier).toBeNull()
  })

  it('goes on with the rest when one answer cannot be stored', async () => {
    const { repo, task } = await seed()
    await task('Bad url', 'bad')
    const good = await task('Good', '4')
    const resolve: LinkResolver = async (link) =>
      link.externalId === 'bad' ? { identifier: 'ENG-0', url: 'javascript:alert(1)' } : found(link)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect(await fillPendingLinks(repo, resolve)).toEqual({ filled: 1, waiting: 1 })

    expect((await repo.getTaskLink(good.id))?.identifier).toBe('ENG-4')
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})
