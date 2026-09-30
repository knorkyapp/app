import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, nextTick, ref } from 'vue'
import { useBreadcrumbs } from './useBreadcrumbs'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'

/** A stand-in page that publishes one fixed crumb. */
const page = (label: string) =>
  defineComponent({
    setup() {
      useBreadcrumbs(() => [{ label }])
      return () => h('div', label)
    },
  })

const labels = () => useBreadcrumbsStore().items.map((c) => c.label)

describe('useBreadcrumbs', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('publishes while the page is mounted and takes the trail away with it', () => {
    const wrapper = mount(page('Clients'))
    expect(labels()).toEqual(['Clients'])

    wrapper.unmount()
    expect(labels()).toEqual([])
  })

  it('follows a trail that fills in as data arrives', async () => {
    const name = ref('…')
    mount(
      defineComponent({
        setup() {
          useBreadcrumbs(() => [{ label: name.value }])
          return () => h('div')
        },
      }),
    )
    expect(labels()).toEqual(['…'])

    name.value = 'Acme' // the client finished loading
    await nextTick()
    expect(labels()).toEqual(['Acme'])
  })

  // The ordering that makes the ownership guard necessary: a router swap creates
  // and mounts the incoming page before it unmounts the outgoing one, so the
  // outgoing page's cleanup runs last and would otherwise wipe a trail that is
  // no longer its own — leaving the status bar blank on every navigation.
  it('leaves the incoming page trail alone when the outgoing page unmounts after it', () => {
    const outgoing = mount(page('Clients'))
    mount(page('Acme'))
    expect(labels()).toEqual(['Acme'])

    outgoing.unmount()
    expect(labels()).toEqual(['Acme'])
  })
})
