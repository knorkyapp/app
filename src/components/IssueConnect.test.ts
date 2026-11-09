import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTaskLinksStore } from '@/stores/taskLinks'
import {
  issueProvidersKey,
  IssueApiError,
  type ConfigurationState,
  type ExternalIssue,
  type IssueProvider,
} from '@/integrations/issues/types'
import IssueConnect from './IssueConnect.vue'
import type { Task } from '@/domain/types'

const push = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))

const linearIssue: ExternalIssue = {
  source: 'linear',
  externalId: 'uuid-1',
  identifier: 'ENG-555',
  title: 'Fix login',
  url: 'https://linear.app/acme/issue/ENG-555',
  stateName: 'Todo',
  status: null,
  kind: 'issue',
}

function ghIssue(repo: string): ExternalIssue {
  return {
    source: 'github',
    externalId: `${repo}#2343`,
    identifier: `${repo.split('/')[1]}#2343`,
    title: 'Bump the parser',
    url: `https://github.com/${repo}/issues/2343`,
    stateName: 'Open',
    status: null,
    kind: 'issue',
  }
}

function provider(id: IssueProvider['id'], over: Partial<IssueProvider> = {}): IssueProvider {
  return {
    id,
    configuration: async () => 'ready',
    search: async () => [],
    suggest: async () => [],
    get: async () => null,
    resolve: async () => [],
    ...over,
  }
}

async function seedTask(title: string): Promise<Task> {
  const repo = await getRepository()
  const project = await repo.createProject({ name: 'Web', color: '#00ff00', workspaceId: 'w1' })
  return repo.createTask({ projectId: project.id, title })
}

function mountConnect(task: Task, providers: Record<'linear' | 'github', IssueProvider>) {
  return mount(IssueConnect, {
    props: { task },
    global: { provide: { [issueProvidersKey as symbol]: providers } },
  })
}

describe('IssueConnect', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => __setRepository(null))

  it('offers Linear for a title naming a Linear issue', async () => {
    const task = await seedTask('Fix login #ENG-555')
    const wrapper = mountConnect(task, {
      linear: provider('linear'),
      github: provider('github'),
    })
    expect(wrapper.find('[data-test="issue-connect"]').text()).toBe('Connect #ENG-555 to Linear')
  })

  it('offers GitHub for a title naming a bare number', async () => {
    const task = await seedTask('Bump the parser #2343')
    const wrapper = mountConnect(task, {
      linear: provider('linear'),
      github: provider('github'),
    })
    expect(wrapper.find('[data-test="issue-connect"]').text()).toBe('Connect #2343 to GitHub')
  })

  it('offers to link by ID when the title names no issue', async () => {
    const task = await seedTask('Fix login')
    const wrapper = mountConnect(task, {
      linear: provider('linear'),
      github: provider('github'),
    })
    expect(wrapper.find('[data-test="issue-connect"]').exists()).toBe(false)
    // short, like a tag: the trackers' logos and one word; the full sentence is its name
    const start = wrapper.find('[data-test="issue-link-start"]')
    expect(start.text()).toBe('Link')
    expect(start.attributes('aria-label')).toBe('Link to Linear or GitHub')
    expect(start.find('[data-test="linear-logo"]').exists()).toBe(true)
    expect(start.find('[data-test="github-logo"]').exists()).toBe(true)
  })

  describe('a task that already has a link', () => {
    async function linkedToLinear(title: string): Promise<Task> {
      const task = await seedTask(title)
      const repo = await getRepository()
      await repo.linkTask(task.id, {
        source: 'linear',
        externalId: 'uuid-1',
        identifier: 'ENG-555',
        url: 'https://linear.app/acme/issue/ENG-555',
      })
      await useTaskLinksStore().loadAll()
      return task
    }

    async function typeId(wrapper: ReturnType<typeof mountConnect>, text: string) {
      await wrapper.find('[data-test="issue-link-start"]').trigger('click')
      await wrapper.find('[data-test="issue-link-input"]').setValue(text)
      await wrapper.find('[data-test="issue-link-form"]').trigger('submit')
      await flushPromises()
    }

    it('still offers both trackers: a task holds any number of links', async () => {
      const task = await linkedToLinear('Fix login')
      const wrapper = mountConnect(task, { linear: provider('linear'), github: provider('github') })
      const start = wrapper.find('[data-test="issue-link-start"]')
      expect(start.attributes('aria-label')).toBe('Link to Linear or GitHub')
      expect(start.find('[data-test="linear-logo"]').exists()).toBe(true)
      expect(start.find('[data-test="github-logo"]').exists()).toBe(true)
    })

    it('links a GitHub issue beside the Linear one, and keeps offering', async () => {
      const task = await linkedToLinear('Fix login')
      const wrapper = mountConnect(task, {
        linear: provider('linear'),
        github: provider('github', { resolve: async () => [ghIssue('acme/web')] }),
      })
      await typeId(wrapper, '#2343')

      expect(
        useTaskLinksStore()
          .linksFor(task.id)
          .map((l) => l.source),
      ).toEqual(['linear', 'github'])
      expect(wrapper.find('[data-test="issue-link-start"]').exists()).toBe(true)
    })

    it('links a second issue of the same tracker', async () => {
      const second = { ...linearIssue, externalId: 'uuid-7', identifier: 'ENG-777' }
      const task = await linkedToLinear('Fix login')
      const wrapper = mountConnect(task, {
        linear: provider('linear', { resolve: async () => [second] }),
        github: provider('github'),
      })
      await typeId(wrapper, 'ENG-777')

      expect(
        useTaskLinksStore()
          .linksFor(task.id)
          .map((l) => l.identifier),
      ).toEqual(['ENG-555', 'ENG-777'])
    })

    it('says so when the issue typed is already on this task', async () => {
      const task = await linkedToLinear('Fix login')
      const wrapper = mountConnect(task, {
        linear: provider('linear', { resolve: async () => [linearIssue] }),
        github: provider('github'),
      })
      await typeId(wrapper, 'ENG-555')

      expect(wrapper.find('[data-test="issue-connect-error"]').text()).toBe(
        'This task is already linked to ENG-555.',
      )
      expect(useTaskLinksStore().linksFor(task.id)).toHaveLength(1)
      expect(wrapper.emitted('connected')).toBeUndefined()
    })

    it('does not offer the title’s issue again in the tracker that has one', async () => {
      const task = await linkedToLinear('Fix login #ENG-555')
      const wrapper = mountConnect(task, { linear: provider('linear'), github: provider('github') })
      expect(wrapper.find('[data-test="issue-connect"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="issue-link-start"]').exists()).toBe(true)
    })
  })

  describe('the pull requests of a GitHub issue', () => {
    const pull = (n: number): ExternalIssue => ({
      ...ghIssue('acme/web'),
      externalId: `acme/web#${n}`,
      identifier: `web#${n}`,
      title: `Fix it, part ${n}`,
      url: `https://github.com/acme/web/pull/${n}`,
      kind: 'pull',
    })

    async function linkGithubIssue(
      pullsFor: IssueProvider['pullsFor'],
      found = ghIssue('acme/web'),
    ) {
      const task = await seedTask('Bump the parser #2343')
      const wrapper = mountConnect(task, {
        linear: provider('linear'),
        github: provider('github', { resolve: async () => [found], pullsFor }),
      })
      await wrapper.find('[data-test="issue-connect"]').trigger('click')
      await flushPromises()
      return { task, wrapper }
    }

    it('offers to link the pull requests that mention it', async () => {
      const pullsFor = vi.fn(async () => [pull(51), pull(52)])
      const { wrapper } = await linkGithubIssue(pullsFor)
      expect(pullsFor).toHaveBeenCalledWith('acme/web#2343', expect.any(AbortSignal))
      const offer = wrapper.find('[data-test="issue-pull-offer"]')
      expect(offer.text()).toContain('Also link its pull requests?')
      expect(offer.findAll('[data-test="issue-pull-choice"]').map((b) => b.text())).toEqual([
        'web#51Fix it, part 51',
        'web#52Fix it, part 52',
      ])
    })

    it('links the one picked to the task, and offers the rest', async () => {
      const { task, wrapper } = await linkGithubIssue(async () => [pull(51), pull(52)])
      await wrapper.find('[data-test="issue-pull-choice"]').trigger('click')
      await flushPromises()

      expect(
        useTaskLinksStore()
          .linksFor(task.id)
          .map((l) => l.identifier),
      ).toEqual(['web#2343', 'web#51'])
      expect(wrapper.findAll('[data-test="issue-pull-choice"]')).toHaveLength(1)
      // the issue was the one connected; a pull request asks nothing of the title
      expect(wrapper.emitted('connected')).toHaveLength(1)
    })

    it('leaves out a pull request another task holds', async () => {
      const repo = await getRepository()
      const project = await repo.createProject({ name: 'Ops', color: '#00ff00', workspaceId: 'w1' })
      const other = await repo.createTask({ projectId: project.id, title: 'Other' })
      await repo.linkTask(other.id, {
        source: 'github',
        externalId: 'acme/web#51',
        identifier: 'web#51',
        url: 'https://github.com/acme/web/pull/51',
      })
      await useTaskLinksStore().loadAll()
      const { wrapper } = await linkGithubIssue(async () => [pull(51), pull(52)])
      expect(wrapper.findAll('[data-test="issue-pull-choice"]').map((b) => b.text())).toEqual([
        'web#52Fix it, part 52',
      ])
    })

    it('goes away when declined', async () => {
      const { wrapper } = await linkGithubIssue(async () => [pull(51)])
      await wrapper.find('[data-test="issue-pull-dismiss"]').trigger('click')
      expect(wrapper.find('[data-test="issue-pull-offer"]').exists()).toBe(false)
    })

    it('offers nothing when no pull request mentions it, or when asking fails', async () => {
      const none = await linkGithubIssue(async () => [])
      expect(none.wrapper.find('[data-test="issue-pull-offer"]').exists()).toBe(false)
      setActivePinia(createPinia())
      __setRepository(createMemoryAdapter())
      const failed = await linkGithubIssue(async () => {
        throw new IssueApiError('network', 'offline')
      })
      expect(failed.wrapper.find('[data-test="issue-pull-offer"]').exists()).toBe(false)
      // the issue itself is linked all the same
      expect(failed.wrapper.emitted('connected')).toHaveLength(1)
    })

    it('does not ask after linking a pull request itself', async () => {
      const pullsFor = vi.fn(async () => [pull(51)])
      await linkGithubIssue(pullsFor, { ...ghIssue('acme/web'), kind: 'pull' })
      expect(pullsFor).not.toHaveBeenCalled()
    })
  })

  describe('linking by a typed ID', () => {
    async function typeId(wrapper: ReturnType<typeof mountConnect>, text: string) {
      await wrapper.find('[data-test="issue-link-start"]').trigger('click')
      await wrapper.find('[data-test="issue-link-input"]').setValue(text)
      await wrapper.find('[data-test="issue-link-form"]').trigger('submit')
      await flushPromises()
    }

    it('links the Linear issue the ID names and announces it', async () => {
      const resolve = vi.fn(async () => [linearIssue])
      const task = await seedTask('Fix login')
      const wrapper = mountConnect(task, {
        linear: provider('linear', { resolve }),
        github: provider('github'),
      })
      await typeId(wrapper, 'eng-555')

      expect(resolve).toHaveBeenCalledWith('ENG-555', expect.any(AbortSignal))
      expect(useTaskLinksStore().linkFor(task.id)).toMatchObject({ identifier: 'ENG-555' })
      expect(wrapper.emitted('connected')?.[0]).toEqual([linearIssue])
    })

    it('reads a number as a GitHub issue', async () => {
      const resolve = vi.fn(async () => [ghIssue('acme/web')])
      const task = await seedTask('Bump the parser')
      const wrapper = mountConnect(task, {
        linear: provider('linear'),
        github: provider('github', { resolve }),
      })
      await typeId(wrapper, '#2343')
      expect(resolve).toHaveBeenCalledWith('2343', expect.any(AbortSignal))
      expect(useTaskLinksStore().linkFor(task.id)).toMatchObject({ externalId: 'acme/web#2343' })
    })

    // a pasted link names its repository, so the same number elsewhere is no candidate
    it('links the repository a pasted GitHub link names', async () => {
      const task = await seedTask('Bump the parser')
      const wrapper = mountConnect(task, {
        linear: provider('linear'),
        github: provider('github', {
          resolve: async () => [ghIssue('acme/web'), ghIssue('acme/api')],
        }),
      })
      await typeId(wrapper, 'https://github.com/acme/api/issues/2343')
      expect(wrapper.find('[data-test="issue-connect-choices"]').exists()).toBe(false)
      expect(useTaskLinksStore().linkFor(task.id)).toMatchObject({ externalId: 'acme/api#2343' })
    })

    it('says what it expects when the input is no ID', async () => {
      const resolve = vi.fn(async () => [linearIssue])
      const task = await seedTask('Fix login')
      const wrapper = mountConnect(task, {
        linear: provider('linear', { resolve }),
        github: provider('github', { resolve }),
      })
      await typeId(wrapper, 'fix login')
      expect(resolve).not.toHaveBeenCalled()
      expect(wrapper.find('[data-test="issue-connect-error"]').text()).toContain('ENG-123')
    })

    it('says nothing once cancelled while the tracker is still being asked', async () => {
      let answer: (state: ConfigurationState) => void = () => {}
      const configuration = () => new Promise<ConfigurationState>((r) => (answer = r))
      const task = await seedTask('Fix login')
      const wrapper = mountConnect(task, {
        linear: provider('linear', { configuration }),
        github: provider('github'),
      })
      await typeId(wrapper, 'ENG-9')
      await wrapper.find('[data-test="issue-link-cancel"]').trigger('click')
      answer('noToken')
      await flushPromises()

      expect(wrapper.find('[data-test="issue-connect-error"]').exists()).toBe(false)
    })

    it('says so when the tracker knows of no such issue', async () => {
      const task = await seedTask('Fix login')
      const wrapper = mountConnect(task, {
        linear: provider('linear'),
        github: provider('github'),
      })
      await typeId(wrapper, 'ENG-9')
      expect(wrapper.find('[data-test="issue-connect-error"]').text()).toBe(
        'Linear has no issue #ENG-9.',
      )
    })
  })

  // nothing is fetched until the button is pressed: a title is not a promise
  // that the issue exists, and every task on screen would otherwise cost a request
  it('asks the provider only once the offer is taken', async () => {
    const resolve = vi.fn(async () => [linearIssue])
    const task = await seedTask('Fix login #ENG-555')
    const wrapper = mountConnect(task, {
      linear: provider('linear', { resolve }),
      github: provider('github'),
    })
    await flushPromises()
    expect(resolve).not.toHaveBeenCalled()

    await wrapper.find('[data-test="issue-connect"]').trigger('click')
    await flushPromises()
    expect(resolve).toHaveBeenCalledWith('ENG-555', expect.any(AbortSignal))
  })

  it('stores the link when exactly one issue answers', async () => {
    const task = await seedTask('Fix login #ENG-555')
    const wrapper = mountConnect(task, {
      linear: provider('linear', { resolve: async () => [linearIssue] }),
      github: provider('github'),
    })
    await wrapper.find('[data-test="issue-connect"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    expect(await repo.getTaskLink(task.id)).toMatchObject({
      source: 'linear',
      externalId: 'uuid-1',
      identifier: 'ENG-555',
      url: 'https://linear.app/acme/issue/ENG-555',
    })
    // the store is what the badge beside this button reads
    expect(useTaskLinksStore().linkFor(task.id)).toMatchObject({ identifier: 'ENG-555' })
  })

  // the same number exists in every configured repository, so picking one for
  // the user would silently link the wrong issue
  it('asks which one when several repositories answer', async () => {
    const task = await seedTask('Bump the parser #2343')
    const wrapper = mountConnect(task, {
      linear: provider('linear'),
      github: provider('github', {
        resolve: async () => [ghIssue('acme/web'), ghIssue('acme/api')],
      }),
    })
    await wrapper.find('[data-test="issue-connect"]').trigger('click')
    await flushPromises()

    const choices = wrapper.findAll('[data-test="issue-connect-choice"]')
    expect(choices).toHaveLength(2)
    const repo = await getRepository()
    expect(await repo.getTaskLink(task.id)).toBeNull()

    await choices[1].trigger('click')
    await flushPromises()
    expect(await repo.getTaskLink(task.id)).toMatchObject({ externalId: 'acme/api#2343' })
    expect(wrapper.find('[data-test="issue-connect-choice"]').exists()).toBe(false)
  })

  it('says so when the provider knows of no such issue', async () => {
    const task = await seedTask('Fix login #ENG-555')
    const wrapper = mountConnect(task, {
      linear: provider('linear', { resolve: async () => [] }),
      github: provider('github'),
    })
    await wrapper.find('[data-test="issue-connect"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="issue-connect-error"]').text()).toBe(
      'Linear has no issue #ENG-555.',
    )
  })

  // "no such issue" over a provider that was never connected sends the user
  // looking at Linear for a problem that is in Settings
  it('reports an unconnected provider rather than searching it', async () => {
    const resolve = vi.fn(async () => [])
    const task = await seedTask('Fix login #ENG-555')
    const wrapper = mountConnect(task, {
      linear: provider('linear', { configuration: async () => 'noToken', resolve }),
      github: provider('github'),
    })
    await wrapper.find('[data-test="issue-connect"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="issue-connect-error"]').text()).toBe(
      'Connect Linear to search issues.',
    )
    expect(resolve).not.toHaveBeenCalled()
  })

  it('reports a connected GitHub with no repositories as the missing half it is', async () => {
    const task = await seedTask('Bump the parser #2343')
    const wrapper = mountConnect(task, {
      linear: provider('linear'),
      github: provider('github', { configuration: async () => 'noScope' }),
    })
    await wrapper.find('[data-test="issue-connect"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="issue-connect-error"]').text()).toContain(
      'no repositories are configured',
    )
  })

  it('describes a provider failure in the words the Issues panel uses', async () => {
    const task = await seedTask('Fix login #ENG-555')
    const wrapper = mountConnect(task, {
      linear: provider('linear', {
        resolve: async () => {
          throw new IssueApiError('auth', 'nope')
        },
      }),
      github: provider('github'),
    })
    await wrapper.find('[data-test="issue-connect"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="issue-connect-error"]').text()).toBe(
      'Linear rejected the token.',
    )
  })

  it('links an issue another task holds, and warns with a way to that task', async () => {
    const task = await seedTask('Fix login #ENG-555')
    const other = await seedTask('Also #ENG-555')
    const links = useTaskLinksStore()
    await links.link(other.id, {
      source: 'linear',
      externalId: 'uuid-1',
      identifier: 'ENG-555',
      url: 'https://linear.app/acme/issue/ENG-555',
    })

    const wrapper = mountConnect(task, {
      linear: provider('linear', { resolve: async () => [linearIssue] }),
      github: provider('github'),
    })
    await wrapper.find('[data-test="issue-connect"]').trigger('click')
    await flushPromises()

    expect(links.linksFor(task.id).map((l) => l.identifier)).toEqual(['ENG-555'])
    expect(wrapper.emitted('connected')).toEqual([[linearIssue]])
    expect(wrapper.find('[data-test="issue-connect-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="issue-connect-warning"]').text()).toContain(
      'ENG-555 is also linked to the task “Also #ENG-555”.',
    )
    await wrapper.find('[data-test="link-refusal-open"]').trigger('click')
    expect(push).toHaveBeenCalledWith(`/task/${other.id}/edit`)
  })

  it('links an issue no other task holds without a warning', async () => {
    const task = await seedTask('Fix login #ENG-555')
    const wrapper = mountConnect(task, {
      linear: provider('linear', { resolve: async () => [linearIssue] }),
      github: provider('github'),
    })
    await wrapper.find('[data-test="issue-connect"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="issue-connect-warning"]').exists()).toBe(false)
  })

  // what the link means for the task's own title is the caller's business:
  // this offer unmounts the moment the badge replaces it
  it('announces the issue it connected', async () => {
    const task = await seedTask('Fix login #ENG-555')
    const wrapper = mountConnect(task, {
      linear: provider('linear', { resolve: async () => [linearIssue] }),
      github: provider('github'),
    })
    await wrapper.find('[data-test="issue-connect"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('connected')).toEqual([[linearIssue]])
  })

  it('announces nothing when the link was refused', async () => {
    const task = await seedTask('Fix login #ENG-555')
    const wrapper = mountConnect(task, {
      linear: provider('linear', { resolve: async () => [] }),
      github: provider('github'),
    })
    await wrapper.find('[data-test="issue-connect"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('connected')).toBeUndefined()
  })

  // the drawer is reused for whichever task is open
  it('drops a stale message when the task changes', async () => {
    const task = await seedTask('Fix login #ENG-555')
    const wrapper = mountConnect(task, {
      linear: provider('linear', { resolve: async () => [] }),
      github: provider('github'),
    })
    await wrapper.find('[data-test="issue-connect"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="issue-connect-error"]').exists()).toBe(true)

    await wrapper.setProps({ task: { ...task, id: 'other', title: 'Something else #ENG-9' } })
    await flushPromises()
    expect(wrapper.find('[data-test="issue-connect-error"]').exists()).toBe(false)
  })
})
