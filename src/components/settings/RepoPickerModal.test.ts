import { describe, it, expect, afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import RepoPickerModal from './RepoPickerModal.vue'
import { mountAttached, pressEscape, pressTab, settle } from '@/components/ui/dialogTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)
afterEach(() => {
  document.body.innerHTML = ''
})

function repo(fullName: string, over: Record<string, unknown> = {}) {
  return { fullName, updatedAt: '2026-08-01T00:00:00.000Z', private: false, ...over }
}

const REPOS = [
  repo('acme/webhooks-legacy'),
  repo('acme/web'),
  repo('acme/api', { private: true }),
  repo('personal/dotfiles'),
]

function picker(props: Partial<InstanceType<typeof RepoPickerModal>['$props']> = {}) {
  return mountAttached(RepoPickerModal, {
    props: {
      repos: REPOS,
      selected: [],
      loading: false,
      errorMessage: null,
      addError: null,
      checking: false,
      ...props,
    },
  })
}

const names = (w: ReturnType<typeof picker>) =>
  w.findAll('[data-test="repo-option"]').map((o) => o.text().replace(/Private$/, ''))

describe('RepoPickerModal', () => {
  it('lists every repository until something is searched for', () => {
    expect(names(picker())).toEqual([
      'acme/webhooks-legacy',
      'acme/web',
      'acme/api',
      'personal/dotfiles',
    ])
  })

  describe('search', () => {
    // it filters the list already in hand — going back to GitHub per keystroke
    // would make typing wait on the network
    it('narrows to what matches, case-insensitively', async () => {
      const wrapper = picker()
      await wrapper.find('[data-test="repo-search"]').setValue('ACME')
      expect(names(wrapper)).toEqual(['acme/webhooks-legacy', 'acme/web', 'acme/api'])
    })

    // "web" means acme/web far more often than acme/webhooks-legacy, even
    // though GitHub returned the latter first and both start with the term
    it('puts an exact name above one that merely starts with the term', async () => {
      const wrapper = picker()
      await wrapper.find('[data-test="repo-search"]').setValue('web')
      expect(names(wrapper)).toEqual(['acme/web', 'acme/webhooks-legacy'])
    })

    it('puts a prefix above a mere substring', async () => {
      const wrapper = picker()
      await wrapper.find('[data-test="repo-search"]').setValue('p')
      // personal/… starts with it; acme/api only contains it — and GitHub sent
      // acme/api first, so this order is the ranking's doing
      expect(names(wrapper)).toEqual(['personal/dotfiles', 'acme/api'])
    })

    it('matches the repository name without having to type the owner', async () => {
      const wrapper = picker()
      await wrapper.find('[data-test="repo-search"]').setValue('dotfiles')
      expect(names(wrapper)).toEqual(['personal/dotfiles'])
    })

    it('keeps GitHub-updated order among equally good matches', async () => {
      const wrapper = picker()
      await wrapper.find('[data-test="repo-search"]').setValue('acme')
      // all three are prefix matches, so nothing outranks anything and the most
      // recently updated stays first
      expect(names(wrapper)).toEqual(['acme/webhooks-legacy', 'acme/web', 'acme/api'])
    })

    it('says so when nothing matches', async () => {
      const wrapper = picker()
      await wrapper.find('[data-test="repo-search"]').setValue('nothing like this')
      expect(wrapper.find('[data-test="repo-empty"]').exists()).toBe(true)
    })
  })

  describe('adding one the token cannot list', () => {
    // a separate event from a list click: the parent has to ask GitHub whether
    // the token can see this one before storing it
    it('reports a typed owner/repo as an addition, not a toggle', async () => {
      const wrapper = picker()
      await wrapper.find('[data-test="repo-search"]').setValue('vuejs/core')

      await wrapper.find('[data-test="repo-add"]').trigger('click')

      expect(wrapper.emitted('add')).toEqual([['vuejs/core']])
      expect(wrapper.emitted('toggle')).toBeUndefined()
      // and the box keeps what was typed until the answer comes back, so a
      // refusal can be corrected rather than retyped
      expect(wrapper.find<HTMLInputElement>('[data-test="repo-search"]').element.value).toBe(
        'vuejs/core',
      )
    })

    it('shows why one was refused, under the box that produced it', async () => {
      const wrapper = picker({ addError: 'Your token cannot see otherdev/theirs.' })
      expect(wrapper.find('[data-test="repo-add-error"]').text()).toContain('cannot see')
    })

    it('will not ask twice while the first answer is pending', async () => {
      const wrapper = picker({ checking: true })
      await wrapper.find('[data-test="repo-search"]').setValue('vuejs/core')
      expect(wrapper.find('[data-test="repo-add"]').attributes('disabled')).toBeDefined()
    })

    it('takes a pasted github.com URL down to owner/repo', async () => {
      const wrapper = picker()
      await wrapper.find('[data-test="repo-search"]').setValue('https://github.com/vuejs/core')
      expect(wrapper.find('[data-test="repo-add"]').text()).toContain('vuejs/core')
    })

    it('does not offer one that is already in the list', async () => {
      const wrapper = picker()
      await wrapper.find('[data-test="repo-search"]').setValue('acme/web')
      expect(wrapper.find('[data-test="repo-add"]').exists()).toBe(false)
    })

    it('does not offer one that is already picked', async () => {
      const wrapper = picker({ selected: ['vuejs/core'] })
      await wrapper.find('[data-test="repo-search"]').setValue('vuejs/core')
      expect(wrapper.find('[data-test="repo-add"]').exists()).toBe(false)
    })

    it('does not offer text that cannot name a repository', async () => {
      const wrapper = picker()
      await wrapper.find('[data-test="repo-search"]').setValue('not a repo')
      expect(wrapper.find('[data-test="repo-add"]').exists()).toBe(false)
    })
  })

  it('marks what is already picked and asks to toggle it', async () => {
    const wrapper = picker({ selected: ['acme/web'] })
    const options = wrapper.findAll('[data-test="repo-option"]')
    expect(options[1].attributes('aria-pressed')).toBe('true')
    expect(options[0].attributes('aria-pressed')).toBe('false')

    await options[1].trigger('click')
    expect(wrapper.emitted('toggle')).toEqual([['acme/web']])
  })

  it('marks a private repository as one', () => {
    expect(picker().findAll('[data-test="repo-option"]')[2].text()).toContain('Private')
  })

  it('counts what is picked, so leaving is an informed decision', () => {
    expect(
      picker({ selected: ['acme/web', 'acme/api'] })
        .find('[data-test="repo-picker-count"]')
        .text(),
    ).toContain('2')
  })

  describe('closing', () => {
    // there is no Cancel: every click is already stored, so closing is only
    // ever closing
    it.each([
      ['the done button', '[data-test="repo-picker-done"]'],
      ['the corner button', '[data-test="repo-picker-close"]'],
    ])('closes from %s', async (_label, selector) => {
      const wrapper = picker()
      await wrapper.find(selector).trigger('click')
      expect(wrapper.emitted('close')).toHaveLength(1)
    })

    it('closes on escape', async () => {
      const wrapper = picker()
      await settle()
      pressEscape(wrapper.get('[data-test="repo-search"]').element)
      await settle()
      expect(wrapper.emitted('close')).toHaveLength(1)
    })

    it('closes when the backdrop itself is clicked', async () => {
      const wrapper = picker()
      await wrapper.find('[data-test="repo-picker-overlay"]').trigger('click')
      expect(wrapper.emitted('close')).toHaveLength(1)
    })

    // a click that started inside the dialog is not a click on the backdrop
    it('stays open when the dialog is clicked', async () => {
      const wrapper = picker()
      await wrapper.find('[data-test="repo-picker"]').trigger('click')
      expect(wrapper.emitted('close')).toBeUndefined()
    })
  })

  describe('while GitHub is being asked', () => {
    it('shows the fetch in progress instead of an empty list', () => {
      const wrapper = picker({ repos: [], loading: true })
      expect(wrapper.find('[data-test="repo-picker-loading"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="repo-options"]').exists()).toBe(false)
    })

    it('shows the failure the parent handed it, with a retry', async () => {
      const wrapper = picker({ repos: [], errorMessage: 'GitHub rejected the token.' })
      expect(wrapper.find('[data-test="repo-picker-error"]').text()).toContain('rejected the token')

      await wrapper.find('[data-test="repo-picker-retry"]').trigger('click')
      expect(wrapper.emitted('retry')).toHaveLength(1)
    })

    it('says when the token can reach nothing at all', () => {
      const wrapper = picker({ repos: [] })
      expect(wrapper.find('[data-test="repo-empty"]').text()).toContain('no repositories')
    })
  })

  describe('keyboard', () => {
    it('is a dialog named by its title, with the cursor in the search box', async () => {
      const wrapper = picker()
      await settle()
      const dlg = document.querySelector('[role="dialog"]')!
      expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
        'Choose repositories',
      )
      expect(document.activeElement).toBe(wrapper.get('[data-test="repo-search"]').element)
    })

    it('keeps Tab inside, in both directions, and gives the focus back on closing', async () => {
      const opener = document.createElement('button')
      document.body.appendChild(opener)
      opener.focus()
      const wrapper = picker()
      await settle()
      const first = wrapper.get('[data-test="repo-picker-close"]').element as HTMLElement
      const last = wrapper.get('[data-test="repo-picker-done"]').element as HTMLElement
      last.focus()
      pressTab(last)
      expect(document.activeElement).toBe(first)
      pressTab(first, { shift: true })
      expect(document.activeElement).toBe(last)
      pressEscape(last)
      await settle()
      wrapper.unmount()
      expect(document.activeElement).toBe(opener)
    })
  })
})
