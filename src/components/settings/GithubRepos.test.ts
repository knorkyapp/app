import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { mountAttached } from '@/components/ui/dialogTesting'

const secrets = { token: null as string | null }
vi.mock('@/integrations/secrets', () => ({
  getSecret: vi.fn(async () => secrets.token),
  SecretUnavailableError: class extends Error {},
}))

// the desktop, with the token in the keychain mocked above
vi.mock('@/integrations/accountKeys', async (actual) => ({
  ...(await actual<object>()),
  tokensOnlyInAccount: () => false,
}))

const listRepos = vi.fn()
const canAccessRepo = vi.fn()
vi.mock('@/integrations/issues/githubProvider', async (actual) => ({
  ...(await actual<object>()),
  listRepos: () => listRepos(),
  canAccessRepo: (fullName: string) => canAccessRepo(fullName),
}))

import GithubRepos from './GithubRepos.vue'
import { loadRepos, saveRepos } from '@/integrations/issues/githubRepos'
import { integrationsChanged } from '@/integrations/revision'
import { IssueApiError } from '@/integrations/issues/types'

function repo(fullName: string, over: Record<string, unknown> = {}) {
  return { fullName, updatedAt: '2026-08-01T00:00:00.000Z', private: false, ...over }
}

async function mountRow() {
  const wrapper = mountAttached(GithubRepos)
  await flushPromises()
  return wrapper
}

/** The list lives behind the button, so most of these have to open it first. */
async function open(wrapper: Awaited<ReturnType<typeof mountRow>>) {
  await wrapper.find('[data-test="github-repos-open"]').trigger('click')
  await flushPromises()
  return wrapper
}

const chips = (w: Awaited<ReturnType<typeof mountRow>>) =>
  w.findAll('[data-test="github-repo-chip"]').map((c) => c.text())

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

describe('GithubRepos', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    secrets.token = 'ghp_x'
    listRepos.mockReset()
    listRepos.mockResolvedValue([repo('acme/web'), repo('acme/api'), repo('personal/dots')])
    canAccessRepo.mockReset()
    canAccessRepo.mockResolvedValue(true)
  })

  it('shows the chosen repositories without opening anything', async () => {
    await saveRepos(['acme/web', 'other/private'])
    const wrapper = await mountRow()
    expect(chips(wrapper)).toEqual(['acme/web', 'other/private'])
    expect(wrapper.find('[data-test="repo-picker"]').exists()).toBe(false)
  })

  it('opens the picker on the list the token can reach', async () => {
    const wrapper = await open(await mountRow())
    expect(wrapper.find('[data-test="repo-picker"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="repo-option"]').map((o) => o.text())).toEqual([
      'acme/web',
      'acme/api',
      'personal/dots',
    ])
  })

  it('closes the picker again', async () => {
    const wrapper = await open(await mountRow())
    await wrapper.find('[data-test="repo-picker-done"]').trigger('click')
    expect(wrapper.find('[data-test="repo-picker"]').exists()).toBe(false)
  })

  // The list comes from GitHub, so there is nothing to open before a token
  // exists — and saying that is more use than an empty dialog.
  it('asks for a token first, with nothing to open', async () => {
    secrets.token = null
    const wrapper = await mountRow()
    expect(wrapper.find('[data-test="github-repos-notoken"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="github-repos-open"]').attributes('disabled')).toBeDefined()
    expect(listRepos).not.toHaveBeenCalled()
  })

  // the usual order is "save the token, then pick repositories", and both live
  // on the same page — the list has to be ready without a reload
  it('loads the list as soon as a token is saved beside it', async () => {
    secrets.token = null
    const wrapper = await mountRow()

    secrets.token = 'ghp_x'
    integrationsChanged()
    await flushPromises()

    expect(wrapper.find('[data-test="github-repos-notoken"]').exists()).toBe(false)
    await open(wrapper)
    expect(wrapper.findAll('[data-test="repo-option"]')).toHaveLength(3)
  })

  // an empty scope is why the panel would say it has none — worth saying here
  it('says when nothing is picked yet', async () => {
    const wrapper = await mountRow()
    expect(wrapper.find('[data-test="github-repos-none"]').exists()).toBe(true)

    await open(wrapper)
    await wrapper.findAll('[data-test="repo-option"]')[0].trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="github-repos-none"]').exists()).toBe(false)
  })

  // a separate Save button is the step that gets forgotten, and a scope that is
  // picked but unsaved is exactly what leaves the panel claiming it has none
  it('stores a repository the moment it is picked, with no save step', async () => {
    const wrapper = await open(await mountRow())

    await wrapper.findAll('[data-test="repo-option"]')[1].trigger('click')
    await flushPromises()

    expect(await loadRepos()).toEqual(['acme/api'])
    expect(chips(wrapper)).toEqual(['acme/api'])
    // and the dialog stays open, so several can be picked in one go
    expect(wrapper.find('[data-test="repo-picker"]').exists()).toBe(true)
  })

  it('unpicks a repository by clicking it again', async () => {
    await saveRepos(['acme/web'])
    const wrapper = await open(await mountRow())

    await wrapper.findAll('[data-test="repo-option"]')[0].trigger('click')
    await flushPromises()

    expect(await loadRepos()).toEqual([])
  })

  describe('adding one the list did not offer', () => {
    it('stores it once the token proves it can read it', async () => {
      const wrapper = await open(await mountRow())

      await wrapper.find('[data-test="repo-search"]').setValue('vuejs/core')
      await wrapper.find('[data-test="repo-add"]').trigger('click')
      await flushPromises()

      expect(canAccessRepo).toHaveBeenCalledWith('vuejs/core')
      expect(await loadRepos()).toEqual(['vuejs/core'])
    })

    // The repository opens fine on github.com, so a silent refusal would look
    // like a bug in the app rather than the reach of the token.
    it('explains a repository the token cannot see, and stores nothing', async () => {
      canAccessRepo.mockResolvedValue(false)
      const wrapper = await open(await mountRow())

      await wrapper.find('[data-test="repo-search"]').setValue('otherdev/theirs')
      await wrapper.find('[data-test="repo-add"]').trigger('click')
      await flushPromises()

      const refusal = wrapper.find('[data-test="repo-add-error"]').text()
      expect(refusal).toContain('otherdev/theirs')
      expect(refusal).toContain('fine-grained')
      expect(await loadRepos()).toEqual([])
      // and what was typed stays put, so it can be corrected rather than retyped
      expect(wrapper.find<HTMLInputElement>('[data-test="repo-search"]').element.value).toBe(
        'otherdev/theirs',
      )
    })

    // a rejected token says nothing about the repository that was typed
    it('reports a failed check as itself rather than as a verdict on the name', async () => {
      canAccessRepo.mockRejectedValue(new IssueApiError('rateLimit', 'too many', 30))
      const wrapper = await open(await mountRow())

      await wrapper.find('[data-test="repo-search"]').setValue('vuejs/core')
      await wrapper.find('[data-test="repo-add"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="repo-add-error"]').text()).toContain('rate limit')
      expect(await loadRepos()).toEqual([])
    })

    it('drops the refusal when the dialog is closed', async () => {
      canAccessRepo.mockResolvedValue(false)
      const wrapper = await open(await mountRow())
      await wrapper.find('[data-test="repo-search"]').setValue('otherdev/theirs')
      await wrapper.find('[data-test="repo-add"]').trigger('click')
      await flushPromises()

      await wrapper.find('[data-test="repo-picker-done"]').trigger('click')
      await open(wrapper)

      expect(wrapper.find('[data-test="repo-add-error"]').exists()).toBe(false)
    })

    // the list is what the token reaches, not what github.com shows — worth
    // saying before someone concludes the app cannot see their repository
    it('says so up front, without waiting for a failure', async () => {
      const wrapper = await open(await mountRow())
      expect(wrapper.find('[data-test="repo-picker-hint"]').text()).toContain('owner/repo')
    })
  })

  // removing without opening the dialog: the common correction after a mispick
  it('removes a repository from its chip', async () => {
    await saveRepos(['acme/web', 'acme/api'])
    const wrapper = await mountRow()

    await wrapper.findAll('[data-test="github-repo-remove"]')[0].trigger('click')
    await flushPromises()

    expect(await loadRepos()).toEqual(['acme/api'])
    expect(chips(wrapper)).toEqual(['acme/api'])
  })

  // a repository picked under a different token must stay visible and
  // removable, or it would be stuck in the scope with no way to take it out
  it('keeps a stored repository the current token cannot see', async () => {
    await saveRepos(['other/private'])
    const wrapper = await mountRow()
    expect(chips(wrapper)).toEqual(['other/private'])
    await wrapper.find('[data-test="github-repo-remove"]').trigger('click')
    await flushPromises()
    expect(await loadRepos()).toEqual([])
  })

  describe('when GitHub will not answer', () => {
    it('reports a rejected token in the same words the panel uses', async () => {
      listRepos.mockRejectedValue(new IssueApiError('auth', 'GitHub rejected the token'))
      const wrapper = await open(await mountRow())
      expect(wrapper.find('[data-test="repo-picker-error"]').text()).toContain(
        'GitHub rejected the token',
      )
    })

    it('retries the fetch from the dialog', async () => {
      listRepos.mockRejectedValueOnce(new IssueApiError('network', 'offline'))
      const wrapper = await open(await mountRow())
      expect(wrapper.find('[data-test="repo-picker-error"]').exists()).toBe(true)

      await wrapper.find('[data-test="repo-picker-retry"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="repo-picker-error"]').exists()).toBe(false)
      expect(wrapper.findAll('[data-test="repo-option"]')).toHaveLength(3)
    })

    // showing a repository as picked over a scope that was never stored is a lie
    it('puts a failed pick back rather than leaving it looking stored', async () => {
      const wrapper = await open(await mountRow())
      const { settingsPersistence } = await import('@/utils/settingsPersistence')
      vi.spyOn(settingsPersistence, 'set').mockRejectedValueOnce(new Error('disk is full'))

      await wrapper.findAll('[data-test="repo-option"]')[0].trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="github-repos-save-error"]').text()).toContain('disk is full')
      expect(chips(wrapper)).toEqual([])
      expect(await loadRepos()).toEqual([])
    })
  })
})
