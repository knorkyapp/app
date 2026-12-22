import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import type { Note } from '@/domain/notes'
import { testRouter } from '@/components/ui/routerTesting'
import { openedNote } from '@/router/viewTransition'
import NoteGrid from './NoteGrid.vue'

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => {
  document.body.innerHTML = ''
  i18n.global.locale.value = 'en'
})

function note(id: string, pinned = false): Note {
  return {
    id,
    workspaceId: 'w1',
    clientId: null,
    projectId: null,
    type: 'normal',
    title: id,
    body: '',
    bodyRev: 'r1',
    noteDate: '2026-12-17',
    conflictOf: null,
    pinned,
    color: null,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
  }
}

function show(notes: Note[]) {
  return mount(NoteGrid, {
    props: { notes, contextOf: () => '' },
    global: { plugins: [testRouter()] },
    attachTo: document.body,
  })
}

const titles = (list: Element) =>
  [...list.querySelectorAll('[data-test="note-card-title"]')].map((t) => t.textContent?.trim())

describe('NoteGrid', () => {
  it('puts the pinned notes in a named group above the others, in their order', () => {
    const wrapper = show([note('a', true), note('b', true), note('c'), note('d')])
    const lists = wrapper.findAll('[data-test="notes-grid"]')
    expect(lists).toHaveLength(2)
    expect(titles(lists[0]!.element)).toEqual(['a', 'b'])
    expect(titles(lists[1]!.element)).toEqual(['c', 'd'])
    const pinned = wrapper.get('[data-test="notes-group-pinned"]')
    const others = wrapper.get('[data-test="notes-group-others"]')
    expect(pinned.text()).toBe('Pinned')
    expect(others.text()).toBe('Others')
    expect(lists[0]!.attributes('aria-labelledby')).toBe(pinned.attributes('id'))
    expect(lists[1]!.attributes('aria-labelledby')).toBe(others.attributes('id'))
  })

  describe('a long list', () => {
    let near: () => void
    beforeEach(() => {
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
            near = () => seen([{ isIntersecting: true }])
          }
          observe() {}
          disconnect() {}
        },
      )
    })
    afterEach(() => {
      vi.unstubAllGlobals()
      openedNote.value = null
    })
    const many = (n: number, pinned = 0) =>
      Array.from({ length: n }, (_, i) => note(`n${i}`, i < pinned))
    const cards = (w: ReturnType<typeof show>) => w.findAll('[data-test="note-card"]').length

    it('draws a batch at a time, as its end comes near', async () => {
      const wrapper = show(many(130))
      await nextTick() // the end is watched once it is drawn
      expect(cards(wrapper)).toBe(60)
      near()
      await nextTick()
      expect(cards(wrapper)).toBe(120)
      near()
      await nextTick()
      expect(cards(wrapper)).toBe(130)
    })

    it('names the groups from the start, also when only pinned notes are drawn', () => {
      const wrapper = show(many(100, 70))
      expect(wrapper.find('[data-test="notes-group-pinned"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="notes-group-others"]').exists()).toBe(false)
    })

    it('draws as far as the note just come back from', () => {
      openedNote.value = 'n99'
      expect(cards(show(many(130)))).toBe(100)
    })
  })

  it('shows one list without names when all or none are pinned', () => {
    for (const notes of [
      [note('a'), note('b')],
      [note('a', true), note('b', true)],
    ]) {
      const wrapper = show(notes)
      expect(wrapper.findAll('[data-test="notes-grid"]')).toHaveLength(1)
      expect(wrapper.find('[data-test="notes-group-pinned"]').exists()).toBe(false)
      expect(wrapper.get('[data-test="notes-grid"]').attributes('aria-labelledby')).toBeUndefined()
      wrapper.unmount()
    }
  })

  it('names the groups in German', () => {
    i18n.global.locale.value = 'de'
    const wrapper = show([note('a', true), note('b')])
    expect(wrapper.get('[data-test="notes-group-pinned"]').text()).toBe('Angeheftet')
    expect(wrapper.get('[data-test="notes-group-others"]').text()).toBe('Weitere')
  })
})
