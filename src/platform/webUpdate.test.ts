import { describe, it, expect, vi, afterEach } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { defineComponent } from 'vue'
import {
  BUILD_ID,
  installWebUpdate,
  isStaleChunkError,
  reloadForMissingFile,
  type UpdateEnv,
  type WebUpdate,
} from './webUpdate'

const Page = defineComponent({ render: () => null })

function makeEnv(serverId: string | null = BUILD_ID): UpdateEnv & { loads: string[] } {
  const store = new Map<string, string>()
  let clock = 1_000_000
  const loads: string[] = []
  return {
    loads,
    fetchBuildId: vi.fn(async () => serverId),
    load: (href) => loads.push(href),
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) },
    now: () => (clock += 1000),
  }
}

let update: WebUpdate | null = null
afterEach(() => {
  update?.stop()
  update = null
})

async function setup(
  env: UpdateEnv,
  settings: () => Promise<unknown> = async () => Page,
): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Page },
      { path: '/tasks', component: Page },
      { path: '/settings', component: settings as () => Promise<typeof Page> },
    ],
  })
  update = installWebUpdate(router, env)
  await router.push('/')
  return router
}

describe('isStaleChunkError', () => {
  it('knows each browser’s words for a missing code file', () => {
    for (const message of [
      'Failed to fetch dynamically imported module: https://x/assets/settings-BEs-KrlN.js',
      'error loading dynamically imported module: https://x/assets/a.js',
      'Importing a module script failed.',
      'Unable to preload CSS for /assets/a.css',
    ]) {
      expect(isStaleChunkError(new TypeError(message))).toBe(true)
    }
  })

  it('leaves other errors alone', () => {
    expect(isStaleChunkError(new Error('boom'))).toBe(false)
  })
})

describe('reloadForMissingFile', () => {
  it('reloads once, then not again right away, so a file missing for good cannot loop', () => {
    const env = makeEnv()
    expect(reloadForMissingFile('/settings', env)).toBe(true)
    expect(reloadForMissingFile('/settings', env)).toBe(false)
    expect(env.loads).toEqual(['/settings'])
  })
})

describe('installWebUpdate', () => {
  it('loads the page fresh when its code file is gone after a deploy', async () => {
    const env = makeEnv()
    const router = await setup(env, () =>
      Promise.reject(
        new TypeError('Failed to fetch dynamically imported module: settings-BEs-KrlN.js'),
      ),
    )

    await router.push('/settings').catch(() => {})

    expect(env.loads).toEqual(['/settings'])
  })

  it('does not reload for other failures', async () => {
    const env = makeEnv()
    const router = await setup(env, () => Promise.reject(new Error('boom')))

    await router.push('/settings').catch(() => {})

    expect(env.loads).toEqual([])
  })

  it('stays put while the server has this same build', async () => {
    const env = makeEnv(BUILD_ID)
    const router = await setup(env)

    expect(await update!.check()).toBe(false)
    await router.push('/tasks')

    expect(env.loads).toEqual([])
    expect(router.currentRoute.value.path).toBe('/tasks')
  })

  it('loads the new build at the next page change once the server has one', async () => {
    const env = makeEnv('newer')
    const router = await setup(env)

    expect(await update!.check()).toBe(true)
    await router.push('/tasks?x=1')

    expect(env.loads).toEqual(['/tasks?x=1'])
    expect(router.currentRoute.value.path).toBe('/') // the old app goes nowhere
  })

  it('keeps going when the server cannot be asked', async () => {
    const env = makeEnv(null)
    const router = await setup(env)

    expect(await update!.check()).toBe(false)
    await router.push('/tasks')

    expect(env.loads).toEqual([])
  })

  it('asks the server again when the tab comes back into view', async () => {
    const env = makeEnv()
    await setup(env)

    document.dispatchEvent(new Event('visibilitychange'))

    expect(env.fetchBuildId).toHaveBeenCalledTimes(1)
  })
})
