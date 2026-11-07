// A router for component tests that do not care about routes but render
// something that asks for one (useRouter, useRoute). Without it Vue warns on
// every mount that the router cannot be found.
import type { Plugin } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import type { mount } from '@vue/test-utils'

type Mount = typeof mount
type Options = { global?: { plugins?: Plugin[] } & Record<string, unknown> } & Record<
  string,
  unknown
>

/** A router in memory that matches every path to an empty page. */
export function testRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:any(.*)*', component: { render: () => null } }],
  })
}

function isRouter(plugin: unknown): boolean {
  return typeof plugin === 'object' && plugin !== null && 'currentRoute' in plugin
}

/** `mountFn` (`mount` or `mountAttached`) with a fresh `testRouter()` added,
 *  unless the test brings its own. */
export function withTestRouter(mountFn: Mount): Mount {
  return ((component: Parameters<Mount>[0], options: Options = {}) => {
    const plugins = options.global?.plugins ?? []
    const withRouter: Plugin[] = plugins.some(isRouter) ? plugins : [...plugins, testRouter()]
    return mountFn(component, { ...options, global: { ...options.global, plugins: withRouter } })
  }) as Mount
}
