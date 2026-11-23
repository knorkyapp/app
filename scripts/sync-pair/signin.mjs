// Signs one app in as the test user and switches sync on.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { waitFor } from './launch.mjs'

const t = (id) => `[data-test="${id}"]`

/** Logto's sign-in page: username, then password (one page or two). */
export async function loginAtLogto(env, page) {
  await page.waitForSelector('input[name="identifier"]', { timeout: 30_000 })
  await page.fill('input[name="identifier"]', env.username)
  const password = page.locator('input[name="password"]')
  if (!(await password.isVisible())) {
    await page.locator('button[type="submit"]').click()
    await password.waitFor({ timeout: 15_000 })
  }
  await password.fill(env.password)
  await page.locator('button[type="submit"]').click()
}

async function openAccountPage(env, page) {
  // Through the app's own router: no reload, and no dependence on menus.
  await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__, null, {
    timeout: 60_000,
  })
  await page.evaluate(
    (path) => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(path),
    '/settings/account',
  )
  await page.waitForSelector(t('account-status'), { timeout: 30_000 })
}

/**
 * After the sign-in: answer the first-run question if it is asked, and turn
 * sync on if it is still off. Done once the status line shows sync running.
 */
async function finishSetup(page) {
  // The sync controls have their own settings page.
  await page.evaluate(
    (path) => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(path),
    '/settings/sync',
  )
  await waitFor(
    'sync to be switched on',
    async () => {
      const dialog = page.locator(t('firstrun-dialog'))
      if (await dialog.isVisible()) {
        // A fresh test profile has no data of its own worth keeping, so
        // either answer is fine; upload is the one that never deletes.
        const upload = page.locator(t('firstrun-upload'))
        if (await upload.isVisible()) await upload.click()
        const confirm = page.locator(t('firstrun-confirm'))
        if (await confirm.isVisible()) await confirm.click()
        return false
      }
      const turnOn = page.locator(t('sync-turn-on'))
      if (await turnOn.isVisible()) {
        if (await turnOn.isEnabled()) await turnOn.click()
        return false
      }
      return page.locator(t('sync-resync')).isVisible()
    },
    { timeoutMs: 90_000, everyMs: 500 },
  )
}

async function isSignedIn(page) {
  return (
    (await page.locator(t('sync-sign-out')).isVisible()) ||
    (await page.locator(t('firstrun-dialog')).isVisible())
  )
}

export async function signIn(env, which, page, browserContext) {
  await openAccountPage(env, page)
  if (!(await isSignedIn(page))) {
    console.log(`Signing in the ${which} app…`)
    rmSync(env.authUrlFile, { force: true })
    // Every page load from the click on: Logto may answer with its form, or
    // (still holding a session from an earlier run) send the web app straight
    // back faster than any "has it left yet?" check would notice.
    let returned = false
    const onNavigate = (frame) => {
      if (frame === page.mainFrame() && frame.url().includes('/auth/callback')) returned = true
    }
    page.on('framenavigated', onNavigate)
    // A signed-out web app opens with its welcome dialog over the page; its
    // own "Sign in" starts the same sign-in.
    const welcomeSignIn = page.locator(t('demo-welcome-sign-in'))
    if (await welcomeSignIn.isVisible()) await welcomeSignIn.click()
    else await page.locator(t('sync-sign-in')).click()
    if (which === 'web') {
      const onForm = await waitFor('Logto or the way back', async () => {
        if (returned) return 'back'
        return (await page.locator('input[name="identifier"]').isVisible()) ? 'form' : null
      })
      if (onForm === 'form') await loginAtLogto(env, page)
      await waitFor(
        'the web sign-in to finish',
        async () =>
          returned && page.url().startsWith(env.webUrl) && !page.url().includes('/auth/callback'),
      )
      page.off('framenavigated', onNavigate)
      await openAccountPage(env, page)
    } else {
      // The desktop app writes its sign-in address instead of opening the
      // system browser (a debug-only hook); Chrome finishes the sign-in and
      // returns to the app's loopback listener.
      const url = await waitFor('the desktop sign-in address', () =>
        existsSync(env.authUrlFile) ? readFileSync(env.authUrlFile, 'utf8').trim() : null,
      )
      const tab = await browserContext.newPage()
      await tab.goto(url)
      // Logto may still have the web app's session and skip the form.
      if (!tab.url().startsWith('http://127.0.0.1')) {
        const onForm = await tab
          .waitForSelector('input[name="identifier"]', { timeout: 10_000 })
          .then(() => true)
          .catch(() => false)
        if (onForm) await loginAtLogto(env, tab)
      }
      await waitFor('the desktop to finish signing in', () => isSignedIn(page), {
        timeoutMs: 60_000,
      })
      await tab.close()
    }
  }
  await finishSetup(page)
  console.log(`The ${which} app is signed in and syncing.`)
}
