import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import IdleDialog from './IdleDialog.vue'
import { APP_NAME } from '@/config/app'

beforeEach(() => setActivePinia(createPinia()))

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

const labels = (w: ReturnType<typeof mount>) => w.findAll('.choice-label').map((l) => l.text())
const results = (w: ReturnType<typeof mount>) =>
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
    const wrapper = mount(IdleDialog, { props: coffee })
    expect(wrapper.text()).toContain('What did you do during this time?')
    expect(labels(wrapper)).toEqual(['Worked', 'Took a break', "Didn't work"])
    expect(results(wrapper)).toEqual([
      '20m count as work time. The timer keeps running.',
      '20m is saved as a break. The timer runs on from now.',
      'The timer stops at 10:00 AM. Nothing runs after that.',
    ])
  })

  it('speaks of the timers when several run', () => {
    const wrapper = mount(IdleDialog, { props: { ...coffee, taskTitles: ['A', 'B'] } })
    expect(results(wrapper)[2]).toBe('The timers stop at 10:00 AM. Nothing runs after that.')
  })

  it('emits the chosen answer', async () => {
    const wrapper = mount(IdleDialog, { props: coffee })
    await wrapper.find('[data-test="idle-worked"]').trigger('click')
    await wrapper.find('[data-test="idle-break"]').trigger('click')
    await wrapper.find('[data-test="idle-notWorking"]').trigger('click')
    expect(wrapper.emitted('worked')).toHaveLength(1)
    expect(wrapper.emitted('break')).toHaveLength(1)
    expect(wrapper.emitted('notWorking')).toHaveLength(1)
  })

  it('suggests a break after a short spell, and not working after hours away', () => {
    const primary = (w: ReturnType<typeof mount>) =>
      w.findAll('.choice:not(.secondary)').map((b) => b.attributes('data-test'))
    expect(primary(mount(IdleDialog, { props: coffee }))).toEqual(['idle-break'])
    expect(primary(mount(IdleDialog, { props: overnight }))).toEqual(['idle-notWorking'])
  })

  it('titles the app-closed case as such', () => {
    expect(mount(IdleDialog, { props: overnight }).find('h2').text()).toBe(`${APP_NAME} was closed`)
    expect(mount(IdleDialog, { props: coffee }).find('h2').text()).toBe('You were away')
  })
})
