import { describe, it, expect } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useReportQuery } from './useReportQuery'

let report!: ReturnType<typeof useReportQuery>

async function start() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:any(.*)*', component: { render: () => null } }],
  })
  await router.push('/reports')
  await router.push('/reports/detailed')
  await router.isReady()
  mount(
    defineComponent({
      setup() {
        report = useReportQuery()
        return () => null
      },
    }),
    { global: { plugins: [router] } },
  )
  return router
}

const settle = async () => {
  await nextTick()
  await flushPromises()
}

describe('useReportQuery in the history', () => {
  it('a filter picked is a step: Back takes it away again', async () => {
    const router = await start()
    const { query, dimensions, mode } = report.state.value
    report.apply({ ...query, clientIds: ['c1'] }, dimensions, mode)
    await settle()
    expect(router.currentRoute.value.query.clients).toBe('c1')
    router.back()
    await settle()
    expect(router.currentRoute.value.path).toBe('/reports/detailed')
    expect(router.currentRoute.value.query.clients).toBeUndefined()
  })

  it('the text filter changes the entry instead, not a step per letter', async () => {
    const router = await start()
    const { query, dimensions, mode } = report.state.value
    report.apply({ ...query, text: 'a' }, dimensions, mode)
    await settle()
    report.apply({ ...report.state.value.query, text: 'ab' }, dimensions, mode)
    await settle()
    expect(router.currentRoute.value.query.text).toBe('ab')
    router.back()
    await settle()
    expect(router.currentRoute.value.path).toBe('/reports')
  })
})
