import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { __resetIsPhone } from '@/composables/useIsPhone'
import type { Crumb } from '@/stores/breadcrumbs'
import Breadcrumbs from './Breadcrumbs.vue'

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/:any(.*)*', component: { template: '<div />' } }],
})

const TRAIL: Crumb[] = [
  { label: 'Clients', to: '/clients', inTitleBar: true },
  { label: 'Acme', to: '/', inTitleBar: true },
  { label: 'Dashboard', to: '/client' },
  { label: 'October' },
]

/** jsdom lays nothing out: each letter drawn takes 10px of a trail `room` wide. */
function room(px: number) {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('breadcrumbs')
      ? this.textContent!.replace(/\s/g, '').length * 10
      : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('breadcrumbs') ? px : 0
  })
}

function phone(on: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: on,
    addEventListener: () => {},
  }) as unknown as typeof window.matchMedia
  __resetIsPhone()
}

async function mountTrail(items = TRAIL) {
  const wrapper = mount(Breadcrumbs, { props: { items }, global: { plugins: [router] } })
  await flushPromises()
  return wrapper
}
const shown = (w: Awaited<ReturnType<typeof mountTrail>>) =>
  w.findAll('[data-test="breadcrumbs"] .crumb').map((c) => c.text())

describe('Breadcrumbs', () => {
  beforeEach(() => phone(false))
  afterEach(() => {
    vi.restoreAllMocks()
    __resetIsPhone()
  })

  it('shows the whole trail when it fits', async () => {
    room(1000)
    expect(shown(await mountTrail())).toEqual(['Clients', 'Acme', 'Dashboard', 'October'])
  })

  it('collapses the middle behind a "…" when the whole trail does not fit', async () => {
    room(250) // the whole trail is 270px, collapsed 240px
    const w = await mountTrail()
    expect(shown(w)).toEqual(['Clients', '…', 'Dashboard', 'October'])
  })

  it('keeps only the page once even that is too long, the rest in the "…" menu', async () => {
    room(100)
    const w = await mountTrail()
    expect(shown(w)).toEqual(['…', 'October'])

    await w.find('[data-test="crumbs-more"]').trigger('click')
    const menu = w.find('[data-test="crumbs-hidden"]')
    expect(menu.findAll('a').map((a) => [a.text(), a.attributes('href')])).toEqual([
      ['Clients', '/clients'],
      ['Acme', '/'],
      ['Dashboard', '/client'],
    ])
    await menu.find('a').trigger('click')
    expect(w.find('[data-test="crumbs-hidden"]').exists()).toBe(false)
  })

  it('closes the "…" menu on Escape', async () => {
    room(100)
    const w = await mountTrail()
    await w.find('[data-test="crumbs-more"]').trigger('click')
    await w.find('[data-test="breadcrumbs"]').trigger('keydown', { key: 'Escape' })
    expect(w.find('[data-test="crumbs-hidden"]').exists()).toBe(false)
  })

  it('marks only the page as current, not a crumb before it without a link', async () => {
    room(1000)
    const w = await mountTrail([
      { label: 'Workspaces', to: '/w' },
      { label: 'Home' },
      { label: 'Edit' },
    ])
    expect(w.findAll('[aria-current="page"]').map((c) => c.text())).toEqual(['Edit'])
  })

  it("leaves out on a phone what the title bar's switcher already names", async () => {
    phone(true)
    room(1000)
    expect(shown(await mountTrail())).toEqual(['Dashboard', 'October'])
  })
})
