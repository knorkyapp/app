import { describe, it, expect } from 'vitest'
import { defineComponent, nextTick, type Ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useAddressValue, type AddressValueOptions } from './useAddressValue'

const page = { render: () => null }

async function start(path: string, options: AddressValueOptions<string>) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/a', component: page },
      { path: '/b', component: page },
    ],
  })
  await router.push('/a')
  await router.push(path)
  await router.isReady()
  let value!: Ref<string>
  mount(
    defineComponent({
      setup() {
        value = useAddressValue('tab', options)
        return () => null
      },
    }),
    { global: { plugins: [router] } },
  )
  return { router, value: () => value }
}

const settle = async () => {
  await nextTick()
  await flushPromises()
}

const tabs = { fallback: 'one', allowed: ['one', 'two', 'three'] }

describe('useAddressValue', () => {
  it('reads the value from the address, the fallback when it has none', async () => {
    expect((await start('/b?tab=two', tabs)).value().value).toBe('two')
    expect((await start('/b', tabs)).value().value).toBe('one')
  })

  it('a value the page does not know counts as the fallback', async () => {
    expect((await start('/b?tab=nine', tabs)).value().value).toBe('one')
  })

  it('a change is a history step: Back shows the value before', async () => {
    const { router, value } = await start('/b', tabs)
    value().value = 'two'
    await settle()
    value().value = 'three'
    await settle()
    expect(router.currentRoute.value.fullPath).toBe('/b?tab=three')
    router.back()
    await settle()
    expect(value().value).toBe('two')
    router.back()
    await settle()
    expect(value().value).toBe('one')
    expect(router.currentRoute.value.fullPath).toBe('/b')
  })

  it('the fallback leaves the address clean', async () => {
    const { router, value } = await start('/b?tab=two', tabs)
    value().value = 'one'
    await settle()
    expect(router.currentRoute.value.fullPath).toBe('/b')
  })

  it('replace mode changes the address without a step (typing)', async () => {
    const { router, value } = await start('/b', { fallback: '', replace: true })
    value().value = 'h'
    await settle()
    value().value = 'hi'
    await settle()
    expect(router.currentRoute.value.fullPath).toBe('/b?tab=hi')
    router.back()
    await settle()
    expect(router.currentRoute.value.path).toBe('/a')
  })

  it('keeps the rest of the address', async () => {
    const { router, value } = await start('/b?panel=notes', tabs)
    value().value = 'two'
    await settle()
    expect(router.currentRoute.value.query).toEqual({ panel: 'notes', tab: 'two' })
  })
})
