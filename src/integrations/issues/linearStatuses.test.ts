// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { fetchLinearStatuses, LINEAR_BATCH } from './linearStatuses'
import type { LinearAccess } from './linearAccess'

function access(answer: (ids: string[]) => unknown) {
  const sent: { query: string; variables: { ids: string[]; first: number } }[] = []
  const fake: LinearAccess = {
    hasKey: async () => true,
    async send(body) {
      const parsed = JSON.parse(body)
      sent.push(parsed)
      return {
        status: 200,
        ok: true,
        headers: { get: () => null },
        json: async () => ({ data: answer(parsed.variables.ids) }),
      }
    },
  }
  return { fake, sent }
}

const node = (id: string, type: string, name: string) => ({ id, state: { type, name } })

describe('fetchLinearStatuses', () => {
  it('asks for every issue in one request, by id, archived ones included', async () => {
    const { fake, sent } = access(() => ({
      issues: { nodes: [node('a', 'started', 'In Review'), node('b', 'completed', 'Done')] },
    }))

    const reports = await fetchLinearStatuses(fake, ['a', 'b'])

    expect(sent).toHaveLength(1)
    expect(sent[0].variables).toEqual({ ids: ['a', 'b'], first: 2 })
    expect(sent[0].query).toMatch(/filter: \{ id: \{ in: \$ids \} \}/)
    expect(sent[0].query).toMatch(/includeArchived: true/)
    expect(reports).toEqual([
      { externalId: 'a', status: 'inProgress', statusName: 'In Review' },
      { externalId: 'b', status: 'done', statusName: 'Done' },
    ])
  })

  it('splits a long list into batches', async () => {
    const ids = Array.from({ length: LINEAR_BATCH + 5 }, (_, i) => `id-${i}`)
    const { fake, sent } = access((batch) => ({
      issues: { nodes: batch.map((id) => node(id, 'unstarted', 'Todo')) },
    }))

    const reports = await fetchLinearStatuses(fake, ids)

    expect(sent.map((s) => s.variables.ids.length)).toEqual([LINEAR_BATCH, 5])
    expect(reports).toHaveLength(ids.length)
  })

  it('leaves out an issue Linear does not return, or a state type it does not know', async () => {
    const { fake } = access(() => ({
      issues: { nodes: [node('a', 'someday', 'Later'), node('b', 'duplicate', 'Duplicate')] },
    }))
    expect(await fetchLinearStatuses(fake, ['a', 'b', 'c'])).toEqual([
      { externalId: 'b', status: 'canceled', statusName: 'Duplicate' },
    ])
  })

  it('reads the attached pages only when asked to', async () => {
    const withLinks = (id: string) => ({
      ...node(id, 'started', 'In Progress'),
      attachments: { nodes: [{ url: 'https://github.com/acme/web/pull/51' }] },
    })
    const { fake, sent } = access((ids) => ({ issues: { nodes: ids.map(withLinks) } }))

    const plain = await fetchLinearStatuses(fake, ['a'])
    expect(sent[0].query).not.toMatch(/attachments/)
    expect(plain[0]).not.toHaveProperty('attachedUrls')

    const attached = await fetchLinearStatuses(fake, ['a'], undefined, { attachments: true })
    expect(sent[1].query).toMatch(/attachments\(first: \d+\) \{ nodes \{ url \} \}/)
    expect(attached).toEqual([
      {
        externalId: 'a',
        status: 'inProgress',
        statusName: 'In Progress',
        attachedUrls: ['https://github.com/acme/web/pull/51'],
      },
    ])
  })

  it('asks nothing for no issues', async () => {
    const { fake, sent } = access(() => ({}))
    expect(await fetchLinearStatuses(fake, [])).toEqual([])
    expect(sent).toHaveLength(0)
  })
})
