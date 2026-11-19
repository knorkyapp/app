// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { treeRows, type TreeTask } from './taskTree'

const todo = (id: string, parentId: string | null = null, done = false): TreeTask => ({
  id,
  parentId,
  done,
})

/** The tree over a list, as both pages call it: its open tasks, parents looked up in all of it. */
const tree = (tasks: TreeTask[], folded: ReadonlySet<string>) =>
  treeRows(
    tasks.filter((t) => !t.done),
    tasks,
    folded,
  )

const shape = (rows: ReturnType<typeof treeRows>) =>
  rows.map((r) => `${r.task.id}:${r.depth}:${r.childCount}:${r.trail.map(Number).join('')}`)

describe('treeRows', () => {
  it('hangs to-dos under their parent, depth first, in the order sent', () => {
    const tasks = [todo('a'), todo('b'), todo('a1', 'a'), todo('a2', 'a'), todo('a1x', 'a1')]
    expect(shape(tree(tasks, new Set()))).toEqual([
      'a:0:2:',
      'a1:1:1:1',
      'a1x:2:0:10',
      'a2:1:0:0',
      'b:0:0:',
    ])
  })

  it('leaves out the to-dos under a folded head, and keeps its count', () => {
    const tasks = [todo('a'), todo('a1', 'a'), todo('a1x', 'a1')]
    expect(shape(tree(tasks, new Set(['a'])))).toEqual(['a:0:1:'])
  })

  it('leaves done to-dos out, and lifts what was under one a level up', () => {
    const tasks = [todo('a'), todo('d', 'a', true), todo('d1', 'd'), todo('top', null, true)]
    expect(shape(tree(tasks, new Set()))).toEqual(['a:0:1:', 'd1:1:0:0'])
  })

  it('puts a to-do whose parent is not in the list at the top, instead of dropping it', () => {
    expect(shape(tree([todo('lost', 'gone')], new Set()))).toEqual(['lost:0:0:'])
  })

  it('stops at a loop of parents instead of running forever', () => {
    const tasks = [todo('x', 'y', true), todo('y', 'x', true), todo('z', 'x')]
    expect(shape(tree(tasks, new Set()))).toEqual(['z:0:0:'])
  })
})
