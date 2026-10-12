import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'

let tauri = false
vi.mock('@/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/storage')>()),
  isTauri: () => tauri,
}))

async function mountPage() {
  const { __setRepository } = await import('@/storage')
  __setRepository(createMemoryAdapter())
  setActivePinia(createPinia())
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { template: '<div />' } }],
  })
  const KeymapSettings = (await import('./keymap.vue')).default
  const wrapper = mount(KeymapSettings, { global: { plugins: [router] } })
  await flushPromises()
  return wrapper
}

const rowIds = (wrapper: Awaited<ReturnType<typeof mountPage>>) =>
  wrapper
    .findAll('tr[data-test^="keymap-row-"]')
    .map((r) => r.attributes('data-test')!.replace('keymap-row-', ''))

describe('Settings › Keyboard shortcuts', () => {
  beforeEach(() => {
    tauri = false
  })

  it('leaves out on the web what only the desktop app can do', async () => {
    const ids = rowIds(await mountPage())
    expect(ids).toContain('task.new')
    expect(ids).not.toContain('app.quit')
    expect(ids).not.toContain('nav.issues')
  })

  it('lists quit and the Issues panel in the desktop app', async () => {
    tauri = true
    const ids = rowIds(await mountPage())
    expect(ids).toContain('app.quit')
    expect(ids).toContain('nav.issues')
  })
})
