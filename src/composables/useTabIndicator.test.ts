import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick, defineComponent, reactive } from 'vue'
import { mount, enableAutoUnmount } from '@vue/test-utils'

let desktop = false
vi.mock('@/storage', () => ({ isTauri: () => desktop }))
const timer = reactive({ runningEntries: [] as Array<{ taskId: string }> })
vi.mock('@/stores/timer', () => ({ useTimerStore: () => timer }))
// The words are useRunningTaskTitle's (tested there): here, the task ids.
vi.mock('@/composables/useRunningTaskTitle', async () => {
  const { computed } = await import('vue')
  return {
    useRunningTaskTitle: () =>
      computed(() => timer.runningEntries.map((e) => e.taskId).join(' ') || null),
  }
})
const settings = reactive({ indicatorColor: '#ff0000' })
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }))
// jsdom has no 2D canvas: the badged icon is a stand-in naming its color.
const renderBadgedIcon = vi.fn((_img: unknown, color: string) => `data:image/png;badge=${color}`)
vi.mock('@/utils/runningBadge', () => ({
  renderBadgedIcon: (img: unknown, color: string) => renderBadgedIcon(img, color),
}))

import { useTabIndicator, runningTitle, RUNNING_MARK } from './useTabIndicator'

const Host = defineComponent({
  setup() {
    useTabIndicator()
    return () => null
  },
})

const icons = () =>
  Array.from(document.querySelectorAll('link[rel~="icon"]')).map((l) => [
    l.getAttribute('href'),
    l.getAttribute('type'),
  ])

describe('useTabIndicator', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    desktop = false
    timer.runningEntries = []
    settings.indicatorColor = '#ff0000'
    renderBadgedIcon.mockClear()
    document.head.innerHTML =
      '<title>App</title>' +
      '<link rel="icon" href="/favicon.svg" type="image/svg+xml" />' +
      '<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48" />'
    // jsdom loads no images; the icon "loads" at once
    HTMLImageElement.prototype.decode = vi.fn(async () => {})
  })
  afterEach(() => {
    document.head.innerHTML = ''
  })

  it('puts the running task between a dot and the app name', () => {
    expect(runningTitle('App', null)).toBe('App')
    expect(runningTitle('App', 'Write offer +1')).toBe('● Write offer +1 — App')
  })

  /** A sign with an emoji form (⏸, ▶) is drawn as a coloured picture in a tab. */
  it('marks the title with a sign that stays plain text', () => {
    expect(RUNNING_MARK).not.toMatch(/\p{Extended_Pictographic}/u)
  })

  it('follows the running task', async () => {
    mount(Host)
    timer.runningEntries = [{ taskId: 'a' }, { taskId: 'b' }]
    await nextTick()
    expect(document.title).toBe(`${RUNNING_MARK} a b — App`)
  })

  it('marks the title and badges the icon while a timer runs, and undoes both on stop', async () => {
    mount(Host)
    expect(document.title).toBe('App')
    expect(icons()).toEqual([
      ['/favicon.svg', 'image/svg+xml'],
      ['/favicon.ico', null],
    ])

    timer.runningEntries = [{ taskId: 'a' }]
    await nextTick()
    expect(document.title).toBe(`${RUNNING_MARK} a — App`)
    await vi.waitFor(() =>
      expect(icons()).toEqual([
        ['data:image/png;badge=#ff0000', 'image/png'],
        ['data:image/png;badge=#ff0000', 'image/png'],
      ]),
    )

    timer.runningEntries = []
    await nextTick()
    expect(document.title).toBe('App')
    expect(icons()).toEqual([
      ['/favicon.svg', 'image/svg+xml'],
      ['/favicon.ico', null],
    ])
  })

  it('redraws the badge in a newly chosen color', async () => {
    timer.runningEntries = [{ taskId: 'a' }]
    mount(Host)
    await vi.waitFor(() => expect(icons()[0][0]).toBe('data:image/png;badge=#ff0000'))
    settings.indicatorColor = '#00ff00'
    await vi.waitFor(() => expect(icons()[0][0]).toBe('data:image/png;badge=#00ff00'))
    expect(document.title).toBe(`${RUNNING_MARK} a — App`) // marked once, not twice
  })

  it('keeps the plain icon when the timer stops before the icon has loaded', async () => {
    let loaded!: () => void
    HTMLImageElement.prototype.decode = vi.fn(() => new Promise<void>((r) => (loaded = r)))
    mount(Host)
    timer.runningEntries = [{ taskId: 'a' }]
    await nextTick()
    timer.runningEntries = []
    await nextTick()
    loaded()
    await new Promise((r) => setTimeout(r))
    expect(icons()[0]).toEqual(['/favicon.svg', 'image/svg+xml'])
    expect(document.title).toBe('App')
  })

  it('leaves the title and icon alone in the desktop app', async () => {
    desktop = true
    timer.runningEntries = [{ taskId: 'a' }]
    mount(Host)
    await new Promise((r) => setTimeout(r))
    expect(document.title).toBe('App')
    expect(icons()[0]).toEqual(['/favicon.svg', 'image/svg+xml'])
  })
})
