import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

vi.mock('@/utils/openExternal', () => ({ openExternal: vi.fn() }))

import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { settingsPersistence } from '@/utils/settingsPersistence'
import { integrationsChanged } from '@/integrations/revision'
import { openExternal } from '@/utils/openExternal'
import { defaultProjectId } from '@/domain/defaultProject'
import { useTasksStore } from '@/stores/tasks'
import {
  issueProvidersKey,
  type ExternalIssue,
  type IssueDetail,
  type IssueProvider,
  type SuggestOptions,
} from '@/integrations/issues/types'
import { providePanelBack } from '@/panels/panelBack'
import IssuesView from './IssuesView.vue'

const LAST_PROJECT_KEY = 'issues.lastProjectId'

const issue: ExternalIssue = {
  source: 'linear',
  externalId: 'uuid-1',
  identifier: 'ENG-214',
  title: 'Fix login',
  url: 'https://linear.app/acme/issue/ENG-214',
  stateName: 'Todo',
  status: null,
  kind: 'issue',
}

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/issues', component: IssuesView },
    { path: '/task/:id/edit', component: { template: '<div />' } },
    { path: '/settings/integrations', component: { template: '<div />' } },
  ],
})

const assigned: ExternalIssue = {
  source: 'linear',
  externalId: 'uuid-2',
  identifier: 'ENG-300',
  title: 'Ship the export',
  url: 'https://linear.app/acme/issue/ENG-300',
  stateName: 'In Progress',
  status: null,
  kind: 'issue',
}

/** A GitHub hit, for the source switcher: a pull request, since GitHub's search
 *  answers with those alongside issues and Linear never does. */
const ghIssue: ExternalIssue = {
  source: 'github',
  externalId: 'acme/web#42',
  identifier: 'web#42',
  title: 'Bump the parser',
  url: 'https://github.com/acme/web/pull/42',
  stateName: 'Open',
  status: null,
  kind: 'pull',
}

const detailExtras = {
  description: 'Steps to reproduce…',
  assigneeName: 'Dana',
  teamName: 'Engineering',
  priorityLabel: 'High',
  labels: ['bug', 'auth'],
  updatedAt: '2026-08-01T10:00:00.000Z',
}

const detail: IssueDetail = { ...assigned, ...detailExtras }

function provider(over: Partial<IssueProvider> = {}): IssueProvider {
  return {
    id: 'linear',
    configuration: async () => 'ready',
    search: async () => [issue],
    suggest: async () => [assigned],
    get: async () => detail,
    resolve: async () => [issue],
    ...over,
  }
}

/** The GitHub half of the pair. Unconfigured by default, so the tests that only
 *  care about Linear see a Linear-only panel. */
function githubProvider(over: Partial<IssueProvider> = {}): IssueProvider {
  return {
    id: 'github',
    configuration: async () => 'noToken',
    search: async () => [ghIssue],
    suggest: async () => [ghIssue],
    get: async () => ({ ...ghIssue, ...detailExtras, teamName: 'acme/web' }),
    resolve: async () => [ghIssue],
    ...over,
  }
}

/**
 * The view does not draw its own way back out of an issue — it publishes it and
 * whatever frames it (the side panel's header, the full-screen page's) draws it.
 * This stands in for that frame, so the tests exercise the same path the app
 * does rather than a control the component does not own.
 */
const PanelHost = defineComponent({
  setup(_props, { slots }) {
    const back = providePanelBack()
    return () =>
      h('div', [
        back.value
          ? h(
              'button',
              { 'data-test': 'issue-detail-back', onClick: () => back.value?.go() },
              back.value.label,
            )
          : null,
        slots.default?.(),
      ])
  },
})

async function mountPage(
  p: IssueProvider,
  pinia: Pinia,
  query: Record<string, string> = {},
  gh: IssueProvider = githubProvider(),
) {
  await router.push({ path: '/issues', query })
  await router.isReady()
  const wrapper = mount(PanelHost, {
    slots: { default: () => h(IssuesView) },
    global: {
      plugins: [pinia, router],
      provide: { [issueProvidersKey as symbol]: { linear: p, github: gh } },
    },
  })
  await flushPromises()
  return wrapper
}

describe('IssuesView', () => {
  let pinia: Pinia

  beforeEach(async () => {
    vi.useFakeTimers()
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    await repo.createProject({ name: 'Web', color: '#00ff00', workspaceId: 'w1' })
  })
  afterEach(() => {
    vi.useRealTimers()
    __setRepository(null)
    localStorage.clear()
  })

  it('prompts for setup when the provider is unconfigured', async () => {
    const wrapper = await mountPage(provider({ configuration: async () => 'noToken' }), pinia)
    expect(wrapper.find('[data-test="issues-unconfigured"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="issue-search"]').exists()).toBe(false)
  })

  // "No issues match." must not flash on every keystroke before the debounced
  // request is even sent — only once a search has actually come back empty.
  it('does not show the empty state during the debounce window', async () => {
    const wrapper = await mountPage(provider(), pinia)
    await wrapper.find('[data-test="issue-search"]').setValue('login')
    // debounce (300ms) has not elapsed yet — nothing has been sent to the provider
    expect(wrapper.find('[data-test="issue-empty"]').exists()).toBe(false)

    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    // now the (matching) search has actually completed
    expect(wrapper.find('[data-test="issue-empty"]').exists()).toBe(false)
  })

  it('shows the empty state once a completed search comes back with nothing', async () => {
    const wrapper = await mountPage(provider({ search: async () => [] }), pinia)
    await wrapper.find('[data-test="issue-search"]').setValue('login')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    expect(wrapper.find('[data-test="issue-empty"]').exists()).toBe(true)
  })

  it('renders search results', async () => {
    const wrapper = await mountPage(provider(), pinia)
    await wrapper.find('[data-test="issue-search"]').setValue('login')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()

    const rows = wrapper.findAll('[data-test="issue-row"]')
    expect(rows).toHaveLength(1)
    expect(rows[0].text()).toContain('ENG-214')
    expect(rows[0].text()).toContain('Fix login')
  })

  it('creates a linked task in the chosen project', async () => {
    const wrapper = await mountPage(provider(), pinia)
    await wrapper.find('[data-test="issue-search"]').setValue('login')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()

    await wrapper.find('[data-test="issue-add"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const tasks = await repo.listTasks({ includeDone: true })
    expect(tasks).toHaveLength(1)
    expect(tasks[0].title).toBe('Fix login')
    expect(await repo.getTaskLink(tasks[0].id)).toMatchObject({ identifier: 'ENG-214' })
  })

  // The panel is mounted on every route, so the task list is already rendered
  // from the tasks store when Add is clicked. Writing to the repository alone
  // leaves that list stale until a remount — the new task must land in the
  // store too.
  it('pushes the new task into the tasks store so an open list picks it up', async () => {
    const wrapper = await mountPage(provider(), pinia)
    const tasks = useTasksStore()
    // the list loaded before the Add, exactly as a mounted page would have
    await tasks.loadAll()
    expect(tasks.lookup.size).toBe(0)

    await wrapper.find('[data-test="issue-search"]').setValue('login')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    await wrapper.find('[data-test="issue-add"]').trigger('click')
    await flushPromises()

    expect([...tasks.lookup.values()].map((t) => t.title)).toEqual(['Fix login'])
  })

  it('shows Added instead of adding the same issue twice', async () => {
    const wrapper = await mountPage(provider(), pinia)
    await wrapper.find('[data-test="issue-search"]').setValue('login')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    await wrapper.find('[data-test="issue-add"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="issue-added"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="issue-add"]').exists()).toBe(false)

    const repo = await getRepository()
    expect(await repo.listTasks({ includeDone: true })).toHaveLength(1)
  })

  describe('suggestions', () => {
    it('shows my assigned open issues before anything is typed', async () => {
      const wrapper = await mountPage(provider(), pinia)

      const rows = wrapper.findAll('[data-test="issue-suggestions"] [data-test="issue-row"]')
      expect(rows).toHaveLength(1)
      expect(rows[0].text()).toContain('ENG-300')
      expect(rows[0].text()).toContain('Ship the export')
      // the search list is a separate thing and has not run
      expect(wrapper.find('[data-test="issue-results"]').exists()).toBe(false)
    })

    it('leaves out issues already tracked as a task', async () => {
      const repo = await getRepository()
      const p = (await repo.listProjects())[0]
      await repo.createTaskFromIssue(
        { projectId: p.id, title: 'Ship the export' },
        {
          source: 'linear',
          externalId: 'uuid-2', // the assigned issue
          identifier: 'ENG-300',
          url: 'https://linear.app/acme/issue/ENG-300',
        },
      )

      const wrapper = await mountPage(provider(), pinia)

      expect(wrapper.find('[data-test="issue-suggestions"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="issue-suggest-empty"]').exists()).toBe(true)
    })

    // adding one is what makes it tracked, so it must leave the list without a refetch
    it('drops an issue from the list once it has been added', async () => {
      const wrapper = await mountPage(provider(), pinia)
      expect(
        wrapper.findAll('[data-test="issue-suggestions"] [data-test="issue-row"]'),
      ).toHaveLength(1)

      await wrapper.find('[data-test="issue-add"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="issue-suggestions"]').exists()).toBe(false)
      const repo = await getRepository()
      expect((await repo.listTasks({ includeDone: true }))[0].title).toBe('Ship the export')
    })

    it('swaps to search results while typing and back when the box is cleared', async () => {
      const wrapper = await mountPage(provider(), pinia)

      await wrapper.find('[data-test="issue-search"]').setValue('login')
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()
      expect(wrapper.find('[data-test="issue-results"]').text()).toContain('ENG-214')
      expect(wrapper.find('[data-test="issue-suggestions"]').exists()).toBe(false)

      await wrapper.find('[data-test="issue-search"]').setValue('')
      await flushPromises()
      expect(wrapper.find('[data-test="issue-suggestions"]').text()).toContain('ENG-300')
    })

    // a failed suggestion fetch must not take the whole panel down with it
    it('reports a failed fetch inline, keeping the search box usable', async () => {
      const { IssueApiError } = await import('@/integrations/issues/types')
      const wrapper = await mountPage(
        provider({
          suggest: async () => {
            throw new IssueApiError('network', 'offline')
          },
        }),
        pinia,
      )

      expect(wrapper.find('[data-test="issue-suggest-error"]').text()).toContain(
        'Could not reach Linear',
      )
      expect(wrapper.find('[data-test="issues-load-error"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="issue-search"]').exists()).toBe(true)
    })

    it('offers the filters as toggles, defaulting to mine + open + untracked', async () => {
      const seen: SuggestOptions[] = []
      const wrapper = await mountPage(
        provider({
          suggest: async (o) => {
            seen.push(o)
            return [assigned]
          },
        }),
        pinia,
      )

      expect(seen).toEqual([{ assignedToMe: true, openOnly: true }])
      const checked = (sel: string) =>
        wrapper.find<HTMLInputElement>(`[data-test="${sel}"]`).element.checked
      expect(checked('filter-assigned')).toBe(true)
      expect(checked('filter-open')).toBe(true)
      expect(checked('filter-untracked')).toBe(true)
    })

    it('refetches with the new options when a provider-side filter is toggled', async () => {
      const seen: SuggestOptions[] = []
      const wrapper = await mountPage(
        provider({
          suggest: async (o) => {
            seen.push(o)
            return [assigned]
          },
        }),
        pinia,
      )

      await wrapper.find('[data-test="filter-assigned"]').setValue(false)
      await flushPromises()
      expect(seen[1]).toEqual({ assignedToMe: false, openOnly: true })

      await wrapper.find('[data-test="filter-open"]').setValue(false)
      await flushPromises()
      expect(seen[2]).toEqual({ assignedToMe: false, openOnly: false })
    })

    // it filters what is already in hand — asking Linear again would be waste
    it('applies "hide tracked" locally, with no extra request', async () => {
      const repo = await getRepository()
      const p = (await repo.listProjects())[0]
      await repo.createTaskFromIssue(
        { projectId: p.id, title: 'Ship the export' },
        {
          source: 'linear',
          externalId: 'uuid-2',
          identifier: 'ENG-300',
          url: 'https://linear.app/acme/issue/ENG-300',
        },
      )
      const suggest = vi.fn(async () => [assigned])
      const wrapper = await mountPage(provider({ suggest }), pinia)

      expect(wrapper.find('[data-test="issue-suggest-empty"]').exists()).toBe(true)
      expect(suggest).toHaveBeenCalledTimes(1)

      await wrapper.find('[data-test="filter-untracked"]').setValue(false)
      await flushPromises()

      // now visible, and shown as already-added rather than addable
      expect(wrapper.find('[data-test="issue-suggestions"]').text()).toContain('ENG-300')
      expect(wrapper.find('[data-test="issue-added"]').exists()).toBe(true)
      expect(suggest).toHaveBeenCalledTimes(1)
    })

    it('remembers the filters across a remount', async () => {
      const first = await mountPage(provider(), pinia)
      await first.find('[data-test="filter-open"]').setValue(false)
      await flushPromises()

      const seen: SuggestOptions[] = []
      const second = await mountPage(
        provider({
          suggest: async (o) => {
            seen.push(o)
            return []
          },
        }),
        pinia,
      )

      expect(seen[0]).toEqual({ assignedToMe: true, openOnly: false })
      expect(second.find<HTMLInputElement>('[data-test="filter-open"]').element.checked).toBe(false)
    })

    // a slow first response must not overwrite the list the second one produced
    it('ignores a superseded response when filters change mid-flight', async () => {
      const slow: ExternalIssue = { ...assigned, externalId: 'uuid-9', identifier: 'ENG-999' }
      let call = 0
      const wrapper = await mountPage(
        provider({
          suggest: () => {
            call += 1
            // the first (mine) response resolves only after the second is asked for
            if (call === 2) return new Promise((r) => setTimeout(() => r([slow]), 50))
            return Promise.resolve([assigned])
          },
        }),
        pinia,
      )

      await wrapper.find('[data-test="filter-assigned"]').setValue(false) // call 2, slow
      await wrapper.find('[data-test="filter-open"]').setValue(false) // call 3, fast
      await vi.advanceTimersByTimeAsync(100)
      await flushPromises()

      // the last-requested filter set won, not the last-answered
      expect(wrapper.find('[data-test="issue-suggestions"]').text()).toContain('ENG-300')
      expect(wrapper.find('[data-test="issue-suggestions"]').text()).not.toContain('ENG-999')
    })

    it('refetches on retry after a failure', async () => {
      const { IssueApiError } = await import('@/integrations/issues/types')
      let attempt = 0
      const wrapper = await mountPage(
        provider({
          suggest: async () => {
            attempt += 1
            if (attempt === 1) throw new IssueApiError('network', 'offline')
            return [assigned]
          },
        }),
        pinia,
      )

      await wrapper.find('[data-test="issue-suggest-retry"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="issue-suggest-error"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="issue-suggestions"]').text()).toContain('ENG-300')
    })

    it('does not ask Linear for suggestions when no token is configured', async () => {
      const suggest = vi.fn(async () => [assigned])
      await mountPage(provider({ configuration: async () => 'noToken', suggest }), pinia)
      expect(suggest).not.toHaveBeenCalled()
    })
  })

  describe('source switcher', () => {
    const connected = () => githubProvider({ configuration: async () => 'ready' })

    it('offers both sources, starting on Linear', async () => {
      const wrapper = await mountPage(provider(), pinia)
      expect(wrapper.find('[data-test="issue-source-linear"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="issue-source-github"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="issue-suggestions"]').text()).toContain('ENG-300')
    })

    it('asks the other provider once switched, and shows only its issues', async () => {
      const linearSuggest = vi.fn(async () => [assigned])
      const githubSuggest = vi.fn(async () => [ghIssue])
      const wrapper = await mountPage(
        provider({ suggest: linearSuggest }),
        pinia,
        {},
        githubProvider({ configuration: async () => 'ready', suggest: githubSuggest }),
      )
      expect(githubSuggest).not.toHaveBeenCalled()

      await wrapper.find('[data-test="issue-source-github"]').trigger('click')
      await flushPromises()

      expect(githubSuggest).toHaveBeenCalledTimes(1)
      const list = wrapper.find('[data-test="issue-suggestions"]')
      expect(list.text()).toContain('web#42')
      // the other source's issues are gone, not merged in underneath
      expect(list.text()).not.toContain('ENG-300')
      expect(linearSuggest).toHaveBeenCalledTimes(1)
    })

    // GitHub's search answers with pull requests too; the row has to say which
    it('marks a pull request in the list', async () => {
      const wrapper = await mountPage(provider(), pinia, {}, connected())
      await wrapper.find('[data-test="issue-source-github"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-test="issue-kind-pull"]').exists()).toBe(true)
    })

    // a query typed against one provider means nothing to the other
    it('clears the search box when switching', async () => {
      const wrapper = await mountPage(provider(), pinia, {}, connected())
      await wrapper.find('[data-test="issue-search"]').setValue('login')
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()
      expect(wrapper.find('[data-test="issue-results"]').exists()).toBe(true)

      await wrapper.find('[data-test="issue-source-github"]').trigger('click')
      await flushPromises()

      expect(wrapper.find<HTMLInputElement>('[data-test="issue-search"]').element.value).toBe('')
      expect(wrapper.find('[data-test="issue-results"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="issue-suggestions"]').text()).toContain('web#42')
    })

    it('remembers the chosen source across a remount', async () => {
      const first = await mountPage(provider(), pinia, {}, connected())
      await first.find('[data-test="issue-source-github"]').trigger('click')
      await flushPromises()

      const second = await mountPage(provider(), pinia, {}, connected())
      expect(second.find('[data-test="issue-suggestions"]').text()).toContain('web#42')
    })

    // picking the unconnected source is how you find out it needs connecting
    it('prompts to connect a source that is not configured, keeping the switcher', async () => {
      const githubSuggest = vi.fn(async () => [ghIssue])
      const wrapper = await mountPage(
        provider(),
        pinia,
        {},
        githubProvider({ configuration: async () => 'noToken', suggest: githubSuggest }),
      )

      await wrapper.find('[data-test="issue-source-github"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="issues-unconfigured"]').text()).toContain('GitHub')
      expect(wrapper.find('[data-test="issue-source-linear"]').exists()).toBe(true)
      expect(githubSuggest).not.toHaveBeenCalled()
    })

    // a GitHub-only setup must not open on "connect Linear"
    it('opens on a configured source when none has been chosen yet', async () => {
      const wrapper = await mountPage(
        provider({ configuration: async () => 'noToken' }),
        pinia,
        {},
        connected(),
      )
      expect(wrapper.find('[data-test="issues-unconfigured"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="issue-suggestions"]').text()).toContain('web#42')
    })

    // the id in the URL only means something to the provider that issued it
    it("follows the issue's own source when opened from the other one's badge", async () => {
      const linearGet = vi.fn(async () => detail)
      const githubGet = vi.fn(async () => ({
        ...ghIssue,
        ...detailExtras,
        teamName: 'acme/web',
      }))
      const wrapper = await mountPage(
        provider({ get: linearGet }),
        pinia,
        { issue: 'acme/web#42', issueSource: 'github' },
        githubProvider({ configuration: async () => 'ready', get: githubGet }),
      )

      expect(githubGet).toHaveBeenCalledWith('acme/web#42', expect.anything())
      expect(linearGet).not.toHaveBeenCalled()
      expect(wrapper.find('[data-test="detail-identifier"]').text()).toBe('web#42')
      expect(wrapper.find('[data-test="detail-open-source"]').text()).toContain('GitHub')
      // and Back lands on GitHub's list, not the one we were on before
      await wrapper.find('[data-test="issue-detail-back"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-test="issue-suggestions"]').text()).toContain('web#42')
    })

    // the whole point of the panel: the link has to survive into the repository
    // with its source intact, or the badge on the task cannot find its way back
    it('adds a GitHub issue as a task linked to GitHub', async () => {
      const wrapper = await mountPage(provider(), pinia, {}, connected())
      await wrapper.find('[data-test="issue-source-github"]').trigger('click')
      await flushPromises()

      await wrapper.find('[data-test="issue-add"]').trigger('click')
      await flushPromises()

      const repo = await getRepository()
      const [task] = await repo.listTasks({ includeDone: true })
      expect(task.title).toBe('Bump the parser')
      expect(await repo.getTaskLink(task.id)).toMatchObject({
        source: 'github',
        externalId: 'acme/web#42',
        identifier: 'web#42',
        url: 'https://github.com/acme/web/pull/42',
      })
      // and it drops out of the list, exactly as a tracked Linear issue does
      expect(wrapper.find('[data-test="issue-suggest-empty"]').exists()).toBe(true)
    })

    // The panel sits beside Settings while a token is being pasted into it, so
    // it never unmounts in between — mounting cannot be the only time it looks.
    describe('configured while already on screen', () => {
      it('picks up a token saved after it was mounted', async () => {
        const connected = { github: false }
        const wrapper = await mountPage(
          provider({ configuration: async () => 'noToken' }),
          pinia,
          {},
          githubProvider({ configuration: async () => (connected.github ? 'ready' : 'noToken') }),
        )
        expect(wrapper.find('[data-test="issues-unconfigured"]').exists()).toBe(true)

        connected.github = true
        integrationsChanged()
        await flushPromises()

        // and moves to it: staying on "connect Linear" would hide what was just
        // set up
        expect(wrapper.find('[data-test="issues-unconfigured"]').exists()).toBe(false)
        expect(wrapper.find('[data-test="issue-suggestions"]').text()).toContain('web#42')
      })

      // the same guarantee for Linear
      it('picks up a Linear token saved after it was mounted', async () => {
        const connected = { linear: false }
        const wrapper = await mountPage(
          provider({ configuration: async () => (connected.linear ? 'ready' : 'noToken') }),
          pinia,
        )
        expect(wrapper.find('[data-test="issues-unconfigured"]').exists()).toBe(true)

        connected.linear = true
        integrationsChanged()
        await flushPromises()

        expect(wrapper.find('[data-test="issue-suggestions"]').text()).toContain('ENG-300')
      })

      // With the token saved and Settings saying so, "Connect GitHub" would
      // point at the wrong thing: what is missing is the repository scope.
      it('says the scope is missing, not the token, once a token is stored', async () => {
        const wrapper = await mountPage(
          provider({ configuration: async () => 'noToken' }),
          pinia,
          {},
          githubProvider({ configuration: async () => 'noScope' }),
        )
        await wrapper.find('[data-test="issue-source-github"]').trigger('click')
        await flushPromises()

        const prompt = wrapper.find('[data-test="issues-unconfigured"]').text()
        expect(prompt).toContain('no repositories are configured')
        expect(prompt).not.toContain('Connect GitHub')
      })

      it('clears that prompt once repositories are added', async () => {
        const scope = { set: false }
        const wrapper = await mountPage(
          provider({ configuration: async () => 'noToken' }),
          pinia,
          {},
          githubProvider({ configuration: async () => (scope.set ? 'ready' : 'noScope') }),
        )
        expect(wrapper.find('[data-test="issues-unconfigured"]').exists()).toBe(true)

        scope.set = true
        integrationsChanged()
        await flushPromises()

        expect(wrapper.find('[data-test="issue-suggestions"]').text()).toContain('web#42')
      })

      // connecting the other one is no reason to move someone off a working tab
      it('stays where it is when the active source already worked', async () => {
        const wrapper = await mountPage(provider(), pinia, {}, connected())
        integrationsChanged()
        await flushPromises()
        expect(wrapper.find('[data-test="issue-suggestions"]').text()).toContain('ENG-300')
      })

      // the repository scope decides what GitHub answers with, so the list on
      // screen was fetched under a question that no longer applies
      it('refetches when the scope changes under a source already connected', async () => {
        const suggest = vi.fn(async () => [ghIssue])
        const wrapper = await mountPage(
          provider(),
          pinia,
          {},
          githubProvider({ configuration: async () => 'ready', suggest }),
        )
        await wrapper.find('[data-test="issue-source-github"]').trigger('click')
        await flushPromises()
        expect(suggest).toHaveBeenCalledTimes(1)

        integrationsChanged()
        await flushPromises()

        expect(suggest).toHaveBeenCalledTimes(2)
      })

      it('reloads an open issue once its source is connected', async () => {
        const connected = { github: false }
        const get = vi.fn(async () => ({ ...ghIssue, ...detailExtras, teamName: 'acme/web' }))
        const wrapper = await mountPage(
          provider(),
          pinia,
          { issue: 'acme/web#42', issueSource: 'github' },
          githubProvider({
            configuration: async () => (connected.github ? 'ready' : 'noToken'),
            get,
          }),
        )
        expect(get).not.toHaveBeenCalled()

        connected.github = true
        integrationsChanged()
        await flushPromises()

        expect(get).toHaveBeenCalledWith('acme/web#42', expect.anything())
        expect(wrapper.find('[data-test="detail-identifier"]').text()).toBe('web#42')
      })
    })

    // messages name the provider that produced them: "rejected the token" is
    // useless when two of them could have
    it('names the failing source in its error', async () => {
      const { IssueApiError } = await import('@/integrations/issues/types')
      const wrapper = await mountPage(
        provider(),
        pinia,
        {},
        githubProvider({
          configuration: async () => 'ready',
          suggest: async () => {
            throw new IssueApiError('network', 'offline')
          },
        }),
      )

      await wrapper.find('[data-test="issue-source-github"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="issue-suggest-error"]').text()).toContain(
        'Could not reach GitHub',
      )
    })
  })

  describe('issue detail', () => {
    it('loads the issue named in the URL and shows the important fields', async () => {
      const get = vi.fn(async () => detail)
      const wrapper = await mountPage(provider({ get }), pinia, { issue: 'uuid-2' })

      expect(get).toHaveBeenCalledWith('uuid-2', expect.anything())
      const view = wrapper.find('[data-test="issue-detail"]')
      expect(view.find('[data-test="detail-identifier"]').text()).toBe('ENG-300')
      expect(view.find('[data-test="detail-title"]').text()).toBe('Ship the export')
      expect(view.find('[data-test="detail-state"]').text()).toBe('In Progress')
      expect(view.find('[data-test="detail-assignee"]').text()).toBe('Dana')
      expect(view.find('[data-test="detail-team"]').text()).toBe('Engineering')
      expect(view.find('[data-test="detail-priority"]').text()).toBe('High')
      expect(view.find('[data-test="detail-description"]').text()).toContain('Steps to reproduce')
      expect(view.find('[data-test="detail-labels"]').text()).toContain('bug')

      // the list is replaced, not stacked underneath
      expect(wrapper.find('[data-test="issue-suggestions"]').exists()).toBe(false)
    })

    // Descriptions arrive as markdown from both providers; the panel is where
    // that has to actually come out as formatting rather than as punctuation.
    it('renders the description as markdown', async () => {
      const get = vi.fn(async () => ({
        ...detail,
        description: [
          '## Steps',
          '',
          '1. Open **Reports**',
          '2. See [the log](https://example.com/log)',
        ].join('\n'),
      }))
      const wrapper = await mountPage(provider({ get }), pinia, { issue: 'uuid-2' })
      await flushPromises()

      const view = wrapper.find('[data-test="detail-description"]')
      expect(view.find('h2').text()).toBe('Steps')
      expect(view.find('ol li strong').text()).toBe('Reports')
      expect(view.find('a').attributes('href')).toBe('https://example.com/log')
      expect(view.text()).not.toContain('**')
    })

    // A description can run for screens, so what you can do with an issue comes
    // first: the destination beside the Add it feeds, then the issue, whose own
    // identifying line carries the way out to the provider.
    it('puts the destination and the Add ahead of the issue', async () => {
      const wrapper = await mountPage(provider(), pinia, { issue: 'uuid-2' })
      await flushPromises()

      const wanted = ['issue-place', 'detail-add', 'detail-identifier', 'detail-open-source']
      const order = [...wrapper.element.querySelectorAll('[data-test]')]
        .map((el) => el.getAttribute('data-test'))
        .filter((name) => wanted.includes(name ?? ''))
      expect(order).toEqual(wanted)
    })

    // The link belongs to the issue, not to the panel's actions: it sits on the
    // line that names the issue, at the far end of it.
    it('carries the way out to the provider on the identifier line', async () => {
      const wrapper = await mountPage(provider(), pinia, { issue: 'uuid-2' })
      const line = wrapper.find('.ident-line')

      expect(line.find('[data-test="detail-identifier"]').exists()).toBe(true)
      expect(line.find('[data-test="detail-open-source"]').exists()).toBe(true)
    })

    // Same row, not stacked: choosing where the task lands and creating it are
    // one decision, and the panel is short on vertical space.
    it('puts the destination and the Add on one row', async () => {
      const wrapper = await mountPage(provider(), pinia, { issue: 'uuid-2' })
      const row = wrapper.find('.detail-actions')

      expect(row.find('[data-test="issue-place"]').exists()).toBe(true)
      expect(row.find('[data-test="detail-add"]').exists()).toBe(true)
    })

    it('links out to the issue on linear.app', async () => {
      const wrapper = await mountPage(provider(), pinia, { issue: 'uuid-2' })
      const link = wrapper.find('[data-test="detail-open-source"]')
      expect(link.attributes('href')).toBe('https://linear.app/acme/issue/ENG-300')
      expect(link.attributes('target')).toBe('_blank')
      expect(link.attributes('rel')).toBe('noreferrer')
    })

    // The desktop webview swallows target="_blank" entirely, so the href alone
    // is a link that does nothing — the click has to be carried out by hand.
    it('opens the issue outside the app rather than relying on the href', async () => {
      const wrapper = await mountPage(provider(), pinia, { issue: 'uuid-2' })

      await wrapper.find('[data-test="detail-open-source"]').trigger('click')

      expect(vi.mocked(openExternal)).toHaveBeenCalledWith('https://linear.app/acme/issue/ENG-300')
    })

    it('goes back to the list, dropping the issue from the URL', async () => {
      const wrapper = await mountPage(provider(), pinia, { issue: 'uuid-2' })

      await wrapper.find('[data-test="issue-detail-back"]').trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.query.issue).toBeUndefined()
      expect(wrapper.find('[data-test="issue-detail"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="issue-suggestions"]').exists()).toBe(true)
    })

    it('opens a suggested issue from its row', async () => {
      const wrapper = await mountPage(provider(), pinia)

      await wrapper
        .find('[data-test="issue-suggestions"] [data-test="issue-show"]')
        .trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.query.issue).toBe('uuid-2')
      expect(wrapper.find('[data-test="issue-detail"]').exists()).toBe(true)
    })

    it('opens a search result from its row', async () => {
      const wrapper = await mountPage(
        provider({ get: async () => ({ ...detail, ...issue }) }),
        pinia,
      )
      await wrapper.find('[data-test="issue-search"]').setValue('login')
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()

      await wrapper.find('[data-test="issue-results"] [data-test="issue-show"]').trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.query.issue).toBe('uuid-1')
      expect(wrapper.find('[data-test="detail-identifier"]').text()).toBe('ENG-214')
    })

    // the Add control sits beside the row link, not inside it
    it('adds from a row without opening its detail', async () => {
      const wrapper = await mountPage(provider(), pinia)

      await wrapper.find('[data-test="issue-add"]').trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.query.issue).toBeUndefined()
      expect(wrapper.find('[data-test="issue-detail"]').exists()).toBe(false)
      const repo = await getRepository()
      expect(await repo.listTasks({ includeDone: true })).toHaveLength(1)
    })

    it('adds the issue to tasks from the detail view', async () => {
      const wrapper = await mountPage(provider(), pinia, { issue: 'uuid-2' })

      await wrapper.find('[data-test="detail-add"]').trigger('click')
      await flushPromises()

      const repo = await getRepository()
      const tasks = await repo.listTasks({ includeDone: true })
      expect(tasks).toHaveLength(1)
      expect(tasks[0].title).toBe('Ship the export')
      expect(await repo.getTaskLink(tasks[0].id)).toMatchObject({ identifier: 'ENG-300' })
    })

    // adding is what makes it tracked, so the view must say so straight away
    it('swaps the button for an already-added hint once added', async () => {
      const wrapper = await mountPage(provider(), pinia, { issue: 'uuid-2' })
      expect(wrapper.find('[data-test="detail-already-added"]').exists()).toBe(false)

      await wrapper.find('[data-test="detail-add"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="detail-already-added"]').text()).toContain(
        'Already in your tasks',
      )
      expect(wrapper.find('[data-test="detail-add"]').exists()).toBe(false)
      // and the project picker goes with it — there is nowhere to add a second copy
      expect(wrapper.find('[data-test="issue-place"]').exists()).toBe(false)
    })

    it('shows the hint immediately for an issue that was already tracked', async () => {
      const repo = await getRepository()
      const p = (await repo.listProjects())[0]
      await repo.createTaskFromIssue(
        { projectId: p.id, title: 'Ship the export' },
        {
          source: 'linear',
          externalId: 'uuid-2',
          identifier: 'ENG-300',
          url: 'https://linear.app/acme/issue/ENG-300',
        },
      )

      const wrapper = await mountPage(provider(), pinia, { issue: 'uuid-2' })

      expect(wrapper.find('[data-test="detail-already-added"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="detail-add"]').exists()).toBe(false)
    })

    it('opens the linked task from the hint', async () => {
      const wrapper = await mountPage(provider(), pinia, { issue: 'uuid-2' })
      await wrapper.find('[data-test="detail-add"]').trigger('click')
      await flushPromises()

      await wrapper.find('[data-test="detail-open-task"]').trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.path).toMatch(/^\/task\/.+\/edit$/)
    })

    it('reports a failed add in the detail view rather than swallowing it', async () => {
      const wrapper = await mountPage(provider(), pinia, { issue: 'uuid-2' })
      const repo = await getRepository()
      vi.spyOn(repo, 'createTaskFromIssue').mockRejectedValueOnce(new Error('disk is full'))

      await wrapper.find('[data-test="detail-add"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="issue-add-error"]').text()).toContain('disk is full')
    })

    it('shows nothing but the list when no issue is named', async () => {
      const get = vi.fn(async () => detail)
      const wrapper = await mountPage(provider({ get }), pinia)
      expect(get).not.toHaveBeenCalled()
      expect(wrapper.find('[data-test="issue-detail"]').exists()).toBe(false)
    })

    // a deleted issue is an answer, not a failure
    it('says so when the issue no longer exists, rather than erroring', async () => {
      const wrapper = await mountPage(provider({ get: async () => null }), pinia, {
        issue: 'gone',
      })
      expect(wrapper.find('[data-test="issue-detail-missing"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="issue-detail-error"]').exists()).toBe(false)
    })

    it('reports a failed fetch with a retry that refetches', async () => {
      const { IssueApiError } = await import('@/integrations/issues/types')
      let attempt = 0
      const wrapper = await mountPage(
        provider({
          get: async () => {
            attempt += 1
            if (attempt === 1) throw new IssueApiError('network', 'offline')
            return detail
          },
        }),
        pinia,
        { issue: 'uuid-2' },
      )

      expect(wrapper.find('[data-test="issue-detail-error"]').text()).toContain(
        'Could not reach Linear',
      )

      await wrapper.find('[data-test="issue-detail-retry"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-test="issue-detail"]').exists()).toBe(true)
    })

    it('does not fetch an issue when Linear is not configured', async () => {
      const get = vi.fn(async () => detail)
      await mountPage(provider({ configuration: async () => 'noToken', get }), pinia, {
        issue: 'uuid-2',
      })
      expect(get).not.toHaveBeenCalled()
    })
  })

  it('reports a rejected token', async () => {
    const { IssueApiError } = await import('@/integrations/issues/types')
    const wrapper = await mountPage(
      provider({
        search: async () => {
          throw new IssueApiError('auth', 'Linear rejected the token')
        },
      }),
      pinia,
    )
    await wrapper.find('[data-test="issue-search"]').setValue('login')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    expect(wrapper.find('[data-test="issue-error"]').text()).toContain('token')
  })

  // storage takes a second task for one issue: the panel must not send it twice
  it('makes one task from a double click', async () => {
    const wrapper = await mountPage(provider(), pinia)
    await wrapper.find('[data-test="issue-search"]').setValue('login')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()

    const btn = wrapper.find('[data-test="issue-add"]')
    // No `await` between the two triggers: both dispatch before Vue re-renders
    // the disabled state, as an impatient double-click does.
    await Promise.all([btn.trigger('click'), btn.trigger('click')])
    await flushPromises()

    const repo = await getRepository()
    expect(await repo.listTasks({ includeDone: true })).toHaveLength(1)
    expect(wrapper.find('[data-test="issue-add-warning"]').exists()).toBe(false)
  })

  it('reports a failed Add instead of swallowing it', async () => {
    const wrapper = await mountPage(provider(), pinia)
    await wrapper.find('[data-test="issue-search"]').setValue('login')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()

    const repo = await getRepository()
    vi.spyOn(repo, 'createTaskFromIssue').mockRejectedValueOnce(new Error('disk full'))
    await wrapper.find('[data-test="issue-add"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="issue-add-error"]').text()).toContain(
      'Could not add the issue: disk full',
    )
  })

  // the link came by sync, after the panel read its links: it offers an Add,
  // which makes the task and says the issue is on another one too
  it('adds the task and names the other task holding the issue', async () => {
    const wrapper = await mountPage(provider(), pinia)
    await wrapper.find('[data-test="issue-search"]').setValue('login')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()

    const repo = await getRepository()
    const [project] = await repo.listProjects()
    const holder = await repo.createTaskFromIssue(
      { projectId: project.id, title: 'Log-in fix' },
      { source: 'linear', externalId: 'uuid-1', identifier: 'ENG-214', url: issue.url },
    )
    await repo.setTaskDone(holder.id, true)

    await wrapper.find('[data-test="issue-add"]').trigger('click')
    await flushPromises()

    expect(await repo.listTasks({ includeDone: true })).toHaveLength(2)
    expect(wrapper.find('[data-test="issue-add-warning"]').text()).toContain(
      'ENG-214 is also linked to the task “Log-in fix”.',
    )
    expect(wrapper.find('[data-test="issue-added"]').exists()).toBe(true)
    await wrapper.find('[data-test="link-refusal-open"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${holder.id}/edit`)
  })

  it('adds to a client without a project, making its no-project project', async () => {
    const repo = await getRepository()
    const acme = await repo.createClient({ name: 'Acme', color: '#0000ff', workspaceId: 'w1' })
    await settingsPersistence.set(LAST_PROJECT_KEY, defaultProjectId(acme.id))
    const wrapper = await mountPage(provider(), pinia)
    expect(wrapper.get('[data-test="issue-client"]').text()).toBe('Acme')
    expect(wrapper.get('[data-test="issue-project"]').text()).toBe('No project')

    await wrapper.find('[data-test="issue-search"]').setValue('login')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    await wrapper.find('[data-test="issue-add"]').trigger('click')
    await flushPromises()
    const [task] = await repo.listTasks({ includeDone: true })
    expect(task.projectId).toBe(defaultProjectId(acme.id))
  })

  it('turns Add off in a workspace with nothing to put the task in', async () => {
    const repo = await getRepository()
    await repo.createWorkspace({ name: 'Empty', color: '#0000ff' })
    const wrapper = await mountPage(provider(), pinia)
    await wrapper.find('[data-test="issue-search"]').setValue('login')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    expect(wrapper.get('[data-test="issue-add"]').attributes('disabled')).toBeUndefined()

    await wrapper.get('[data-test="issue-workspace"]').trigger('click')
    await flushPromises()
    const option = [...document.querySelectorAll<HTMLElement>('[data-test="issue-workspace-opt"]')]
    option.find((o) => o.textContent?.includes('Empty'))!.click()
    await flushPromises()
    expect(wrapper.get('[data-test="issue-add"]').attributes('disabled')).toBeDefined()
  })

  it('restores the last-used project from settings', async () => {
    const repo = await getRepository()
    const second = await repo.createProject({ name: 'API', color: '#0000ff', workspaceId: 'w1' })
    await settingsPersistence.set(LAST_PROJECT_KEY, second.id)

    const wrapper = await mountPage(provider(), pinia)

    // a project without a client stands in the second box
    expect(wrapper.get('[data-test="issue-client"]').text()).toBe(second.name)
  })

  it('renders an error state instead of throwing when setup fails', async () => {
    const wrapper = await mountPage(
      provider({ configuration: async () => Promise.reject(new Error('network down')) }),
      pinia,
    )
    expect(wrapper.find('[data-test="issues-load-error"]').text()).toContain('network down')
    // the failure must not leave the panel stuck claiming Linear isn't configured
    expect(wrapper.find('[data-test="issues-unconfigured"]').exists()).toBe(false)
  })

  it('falls back to the first project when the persisted one no longer exists', async () => {
    const repo = await getRepository()
    const web = (await repo.listProjects())[0]
    await settingsPersistence.set(LAST_PROJECT_KEY, 'no-such-project')

    const wrapper = await mountPage(provider(), pinia)

    expect(wrapper.get('[data-test="issue-client"]').text()).toBe(web.name)
  })
})
