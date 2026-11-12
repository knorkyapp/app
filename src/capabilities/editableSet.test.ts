// @vitest-environment node
import { describe, expect, it } from 'vitest'
import serverCases from '../../server/tests/fixtures/editable-set.json'
import {
  editableSet,
  isDefaultProject,
  parseInstant,
  type Limits,
  type TreeNode,
} from './editableSet'

// The server's own cases: the app's rule must give the same answer for each.
interface Case {
  name: string
  limits: Limits
  workspaces: TreeNode[]
  clients: TreeNode[]
  projects: TreeNode[]
  editable: { workspaces: string[]; clients: string[]; projects: string[] }
}

const cases = serverCases as Case[]

describe('editableSet, on the server fixture', () => {
  it('has cases', () => {
    expect(cases.length).toBeGreaterThan(5)
  })

  for (const c of cases) {
    it(c.name, () => {
      const set = editableSet(c.limits, c)
      const pick = (nodes: TreeNode[], is: (id: string) => boolean) =>
        nodes
          .filter((n) => is(n.id))
          .map((n) => n.id)
          .sort()
      expect(pick(c.workspaces, set.workspace)).toEqual([...c.editable.workspaces].sort())
      expect(pick(c.clients, set.client)).toEqual([...c.editable.clients].sort())
      expect(pick(c.projects, set.project)).toEqual([...c.editable.projects].sort())
    })
  }
})

describe('isDefaultProject', () => {
  it('needs its own client', () => {
    expect(isDefaultProject('c1:no-project', 'c1')).toBe(true)
    expect(isDefaultProject('c1:no-project', 'c2')).toBe(false)
    expect(isDefaultProject('c1:no-project', null)).toBe(false)
    expect(isDefaultProject(':no-project', '')).toBe(false)
  })
})

describe('parseInstant', () => {
  it('reads RFC 3339 only, as the server does', () => {
    expect(parseInstant('2026-01-01')).toBeNull()
    expect(parseInstant('not a date')).toBeNull()
    expect(parseInstant('2026-01-01T00:00:00Z')?.ms).toBe(Date.UTC(2026, 0, 1))
    expect(parseInstant('2026-01-01 02:00:00+02:00')?.ms).toBe(Date.UTC(2026, 0, 1))
  })

  it('keeps digits past the millisecond, so close times still sort by time', () => {
    const set = editableSet(
      { workspaces: 1, clients: null, projects: null, tasks: null },
      {
        workspaces: [
          { id: 'a', created_at: '2026-01-01T00:00:00.0002Z' },
          { id: 'b', created_at: '2026-01-01T00:00:00.0001Z' },
        ],
        clients: [],
        projects: [],
      },
    )
    expect(set.workspace('b')).toBe(true)
    expect(set.workspace('a')).toBe(false)
  })
})
