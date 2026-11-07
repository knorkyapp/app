import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount as baseMount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import IssueBadge from './IssueBadge.vue'
import type { TaskLink } from '@/storage/Repository'
import { i18n } from '@/i18n'
import { withTestRouter } from '@/components/ui/routerTesting'

// what it renders asks for a router; a test that needs routes brings its own
const mount = withTestRouter(baseMount)

// Whether the gesture is taken over at all belongs to openExternalFromEvent and
// is tested there; here we only care which gestures are routed to it.
const opened = vi.fn()
vi.mock('@/utils/openExternal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/openExternal')>()
  return { ...actual, openExternalFromEvent: (_e: MouseEvent, url: string) => opened(url) }
})

const link: TaskLink = {
  id: 'link-1',
  taskId: 't1',
  source: 'linear',
  externalId: 'uuid-1',
  identifier: 'ENG-214',
  url: 'https://linear.app/acme/issue/ENG-214',
  linkedAt: '2026-06-09T10:00:00.000Z',
  status: null,
  statusName: null,
}

const ghLink: TaskLink = {
  id: 'link-2',
  taskId: 't2',
  source: 'github',
  externalId: 'acme/web#42',
  identifier: 'web#42',
  url: 'https://github.com/acme/web/issues/42',
  linkedAt: '2026-08-09T10:00:00.000Z',
  status: null,
  statusName: null,
}

describe('IssueBadge', () => {
  beforeEach(() => {
    opened.mockReset()
  })

  // the same number space and the same logo: only the mark tells them apart
  it('marks a pull request as one, and an issue not', () => {
    const pull = mount(IssueBadge, {
      props: { link: { ...ghLink, url: 'https://github.com/acme/web/pull/51' }, static: true },
    })
    const mark = pull.find('[data-test="issue-badge-pull"]')
    expect(mark.exists()).toBe(true)
    expect(mark.attributes('aria-label')).toBe('Pull request')
    const issue = mount(IssueBadge, { props: { link: ghLink, static: true } })
    expect(issue.find('[data-test="issue-badge-pull"]').exists()).toBe(false)
  })

  /** Imported from a backup: only the tracker's own id is known yet. */
  it('shows a link without its details as a plain chip that opens nothing', async () => {
    const wrapper = mount(IssueBadge, {
      props: { link: { ...link, identifier: null, url: null } },
    })

    const badge = wrapper.find('[data-test="task-link-badge"]')
    expect(badge.element.tagName).toBe('SPAN')
    expect(badge.attributes('href')).toBeUndefined()
    expect(badge.text()).toContain('not fetched yet')
    expect(wrapper.find('[data-test="linear-logo"]').exists()).toBe(true)
    await badge.trigger('click', { ctrlKey: true })
    expect(opened).not.toHaveBeenCalled()
  })

  it('never turns an address that is not https into a link or opens it', async () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'http://example.com']) {
      const wrapper = mount(IssueBadge, { props: { link: { ...link, url } } })
      const badge = wrapper.find('[data-test="task-link-badge"]')
      expect(badge.element.tagName, url).toBe('SPAN')
      expect(badge.attributes('href'), url).toBeUndefined()
      await badge.trigger('click', { ctrlKey: true })
      await badge.trigger('auxclick', { button: 1 })
    }
    expect(opened).not.toHaveBeenCalled()
  })

  it('shows no state before a status sync has read one', () => {
    const wrapper = mount(IssueBadge, { props: { link } })
    expect(wrapper.find('[data-test="issue-status-icon"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="task-link-badge"]').attributes('title')).toBe('Linked issue')
  })

  it('shows the state as an icon, and Linear’s own name for it in the title', () => {
    const wrapper = mount(IssueBadge, {
      props: { link: { ...link, status: 'done', statusName: 'Shipped' } },
    })
    expect(wrapper.find('[data-test="issue-status-icon"]').attributes('data-status')).toBe('done')
    expect(wrapper.find('[data-test="task-link-badge"]').attributes('title')).toBe(
      'Linked issue · Shipped',
    )
  })

  it('words GitHub’s state in the reader’s language', () => {
    i18n.global.locale.value = 'de'
    try {
      const wrapper = mount(IssueBadge, {
        props: { link: { ...ghLink, status: 'done', statusName: 'merged' } },
      })
      expect(wrapper.find('[data-test="task-link-badge"]').attributes('title')).toBe(
        'Verknüpftes Issue · Gemergt',
      )
    } finally {
      i18n.global.locale.value = 'en'
    }
  })

  it('shows the provider logo next to the identifier', () => {
    const wrapper = mount(IssueBadge, { props: { link } })
    expect(wrapper.text()).toContain('ENG-214')
    expect(wrapper.find('[data-test="linear-logo"]').exists()).toBe(true)
  })

  // the chip is the only place a task says where its issue lives
  it('shows the mark of whichever provider the link came from', () => {
    const wrapper = mount(IssueBadge, { props: { link: ghLink } })
    expect(wrapper.text()).toContain('web#42')
    expect(wrapper.find('[data-test="github-logo"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="linear-logo"]').exists()).toBe(false)
  })

  it('opens the issue in a new tab, without leaking the referrer', () => {
    const wrapper = mount(IssueBadge, { props: { link } })
    const el = wrapper.find('[data-test="task-link-badge"]')
    expect(el.attributes('href')).toBe('https://linear.app/acme/issue/ENG-214')
    expect(el.attributes('target')).toBe('_blank')
    expect(el.attributes('rel')).toBe('noreferrer')
  })

  // Inside a row that already owns its click (a search hit navigates on click),
  // a nested <a> would fire two competing navigations.
  it('renders a non-interactive chip when static', () => {
    const wrapper = mount(IssueBadge, { props: { link, static: true } })
    const el = wrapper.find('[data-test="task-link-badge"]')
    expect(el.element.tagName).toBe('SPAN')
    expect(el.attributes('href')).toBeUndefined()
    expect(el.text()).toContain('ENG-214')
  })

  describe('opening the issue', () => {
    function routed(): Router {
      return createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/', component: { template: '<div />' } }],
      })
    }

    it('opens the issue in the Issues panel instead of leaving the app', async () => {
      const router = routed()
      await router.push('/')
      await router.isReady()
      const wrapper = mount(IssueBadge, { props: { link }, global: { plugins: [router] } })

      await wrapper.find('[data-test="task-link-badge"]').trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.query).toMatchObject({
        panel: 'issues',
        issue: 'uuid-1',
        issueSource: 'linear',
      })
    })

    // an externalId means nothing without the provider that issued it — the
    // panel would otherwise ask Linear for a GitHub issue
    it('names the source alongside the id', async () => {
      const router = routed()
      await router.push('/')
      await router.isReady()
      const wrapper = mount(IssueBadge, {
        props: { link: ghLink },
        global: { plugins: [router] },
      })

      await wrapper.find('[data-test="task-link-badge"]').trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.query).toMatchObject({
        issue: 'acme/web#42',
        issueSource: 'github',
      })
    })

    it('keeps any query already on the route, such as the open panel', async () => {
      const router = routed()
      await router.push('/?from=somewhere')
      await router.isReady()
      const wrapper = mount(IssueBadge, { props: { link }, global: { plugins: [router] } })

      await wrapper.find('[data-test="task-link-badge"]').trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.query.from).toBe('somewhere')
    })

    // the href is real, so a modified click must still reach Linear itself
    it('lets a ctrl/cmd-click through to the browser', async () => {
      const router = routed()
      await router.push('/')
      await router.isReady()
      const wrapper = mount(IssueBadge, { props: { link }, global: { plugins: [router] } })

      await wrapper.find('[data-test="task-link-badge"]').trigger('click', { ctrlKey: true })
      await flushPromises()
      expect(router.currentRoute.value.query.issue).toBeUndefined()

      await wrapper.find('[data-test="task-link-badge"]').trigger('click', { metaKey: true })
      await flushPromises()
      expect(router.currentRoute.value.query.issue).toBeUndefined()
    })

    // Middle-click never fires `click`, so the panel must stay out of it — the
    // gesture means "open this somewhere else".
    it('sends a middle-click out to the browser, without opening the panel', async () => {
      const router = routed()
      await router.push('/')
      await router.isReady()
      const wrapper = mount(IssueBadge, { props: { link }, global: { plugins: [router] } })

      await wrapper.find('[data-test="task-link-badge"]').trigger('auxclick', { button: 1 })
      await flushPromises()

      expect(opened).toHaveBeenCalledWith('https://linear.app/acme/issue/ENG-214')
      expect(router.currentRoute.value.query.issue).toBeUndefined()
    })

    // The right button is the context menu — "copy link address" lives there.
    it('leaves the right button alone', async () => {
      const router = routed()
      await router.push('/')
      await router.isReady()
      const wrapper = mount(IssueBadge, { props: { link }, global: { plugins: [router] } })

      await wrapper.find('[data-test="task-link-badge"]').trigger('auxclick', { button: 2 })
      await flushPromises()

      expect(opened).not.toHaveBeenCalled()
    })

    it('does not intercept middle-click on a static chip', async () => {
      const wrapper = mount(IssueBadge, { props: { link, static: true } })

      await wrapper.find('[data-test="task-link-badge"]').trigger('auxclick', { button: 1 })
      await flushPromises()

      expect(opened).not.toHaveBeenCalled()
    })
  })
})
