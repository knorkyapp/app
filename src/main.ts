import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter } from 'vue-router'
import { routes } from 'vue-router/auto-routes'
import { i18n } from './i18n'
import { installPanelGuard } from './router/panelGuard'
import { installOverlayGuard } from './router/overlayHistory'
import { installSettingsBackground } from './router/settingsModal'
import { installViewTransitions } from './router/viewTransition'
import { appHistory } from './router/history'
import { REDIRECTS } from './router/redirects'
import App from './App.vue'
import { getRepository, isTauri } from './storage'
import { hasStoredSession } from './sync/web/webStorage'
import { reportUncaughtErrors, reportVueErrors } from './telemetry/errorReports'
import { installContextMenuRule } from './utils/contextMenu'
import './styles/iosevka.css'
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
  installSettingsBackground(router) // the page the settings modal shows over
  installViewTransitions(router) // a note's card grows into its page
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
  // A dev build keeps the menu: it holds the developer tools' Inspect.
  if (isTauri() && import.meta.env.PROD) installContextMenuRule()
  const app = createApp(App).use(createPinia()).use(router).use(i18n)
  // Signed in on the web, opening the database takes longer than anything else
  // here, and most of it in a worker: begun before the app is drawn, both
  // run at once. Whoever needs it waits for this same opening, and hears of
  // its failure there.
  if (!isTauri() && hasStoredSession()) {
    await Promise.all([import('./storage/webAdapter'), import('./sync/web/webDatabase')]).catch(
      () => undefined,
    )
    getRepository().catch(() => undefined)
    // its code is there: one turn of the event loop and the worker is starting
    await new Promise((resolve) => setTimeout(resolve))
  }
  reportVueErrors(app)
  app.mount('#app')
  // Signed in on the web, the app's files are kept, so that it opens without a
  // connection too. After the app is drawn: it downloads all of them.
  if (import.meta.env.PROD && !isTauri() && hasStoredSession()) {
    const { registerServiceWorker } = await import('./platform/serviceWorker')
    void registerServiceWorker()
  }
  // Dev server only: `__seedDemo()` in the console, or `?seed` in the address,
  // fills the app with sample data.
  if (import.meta.env.DEV) {
    const { installDemoSeed, seedFromUrl } = await import('./dev/installDemoSeed')
    installDemoSeed()
    await seedFromUrl()
  }
}

void start()
