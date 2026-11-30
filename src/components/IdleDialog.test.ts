import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import IdleDialog from './IdleDialog.vue'
import { cleanUpAfterEach, mountAttached, pressEscape, pressTab, settle } from './ui/dialogTesting'
import AppDialog from './ui/AppDialog.vue'

cleanUpAfterEach()
const mount = mountAttached
import { APP_NAME } from '@/config/app'
import { useSettingsStore } from '@/stores/settings'

beforeEach(() => setActivePinia(createPinia()))

/** The break answer is there only with breaks switched on in the settings. */
const withBreaks = () => (useSettingsStore().breaksEnabled = true)

// local clock times, so the day words and times read the same in any zone
const iso = (day: number, h: number, m: number) => new Date(2026, 9, day, h, m).toISOString()

const overnight = {
  awaySeconds: 11 * 3600 + 40 * 60,
  idleStartIso: iso(9, 23, 30),
  returnedIso: iso(10, 11, 10),
  reason: 'closed' as const,
  taskTitles: ['Evaluate SDK upgrade'],
}
const coffee = {
  awaySeconds: 20 * 60,
  idleStartIso: iso(10, 10, 0),
  returnedIso: iso(10, 10, 20),
  taskTitles: ['Evaluate SDK upgrade'],
}

const labels = (w: ReturnType<typeof mountAttached>) =>
  w.findAll('.choice-label').map((l) => l.text())
const results = (w: ReturnType<typeof mountAttached>) =>
  w.findAll('[data-test="idle-result"]').map((r) => r.text())

describe('IdleDialog', () => {
  it('says when the user left and came back, and for how long', () => {
    const wrapper = mount(IdleDialog, { props: overnight })
    expect(wrapper.find('[data-test="idle-period"]').text()).toBe(
      'yesterday 11:30 PM – today 11:10 AM · 11h 40m',
    )
    expect(wrapper.find('.period strong').text()).toBe('11h 40m')
  })

  it('names a day both ends share only once', () => {
    const wrapper = mount(IdleDialog, { props: coffee })
    expect(wrapper.find('[data-test="idle-period"]').text()).toBe('today 10:00 AM – 10:20 AM · 20m')
  })

  it('names the running timer, and how many more there are', async () => {
    const wrapper = mount(IdleDialog, { props: overnight })
    expect(wrapper.find('[data-test="idle-tasks"]').text()).toBe('Timer: Evaluate SDK upgrade')
    await wrapper.setProps({ taskTitles: ['Evaluate SDK upgrade', 'Review', 'Deploy'] })
    expect(wrapper.find('[data-test="idle-tasks"]').text()).toBe(
      'Timer: Evaluate SDK upgrade + 2 more',
    )
  })

  it('asks what the user did, and says what each answer does', () => {
    withBreaks()
    const wrapper = mount(IdleDialog, { props: coffee })
    expect(wrapper.text()).toContain('What did you do during this time?')
    expect(labels(wrapper)).toEqual(['Worked', 'Took a break', "Didn't work"])
    expect(results(wrapper)).toEqual([
      '20m count as work time. The timer keeps running.',
      '20m is saved as a break. The timer runs on from now.',
      '20m is not counted. The timer stops at 10:00 AM.',
    ])
  })

  it('while breaks are off, offers "stepped away", which saves no break', () => {
    const wrapper = mount(IdleDialog, { props: coffee })
    expect(labels(wrapper)).toEqual(['Worked', 'Stepped away', "Didn't work"])
    expect(results(wrapper)[1]).toBe('20m is not counted. The timer runs on from now.')
  })

  // the coffee cup means a break; without breaks it would promise one
  const awayIcon = (w: ReturnType<typeof mountAttached>) =>
    w.find('[data-test="idle-away"] svg').classes().join(' ')

  it('shows "stepped away" without the coffee cup while breaks are off', () => {
    const wrapper = mount(IdleDialog, { props: coffee })
    expect(awayIcon(wrapper)).not.toMatch(/coffee/)
    expect(awayIcon(wrapper)).toMatch(/timer-reset/)
  })

  it('shows "took a break" with the coffee cup while breaks are on', () => {
    withBreaks()
    const wrapper = mount(IdleDialog, { props: coffee })
    expect(awayIcon(wrapper)).toMatch(/coffee/)
  })

  it('says how much time "did not work" leaves uncounted', () => {
    const wrapper = mount(IdleDialog, { props: overnight })
    expect(wrapper.find('[data-test="idle-notWorking"] [data-test="idle-result"]').text()).toBe(
      '11h 40m is not counted. The timer stops at 11:30 PM.',
    )
  })

  it('speaks of the timers when several run', () => {
    const wrapper = mount(IdleDialog, { props: { ...coffee, taskTitles: ['A', 'B'] } })
    expect(results(wrapper).at(-1)).toBe('20m is not counted. The timers stop at 10:00 AM.')
  })

  it('leads each answer with its own icon and colour', () => {
    withBreaks()
    const wrapper = mount(IdleDialog, { props: coffee })
    const choices = wrapper.findAll('.choice')
    expect(choices.map((c) => c.find('svg.choice-icon').exists())).toEqual([true, true, true])
    expect(choices.map((c) => c.classes().find((k) => k.startsWith('tone-')))).toEqual([
      'tone-worked',
      'tone-away',
      'tone-notWorking',
    ])
  })

  it('emits the chosen answer', async () => {
    withBreaks()
    const wrapper = mount(IdleDialog, { props: coffee })
    await wrapper.find('[data-test="idle-worked"]').trigger('click')
    await wrapper.find('[data-test="idle-away"]').trigger('click')
    await wrapper.find('[data-test="idle-notWorking"]').trigger('click')
    expect(wrapper.emitted('worked')).toHaveLength(1)
    expect(wrapper.emitted('away')).toHaveLength(1)
    expect(wrapper.emitted('notWorking')).toHaveLength(1)
  })

  const primary = (w: ReturnType<typeof mountAttached>) =>
    w.findAll('.choice:not(.muted)').map((b) => b.attributes('data-test'))

  it('suggests a break after a short spell, and not working after hours away', () => {
    withBreaks()
    expect(primary(mount(IdleDialog, { props: coffee }))).toEqual(['idle-away'])
    expect(primary(mount(IdleDialog, { props: overnight }))).toEqual(['idle-notWorking'])
  })

  it('suggests "stepped away" after a short spell while breaks are off', () => {
    expect(primary(mount(IdleDialog, { props: coffee }))).toEqual(['idle-away'])
    expect(primary(mount(IdleDialog, { props: overnight }))).toEqual(['idle-notWorking'])
  })

  it('titles the app-closed case as such', () => {
    expect(mount(IdleDialog, { props: overnight }).find('h2').text()).toBe(`${APP_NAME} was closed`)
    expect(mount(IdleDialog, { props: coffee }).find('h2').text()).toBe('You were away')
  })
})

describe('IdleDialog, keyboard', () => {
  async function openFrom(opener: HTMLElement) {
    document.body.appendChild(opener)
    opener.focus()
    const wrapper = mountAttached(IdleDialog, { props: coffee })
    await settle()
    return wrapper
  }

  it('is a dialog named by its title, with the focus on the suggested answer', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const dlg = document.querySelector('[role="dialog"]')!
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'You were away',
    )
    expect(document.activeElement).toBe(wrapper.get('[data-test="idle-away"]').element)
  })

  it('keeps Tab inside, in both directions', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const first = wrapper.get('[data-test="idle-worked"]').element as HTMLElement
    const last = wrapper.get('[data-test="idle-notWorking"]').element as HTMLElement
    last.focus()
    pressTab(last)
    expect(document.activeElement).toBe(first)
    pressTab(first, { shift: true })
    expect(document.activeElement).toBe(last)
  })

  it('does not answer for the user on Escape or a click on the backdrop', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    pressEscape(wrapper.get('[data-test="idle-away"]').element)
    await settle()
    await document
      .querySelector('.app-dialog-overlay')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    // both reached the dialog as a request to close, and it stayed: without
    // this the test would pass on a key or click that never arrived
    expect(wrapper.findComponent(AppDialog).emitted('close')).toHaveLength(2)
    for (const answer of ['worked', 'away', 'notWorking']) {
      expect(wrapper.emitted(answer)).toBeUndefined()
    }
    expect(wrapper.find('[data-test="idle-away"]').exists()).toBe(true)
  })
})
