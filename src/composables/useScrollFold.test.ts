import { describe, it, expect, afterEach, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import {
  foldDuration,
  useScrollFold,
  FOLD_MAX_MS,
  FOLD_MIN_MS,
  FOLD_MAX_SPEED,
  FOLD_MIN_SPEED,
  UNFOLD_MS,
} from './useScrollFold'

describe('foldDuration', () => {
  it('folds slowly for a slow scroll and fast for a flick', () => {
    expect(foldDuration(FOLD_MIN_SPEED)).toBe(FOLD_MAX_MS)
    expect(foldDuration(FOLD_MAX_SPEED)).toBe(FOLD_MIN_MS)
    const mid = foldDuration((FOLD_MIN_SPEED + FOLD_MAX_SPEED) / 2)
    expect(mid).toBe((FOLD_MIN_MS + FOLD_MAX_MS) / 2)
  })

  it('stays within its bounds past either speed', () => {
    expect(foldDuration(0)).toBe(FOLD_MAX_MS)
    expect(foldDuration(50)).toBe(FOLD_MIN_MS)
  })
})

describe('useScrollFold', () => {
  let wrapper: VueWrapper | null = null
  let fold!: ReturnType<typeof useScrollFold>
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  function setup() {
    wrapper = mount(
      defineComponent({
        setup() {
          fold = useScrollFold((el) => el.classList.contains('own'))
          return () => h('div')
        },
      }),
    )
  }
  function scroller(className = 'page') {
    const el = document.createElement('div')
    el.className = className
    document.body.appendChild(el)
    return el
  }
  // a scroll event at `top`, seen at `at` ms
  function scrollTo(el: HTMLElement, top: number, at: number) {
    vi.spyOn(performance, 'now').mockReturnValue(at)
    el.scrollTop = top
    el.dispatchEvent(new Event('scroll'))
  }

  it('folds once a scroll has gone far enough, at its pace', () => {
    setup()
    const page = scroller()
    // 5 px every 50 ms: a slow scroll
    scrollTo(page, 0, 1000)
    scrollTo(page, 5, 1050)
    scrollTo(page, 10, 1100)
    expect(fold.folded.value).toBe(false)
    for (let i = 3; i <= 5; i++) scrollTo(page, i * 5, 1000 + i * 50)
    expect(fold.folded.value).toBe(true)
    expect(fold.durationMs.value).toBe(foldDuration(25 / 250))
    expect(fold.durationMs.value).toBe(FOLD_MAX_MS)
  })

  it('folds fast for a flick', () => {
    setup()
    const page = scroller()
    scrollTo(page, 0, 1000)
    scrollTo(page, 200, 1040)
    expect(fold.folded.value).toBe(true)
    expect(fold.durationMs.value).toBe(FOLD_MIN_MS)
  })

  it('leaves it as it is on a scroll up', () => {
    setup()
    const page = scroller()
    scrollTo(page, 500, 1000)
    scrollTo(page, 400, 1100)
    expect(fold.folded.value).toBe(false)
  })

  it('unfolds back at the top, at the pace of the scroll that got there', () => {
    setup()
    const page = scroller()
    scrollTo(page, 0, 1000)
    scrollTo(page, 600, 1040)
    expect(fold.folded.value).toBe(true)
    scrollTo(page, 300, 2000) // up again, after a pause: still folded
    expect(fold.folded.value).toBe(true)
    scrollTo(page, 200, 2100)
    scrollTo(page, 100, 2200)
    expect(fold.folded.value).toBe(true)
    scrollTo(page, 0, 2300) // 300 px in 300 ms
    expect(fold.folded.value).toBe(false)
    expect(fold.durationMs.value).toBe(foldDuration(1))
  })

  it('unfolds only when the element that folded it is back at its top', () => {
    setup()
    const page = scroller()
    const list = scroller('list')
    scrollTo(page, 0, 1000)
    scrollTo(page, 600, 1040)
    scrollTo(list, 100, 2000)
    scrollTo(list, 0, 2100)
    expect(fold.folded.value).toBe(true)
  })

  it('ignores the scrolling it is told is its own', () => {
    setup()
    const own = scroller('own')
    scrollTo(own, 0, 1000)
    scrollTo(own, 300, 1100)
    expect(fold.folded.value).toBe(false)
  })

  it('unfolds at a steady pace, and stays unfolded until the next scroll', () => {
    setup()
    const page = scroller()
    scrollTo(page, 0, 1000)
    scrollTo(page, 200, 1040)
    fold.unfold()
    expect(fold.folded.value).toBe(false)
    expect(fold.durationMs.value).toBe(UNFOLD_MS)
    scrollTo(page, 400, 2000) // a new scroll, after a pause
    expect(fold.folded.value).toBe(false)
    scrollTo(page, 450, 2100)
    expect(fold.folded.value).toBe(true)
  })
})
