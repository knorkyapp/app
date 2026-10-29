import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter } from 'vue-router'
import { routes } from 'vue-router/auto-routes'
import { i18n } from './i18n'
import { installPanelGuard } from './router/panelGuard'
import { installOverlayGuard } from './router/overlayHistory'
import { appHistory } from './router/history'
import { REDIRECTS } from './router/redirects'
import App from './App.vue'
import { isTauri } from './storage'
import { reportUncaughtErrors, reportVueErrors } from './telemetry/errorReports'
import '@fontsource/iosevka/400.css'
import '@fontsource/iosevka/500.css'
import '@fontsource/iosevka/600.css'
import '@fontsource/iosevka/700.css'
import '@fontsource/fira-code/400.css'
import '@fontsource/fira-code/500.css'
import '@fontsource/fira-code/600.css'
import '@fontsource/fira-code/700.css'
import './styles/tokens.css'
import './styles/phone.css'

// First, so an error while starting is reported too (when the person allows it).
reportUncaughtErrors()

function createAppRouter() {
  const router = createRouter({
    history: appHistory(), // the desktop keeps `#/…`, the web app uses real paths
    routes: [...routes, ...REDIRECTS],
  })
  installPanelGuard(router)
  installOverlayGuard(router) // a link followed inside a drawer replaces its Back entry
  return router
}

async function start(): Promise<void> {
  // The web app comes back from the sign-in page here: finish the sign-in
  // before anything opens the database it is about to use.
  if (!isTauri()) {
    const { handleSignInCallback } = await import('./platform/webSyncBackend')
    await handleSignInCallback()
  }
  // Only now: the router reads the address once, when it is made, and the
  // sign-in above has just moved it from the return address to the start page.
  const router = createAppRouter()
  if (!isTauri()) {
    // A sign-in or sign-out in another tab changes which database this tab
    // should be on: start over, as the signing tab does.
    const { watchSessionInOtherTabs } = await import('./sync/web/webStorage')
    watchSessionInOtherTabs(() => window.location.reload())
    // A deploy while this tab is open: load the new build at the next page
    // change, or at once when a page's code file is gone.
    if (import.meta.env.PROD) {
      const { installWebUpdate } = await import('./platform/webUpdate')
      installWebUpdate(router)
    }
  }
  const app = createApp(App).use(createPinia()).use(router).use(i18n)
  reportVueErrors(app)
  app.mount('#app')
  // Dev server only: `__seedDemo()` in the console, or `?seed` in the address,
  // fills the app with sample data.
  if (import.meta.env.DEV) {
    const { installDemoSeed, seedFromUrl } = await import('./dev/installDemoSeed')
    installDemoSeed()
    await seedFromUrl()
  }
}

void start()
