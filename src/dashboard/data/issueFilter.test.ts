// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { TimeEntry } from '@/domain/types'
import type { TaskLink } from '@/storage/Repository'
import { filterByIssue } from './issueFilter'

const entry = (id: string, taskId: string) => ({ id, taskId }) as TimeEntry
const entries = [entry('e1', 'linked'), entry('e2', 'plain'), entry('e3', 'unlinked-later')]
const links = new Map<string, readonly TaskLink[]>([
  ['linked', [{ taskId: 'linked' } as TaskLink]],
  ['unlinked-later', []],
])

describe('the hasIssue filter', () => {
  it('keeps every entry without it', () => {
    expect(filterByIssue(entries, links, undefined).map((e) => e.id)).toEqual(['e1', 'e2', 'e3'])
  })

  it('keeps the time on tasks linked to an issue', () => {
    expect(filterByIssue(entries, links, true).map((e) => e.id)).toEqual(['e1'])
  })

  it('keeps the time on tasks linked to none, an emptied list included', () => {
    expect(filterByIssue(entries, links, false).map((e) => e.id)).toEqual(['e2', 'e3'])
  })
})
