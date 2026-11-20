// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { treeRows, type TreeTask } from './taskTree'

const todo = (id: string, parentId: string | null = null, done = false): TreeTask => ({
  id,
  parentId,
  done,
})

const shape = (rows: ReturnType<typeof treeRows>) =>
  rows.map((r) => `${r.task.id}:${r.depth}:${r.childCount}:${r.trail.map(Number).join('')}`)

describe('treeRows', () => {
  it('hangs to-dos under their parent, depth first, in the order sent', () => {
    const tasks = [todo('a'), todo('b'), todo('a1', 'a'), todo('a2', 'a'), todo('a1x', 'a1')]
    expect(shape(treeRows(tasks, new Set()))).toEqual([
      'a:0:2:',
      'a1:1:1:1',
      'a1x:2:0:10',
      'a2:1:0:0',
      'b:0:0:',
    ])
  })

  it('leaves out the to-dos under a folded head, and keeps its count', () => {
    const tasks = [todo('a'), todo('a1', 'a'), todo('a1x', 'a1')]
    expect(shape(treeRows(tasks, new Set(['a'])))).toEqual(['a:0:1:'])
  })

  it('keeps a done head in its place while it holds open to-dos, and leaves other done ones out', () => {
    const tasks = [
      todo('a'),
      todo('d', 'a', true),
      todo('d1', 'd'),
      todo('d2', 'd', true),
      todo('top', null, true),
    ]
    expect(shape(treeRows(tasks, new Set()))).toEqual(['a:0:1:', 'd:1:1:0', 'd1:2:0:00'])
  })

  it('keeps every done to-do between an open one and the top', () => {
    const tasks = [todo('h', null, true), todo('m', 'h', true), todo('leaf', 'm')]
    expect(shape(treeRows(tasks, new Set()))).toEqual(['h:0:1:', 'm:1:1:0', 'leaf:2:0:00'])
  })

  it('lets a done head go once its last open to-do is done', () => {
    const tasks = [todo('h', null, true), todo('c', 'h', true), todo('b')]
    expect(shape(treeRows(tasks, new Set()))).toEqual(['b:0:0:'])
  })

  it('puts a to-do whose parent is not in the list at the top, instead of dropping it', () => {
    expect(shape(treeRows([todo('lost', 'gone')], new Set()))).toEqual(['lost:0:0:'])
  })

  it('stops at a loop of parents instead of running forever', () => {
    const tasks = [todo('x', 'y', true), todo('y', 'x', true), todo('z', 'x')]
    expect(shape(treeRows(tasks, new Set()))).toEqual(['z:0:0:'])
  })
})
