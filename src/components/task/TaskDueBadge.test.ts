import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { localDay } from '@/utils/dueDate'
import TaskDueBadge from './TaskDueBadge.vue'

/** The local day `n` days from today. */
function inDays(n: number): string {
  const d = new Date()
  return localDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n))
}

describe('TaskDueBadge', () => {
  beforeEach(() => setActivePinia(createPinia()))

  const badge = (day: string, done = false) =>
    mount(TaskDueBadge, { props: { day, done } }).find('[data-test="task-due"]')

  it('says today and tomorrow in words', () => {
    expect(badge(inDays(0)).text()).toBe('Due today')
    expect(badge(inDays(0)).classes()).toContain('today')
    expect(badge(inDays(1)).text()).toBe('Due tomorrow')
  })

  it('says "Overdue" in words for an open task past its day, not by colour alone', () => {
    const b = badge(inDays(-2))
    expect(b.text()).toMatch(/^Overdue · /)
    expect(b.classes()).toContain('overdue')
  })

  it('a done task only says when it was due', () => {
    const b = badge(inDays(-2), true)
    expect(b.text()).toMatch(/^Due /)
    expect(b.classes()).not.toContain('overdue')
  })

  it('a later day gets its date, with the full date for the pointer', () => {
    const b = badge(inDays(30))
    expect(b.text()).toMatch(/^Due /)
    expect(b.attributes('title')).toBeTruthy()
  })
})
