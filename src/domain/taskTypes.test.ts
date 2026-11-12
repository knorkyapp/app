// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { DEFAULT_TASK_TYPE, TASK_TYPES, isTaskType, tracksTime } from './taskTypes'

describe('task types', () => {
  it('lists the types in the order the UI shows them', () => {
    expect(TASK_TYPES).toEqual(['timed', 'todo'])
    expect(DEFAULT_TASK_TYPE).toBe('timed')
  })

  it('tracks time for timed tasks only', () => {
    expect(tracksTime('timed')).toBe(true)
    expect(tracksTime('todo')).toBe(false)
  })

  it('treats a type this app does not know as not tracking time', () => {
    expect(tracksTime('later-kind')).toBe(false)
  })

  it('recognises known types', () => {
    expect(isTaskType('todo')).toBe(true)
    expect(isTaskType('timed')).toBe(true)
    expect(isTaskType('x')).toBe(false)
    expect(isTaskType(undefined)).toBe(false)
    expect(isTaskType('toString')).toBe(false)
  })
})
