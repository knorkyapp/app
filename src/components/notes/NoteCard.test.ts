import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import type { Note } from '@/domain/notes'
import { seal } from '@/notes/testing/fakeNoteCipher'
import { axeViolations } from '@/a11y/axeTesting'
import { testRouter } from '@/components/ui/routerTesting'
import { openedNote } from '@/router/viewTransition'
import { useNotesStore } from '@/stores/notes'
import NoteCard from './NoteCard.vue'

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => {
  openedNote.value = null
  document.body.innerHTML = ''
  i18n.global.locale.value = 'en'
})

function note(over: Partial<Note> = {}): Note {
  return {
    id: 'n1',
    workspaceId: 'w1',
    clientId: null,
    projectId: null,
    type: 'normal',
    title: 'Call notes',
    body: '# Agenda\n\nWe **agreed** on the budget.\n\n- first\n- second\n- third\n- fourth',
    bodyRev: 'r1',
    noteDate: '2026-12-17',
    conflictOf: null,
    pinned: false,
    color: null,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    ...over,
  }
}

function show(n: Note, context = '') {
  return mount(NoteCard, {
    props: { note: n, context },
    global: { plugins: [testRouter()] },
    attachTo: document.body,
  })
}

describe('NoteCard', () => {
  it('is one link to the note, with its title and place but not its day', () => {
    const wrapper = show(note(), 'ACME')
    const card = wrapper.get('[data-test="note-card"]')
    expect(card.element.tagName).toBe('A')
    expect(card.attributes('href')).toBe('/notes/n1')
    expect(wrapper.findAll('a')).toHaveLength(1)
    expect(wrapper.get('[data-test="note-card-title"]').text()).toBe('Call notes')
    expect(wrapper.find('time').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('2026')
    expect(wrapper.get('[data-test="note-card-context"]').text()).toBe('ACME')
  })

  it('names its title for the move to the page once it is the note opened', async () => {
    const wrapper = show(note())
    const title = wrapper.get('[data-test="note-card-title"]')
    expect(title.classes()).not.toContain('hero')
    await wrapper.get('[data-test="note-card"]').trigger('click')
    expect(openedNote.value).toBe('n1')
    expect(title.classes()).toContain('hero')
  })

  it('leaves its title unnamed while a side panel is open', async () => {
    const router = testRouter()
    await router.push({ path: '/notes', query: { panel: 'notes' } })
    openedNote.value = 'n1'
    const wrapper = mount(NoteCard, {
      props: { note: note(), context: '' },
      global: { plugins: [router] },
    })
    expect(wrapper.get('[data-test="note-card-title"]').classes()).not.toContain('hero')
  })

  it('shows the first lines of a normal note as rendered text', () => {
    const wrapper = show(note())
    const preview = wrapper.get('[data-test="note-card-preview"]').text()
    expect(preview).toContain('Agenda')
    expect(preview).toContain('We agreed on the budget.')
    expect(preview).not.toContain('**')
    expect(preview).not.toContain('fourth')
    expect(wrapper.find('[data-test="note-card-lock"]').exists()).toBe(false)
  })

  it('shows an encrypted note as a lock, with neither its body nor a preview', () => {
    const body = seal('correct horse', 'the secret plan')
    const wrapper = show(note({ type: 'encrypted', title: 'Plan', body }))
    expect(wrapper.get('[data-test="note-card-title"]').text()).toBe('Plan')
    expect(wrapper.find('[data-test="note-card-lock"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="note-card-lock"]').text()).toBe('Encrypted')
    expect(wrapper.find('[data-test="note-card-preview"]').exists()).toBe(false)
    const shown = wrapper.element.textContent ?? ''
    expect(shown).not.toContain(JSON.parse(body).data)
    expect(shown).not.toContain('aes-256-gcm')
    expect(shown).not.toContain('secret')
  })

  it('is named by its title and described by the rest, not named by every text on it', () => {
    const wrapper = show(note({ conflictOf: 'n0' }), 'ACME')
    const link = wrapper.get('[data-test="note-card"]')
    const title = wrapper.get('[data-test="note-card-title"]')
    expect(link.attributes('aria-labelledby')).toBe(title.attributes('id'))
    const rest = document.getElementById(link.attributes('aria-describedby')!)!
    expect(rest.textContent).toContain('ACME')
    expect(rest.textContent).toContain('Second version')
    expect(rest.contains(title.element)).toBe(false)
  })

  it('marks a second version of a note', () => {
    const wrapper = show(note({ conflictOf: 'n0' }))
    expect(wrapper.get('[data-test="note-card-conflict"]').text()).toBe('Second version')
    i18n.global.locale.value = 'de'
    return wrapper.vm.$nextTick().then(() => {
      expect(wrapper.get('[data-test="note-card-conflict"]').text()).toBe('Zweite Fassung')
    })
  })

  it('says a note of an unknown type needs an update, and shows no preview', () => {
    const wrapper = show(note({ type: 'drawing', title: 'Sketch', body: 'private words' }))
    expect(wrapper.get('[data-test="note-card-title"]').text()).toBe('Sketch')
    expect(wrapper.text()).toContain('Update the app to open this note.')
    expect(wrapper.find('[data-test="note-card-preview"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('private words')
  })

  it("has its colour, and the theme's own look without one or with one it does not know", () => {
    const box = (n: Note) =>
      show(n).get<HTMLElement>('[data-test="note-card"]').element.parentElement!
    expect(box(note({ color: 'yellow' })).style.getPropertyValue('--note-bg')).toContain(
      'var(--note-yellow)',
    )
    expect(box(note()).style.getPropertyValue('--note-bg')).toBe('')
    expect(box(note({ color: 'neon' })).style.getPropertyValue('--note-bg')).toBe('')
  })

  it('has a pin of its own beside the link, named after the note', async () => {
    const wrapper = show(note())
    const update = vi.spyOn(useNotesStore(), 'update').mockResolvedValue(note({ pinned: true }))
    const pin = wrapper.get('[data-test="note-pin"]')
    expect(wrapper.get('[data-test="note-card"]').element.contains(pin.element)).toBe(false)
    expect(pin.attributes('aria-label')).toBe('Pin “Call notes”')
    expect(pin.attributes('aria-pressed')).toBe('false')
    expect(pin.classes()).not.toContain('shown')
    await pin.trigger('click')
    expect(update).toHaveBeenCalledWith('n1', { pinned: true })
  })

  it('shows the pin of a pinned note, which unpins it', async () => {
    const wrapper = show(note({ pinned: true }))
    const update = vi.spyOn(useNotesStore(), 'update').mockResolvedValue(note())
    const pin = wrapper.get('[data-test="note-pin"]')
    expect(pin.attributes('aria-label')).toBe('Unpin “Call notes”')
    expect(pin.attributes('aria-pressed')).toBe('true')
    expect(pin.classes()).toContain('shown')
    await pin.trigger('click')
    expect(update).toHaveBeenCalledWith('n1', { pinned: false })
  })

  it('names a note without a title', () => {
    expect(
      show(note({ title: '' }))
        .get('[data-test="note-card-title"]')
        .text(),
    ).toBe('Untitled note')
  })

  it('is in German', async () => {
    i18n.global.locale.value = 'de'
    const wrapper = show(note({ type: 'encrypted', body: seal('pw', 'x') }))
    expect(wrapper.get('[data-test="note-card-lock"]').text()).toBe('Verschlüsselt')
    const odd = show(note({ type: 'drawing' }))
    expect(odd.text()).toContain('Aktualisiere die App, um diese Notiz zu öffnen.')
  })

  it('has nothing axe finds wrong', async () => {
    const wrapper = show(note({ conflictOf: 'n0' }), 'ACME')
    const sealed = show(note({ id: 'n2', type: 'encrypted', body: seal('pw', 'x') }))
    expect(await axeViolations(wrapper.element)).toEqual([])
    expect(await axeViolations(sealed.element)).toEqual([])
  })
})
