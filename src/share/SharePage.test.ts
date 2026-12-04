import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { i18n } from '@/i18n'
import SharePage from './SharePage.vue'
import { REFRESH_MS, stepMonth, type ShareReport, type ShareView } from './useSharePage'

const REPORT: ShareReport = {
  month: '2026-09',
  first_month: '2026-08',
  last_month: '2026-10',
  tracked_ms: 2 * 3_600_000,
  tasks: [
    { task: 'Build page', project: 'Website', identifier: 'ENG-1', tracked_ms: 2 * 3_600_000 },
  ],
}

const VIEW: ShareView = {
  client: 'Acme',
  color: '#123456',
  working_now: [{ task: 'Fix the page', project: 'Website' }],
  report: REPORT,
}

/** VIEW with its report changed by `over`. */
function withReport(over: Partial<ShareReport>): ShareView {
  return { ...VIEW, report: { ...REPORT, ...over } }
}

const fetchMock = vi.fn()

function answer(status: number, body?: unknown) {
  return { ok: status < 400, status, json: async () => body } as Response
}

async function mountPage() {
  const wrapper = mount(SharePage)
  await flushPromises()
  return wrapper
}

describe('SharePage', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    window.location.hash = '#kns_token'
    i18n.global.locale.value = 'en'
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    window.location.hash = ''
  })

  it('sends the token in a header, never in the address', async () => {
    fetchMock.mockResolvedValue(answer(200, VIEW))
    await mountPage()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/share$/)
    expect(String(url)).not.toContain('kns_token')
    expect(init.headers.Authorization).toBe('Bearer kns_token')
  })

  it('makes no call without a token, and says the link does not work', async () => {
    window.location.hash = ''
    const wrapper = await mountPage()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="share-gone"]').exists()).toBe(true)
  })

  it('shows the client, what is being worked on, and the month', async () => {
    fetchMock.mockResolvedValue(answer(200, VIEW))
    const wrapper = await mountPage()
    expect(wrapper.get('[data-test="share-client"]').text()).toBe('Acme')
    expect(wrapper.get('[data-test="share-working"]').text()).toContain('Fix the page')
    expect(wrapper.get('[data-test="share-month"]').text()).toBe('September 2026')
    expect(wrapper.get('[data-test="share-row"]').text()).toContain('Build page')
    expect(wrapper.get('[data-test="share-row"]').text()).toContain('ENG-1')
    expect(wrapper.get('[data-test="share-total"]').text()).toBe('2:00')
  })

  it('leaves out the amount column and goals when the answer has none', async () => {
    fetchMock.mockResolvedValue(answer(200, VIEW))
    const wrapper = await mountPage()
    expect(wrapper.find('[data-test="share-amount"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="share-goal"]').exists()).toBe(false)
    expect(wrapper.findAll('thead th')).toHaveLength(2)
  })

  it('shows amounts and goals when the answer has them', async () => {
    fetchMock.mockResolvedValue(
      answer(
        200,
        withReport({
          amount_cents: 16_000,
          currency: 'EUR',
          tasks: [{ ...REPORT.tasks![0], amount_cents: 16_000 }],
          goals: [{ label: 'Minimum', minutes: 240 }],
        }),
      ),
    )
    const wrapper = await mountPage()
    expect(wrapper.get('[data-test="share-amount"]').text()).toContain('160')
    const goal = wrapper.get('[data-test="share-goal"]')
    expect(goal.text()).toContain('Minimum')
    expect(goal.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('50')
  })

  it('shows only the working card for a link that shows only that', async () => {
    fetchMock.mockResolvedValue(answer(200, { client: 'Acme', color: '#123456', working_now: [] }))
    const wrapper = await mountPage()
    expect(wrapper.find('[data-test="share-idle"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="share-month"]').exists()).toBe(false)
  })

  it('shows no working card for a link without it', async () => {
    fetchMock.mockResolvedValue(answer(200, { ...VIEW, working_now: undefined }))
    const wrapper = await mountPage()
    expect(wrapper.find('[data-test="share-working"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="share-row"]').text()).toContain('Build page')
  })

  it('shows goals without a task table for a goals-only link', async () => {
    const goals = [{ label: 'Minimum', minutes: 240 }]
    fetchMock.mockResolvedValue(
      answer(200, {
        client: 'Acme',
        color: '#123456',
        report: { ...REPORT, tasks: undefined, goals },
      }),
    )
    const wrapper = await mountPage()
    expect(wrapper.find('table').exists()).toBe(false)
    expect(wrapper.find('[data-test="share-empty"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="share-goal"]').text()).toContain('2:00 / 4:00')
  })

  it('says so when a goals-only link has no goals', async () => {
    fetchMock.mockResolvedValue(
      answer(200, {
        client: 'Acme',
        color: '#123456',
        report: { ...REPORT, tasks: undefined, goals: [] },
      }),
    )
    const wrapper = await mountPage()
    expect(wrapper.find('[data-test="share-no-goals"]').exists()).toBe(true)
  })

  it('goes between months within what the link shows', async () => {
    fetchMock.mockResolvedValue(answer(200, VIEW))
    const wrapper = await mountPage()
    fetchMock.mockResolvedValue(answer(200, withReport({ month: '2026-08', tasks: [] })))
    await wrapper.get('[data-test="share-previous"]').trigger('click')
    await flushPromises()
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/share\?month=2026-08$/)
    expect(wrapper.find('[data-test="share-empty"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="share-previous"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="share-next"]').attributes('disabled')).toBeUndefined()
  })

  it('keeps the month the reader paged to when an older call answers last', async () => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValue(answer(200, VIEW))
    const wrapper = await mountPage()
    let answerOld!: (r: Response) => void
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answerOld = resolve)))
    fetchMock.mockResolvedValueOnce(answer(200, withReport({ month: '2026-08', tasks: [] })))
    // a refresh of September sets out, then the reader pages back to August
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    await wrapper.get('[data-test="share-previous"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="share-month"]').text()).toBe('August 2026')
    answerOld(answer(200, VIEW))
    await flushPromises()
    expect(wrapper.get('[data-test="share-month"]').text()).toBe('August 2026')
  })

  it('shows two tasks and two goals that read the same', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const twin = { task: 'Support', project: 'Website', identifier: null, tracked_ms: 3_600_000 }
    const other = (task: string) => ({ ...twin, task, tracked_ms: 60_000 })
    const twice = { label: '', minutes: 600 }
    const twins = [twin, { ...twin, tracked_ms: 2 * 3_600_000 }]
    fetchMock.mockResolvedValue(
      answer(200, withReport({ tasks: [other('Build'), ...twins], goals: [twice, twice] })),
    )
    const wrapper = await mountPage()
    // a refresh brings them in another order
    fetchMock.mockResolvedValue(
      answer(200, withReport({ tasks: [...twins, other('Deploy')], goals: [twice, twice] })),
    )
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    const rows = wrapper.findAll('[data-test="share-row"]')
    expect(rows.map((r) => r.text())).toEqual([
      expect.stringContaining('1:00'),
      expect.stringContaining('2:00'),
      expect.stringContaining('Deploy'),
    ])
    expect(wrapper.findAll('[data-test="share-goal"]')).toHaveLength(2)
    const duplicate = warn.mock.calls.some((call) => String(call[0]).includes('Duplicate keys'))
    warn.mockRestore()
    expect(duplicate).toBe(false)
  })

  it('says a turned-off link does not work, and stops asking', async () => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValue(answer(404, { error: 'gone' }))
    const wrapper = await mountPage()
    expect(wrapper.find('[data-test="share-gone"]').exists()).toBe(true)
    await vi.advanceTimersByTimeAsync(REFRESH_MS * 2)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('refreshes the month it shows, and keeps showing it when a refresh fails', async () => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValue(answer(200, VIEW))
    const wrapper = await mountPage()
    fetchMock.mockRejectedValue(new Error('offline'))
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/share\?month=2026-09$/)
    expect(wrapper.get('[data-test="share-client"]').text()).toBe('Acme')
  })

  it('offers to try again when the first load fails', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    const wrapper = await mountPage()
    expect(wrapper.find('[data-test="share-failed"]').exists()).toBe(true)
    fetchMock.mockResolvedValue(answer(200, VIEW))
    await wrapper.get('[data-test="share-retry"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="share-client"]').text()).toBe('Acme')
  })

  it('makes every linked issue a link to its ticket that opens in a new tab', async () => {
    const issues = [
      { identifier: 'ENG-1', url: 'https://linear.app/x/issue/ENG-1' },
      { identifier: 'site#42', url: 'https://github.com/o/site/pull/42' },
      { identifier: 'ENG-2' },
      { identifier: 'ENG-3', url: 'javascript:alert(1)' },
    ]
    fetchMock.mockResolvedValue(
      answer(200, withReport({ tasks: [{ ...REPORT.tasks![0], issues }] })),
    )
    const wrapper = await mountPage()
    const shown = wrapper.findAll('[data-test="share-issue"]')
    expect(shown.map((s) => s.text())).toEqual(['ENG-1', 'site#42', 'ENG-2', 'ENG-3'])
    const links = wrapper.findAll('a[data-test="share-issue"]')
    expect(links.map((a) => a.attributes('href'))).toEqual([
      'https://linear.app/x/issue/ENG-1',
      'https://github.com/o/site/pull/42',
    ])
    for (const a of links) {
      expect(a.attributes('target')).toBe('_blank')
      expect(a.attributes('rel')).toBe('noopener noreferrer')
    }
    expect(links[0].attributes('aria-label')).toBe('ENG-1, opens in a new tab')
    // an issue without a web address is named, not linked
    expect(wrapper.html()).not.toContain('javascript:')
  })

  it('still names the one issue an older server sends', async () => {
    fetchMock.mockResolvedValue(answer(200, VIEW))
    const wrapper = await mountPage()
    expect(wrapper.findAll('[data-test="share-issue"]').map((s) => s.text())).toEqual(['ENG-1'])
    expect(wrapper.find('a[data-test="share-issue"]').exists()).toBe(false)
  })

  it('shows the page in German too', async () => {
    i18n.global.locale.value = 'de'
    fetchMock.mockResolvedValue(answer(200, { ...VIEW, working_now: [] }))
    const wrapper = await mountPage()
    expect(wrapper.get('[data-test="share-idle"]').text()).toBe('Gerade wird an nichts gearbeitet.')
    expect(wrapper.get('[data-test="share-month"]').text()).toBe('September 2026')
  })
})

describe('stepMonth', () => {
  it('crosses a year in both directions', () => {
    expect(stepMonth('2026-12', 1)).toBe('2027-01')
    expect(stepMonth('2026-01', -1)).toBe('2025-12')
  })
})
