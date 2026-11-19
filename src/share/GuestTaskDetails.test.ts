import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { i18n } from '@/i18n'
import { cleanUpAfterEach, mountAttached, pressEscape, settle } from '@/components/ui/dialogTesting'
import GuestTaskDetails from './GuestTaskDetails.vue'
import { GuestCallError, type GuestTaskDetails as Details } from './useGuestPage'

const TASK = { id: 't1', title: 'Buy soil', done: false, dueDate: null, parentId: null }

function details(over: Partial<Details> = {}): Details {
  return {
    ...TASK,
    notes: '**Peat-free**, two bags',
    dueDate: '2026-11-20',
    createdAt: '2026-11-01T08:00:00.000Z',
    completedAt: null,
    ...over,
  }
}

async function open(load: (id: string) => Promise<Details | null>) {
  const wrapper = mountAttached(GuestTaskDetails, { props: { task: TASK, load } })
  await settle()
  return wrapper
}

const q = (test: string) => document.querySelector(`[data-test="${test}"]`)

describe('GuestTaskDetails', () => {
  cleanUpAfterEach()
  beforeEach(() => {
    i18n.global.locale.value = 'en'
    // only the date is fake: the dialog's own timers still run
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-15T12:00:00'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('asks for the opened to-do and shows its state, dates and description', async () => {
    const load = vi.fn(async () => details())
    await open(load)

    expect(load).toHaveBeenCalledWith('t1')
    expect(q('guest-details-title')?.textContent).toBe('Buy soil')
    expect(q('guest-details-status')?.textContent).toContain('Open')
    expect(q('guest-details-due')?.textContent).toBe('Due Friday')
    expect(q('guest-details-created')?.textContent).toBe('11/01/2026')
    expect(q('guest-details-completed')).toBeNull()
    // Markdown, rendered: the bold is an element, not asterisks
    expect(q('guest-details-notes')?.querySelector('strong')?.textContent).toBe('Peat-free')
  })

  it('says when a done to-do was completed, and that it has no description', async () => {
    await open(async () =>
      details({ done: true, notes: '  ', completedAt: '2026-11-10T09:00:00.000Z' }),
    )

    expect(q('guest-details-status')?.textContent).toContain('Done')
    expect(q('guest-details-completed')?.textContent).toBe('11/10/2026')
    expect(q('guest-details-notes')).toBeNull()
    expect(q('guest-details-no-notes')?.textContent).toContain('No description')
  })

  it('marks an open to-do past its day as overdue', async () => {
    await open(async () => details({ dueDate: '2026-11-12' }))

    const due = q('guest-details-due')
    expect(due?.textContent).toContain('Overdue')
    expect(due?.classList.contains('due-overdue')).toBe(true)
  })

  it('says so when the to-do is no longer on the list', async () => {
    await open(async () => {
      throw new GuestCallError(404)
    })

    expect(q('guest-details-gone')).not.toBeNull()
    expect(q('guest-details-retry')).toBeNull()
  })

  it('offers to try again when loading failed', async () => {
    let calls = 0
    await open(async () => {
      calls += 1
      if (calls === 1) throw new TypeError('offline')
      return details()
    })
    expect(q('guest-details-failed')).not.toBeNull()

    ;(q('guest-details-retry') as HTMLButtonElement).click()
    await settle()

    expect(q('guest-details-failed')).toBeNull()
    expect(q('guest-details-notes')).not.toBeNull()
  })

  it('closes from its button and from Escape', async () => {
    const wrapper = await open(async () => details())
    ;(q('guest-details-close') as HTMLButtonElement).click()
    expect(wrapper.emitted('close')).toHaveLength(1)

    pressEscape(q('guest-details') as Element)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('has every word in German too', async () => {
    i18n.global.locale.value = 'de'
    await open(async () => details({ notes: '' }))

    const text = q('guest-details')?.textContent ?? ''
    expect(text).toContain('Keine Beschreibung')
    expect(text).toContain('Erstellt')
    expect(text).not.toMatch(/share\.|taskInfo\.|tasks\./)
  })
})
