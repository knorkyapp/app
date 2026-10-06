// Runs the desktop app and the web app side by side, signed in to the local
// sync stack as one test user, and measures how long a timer change takes to
// show on the other side. See README.md in this folder.
//
//   node scripts/sync-pair/run.mjs            measure, then close both apps
//   node scripts/sync-pair/run.mjs --keep     leave both open to test by hand
import { mkdirSync, appendFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { loadEnv } from './env.mjs'
import { prepareLogto } from './logto.mjs'
import {
  assertNoDevAppRunning,
  attachDesktop,
  startDesktop,
  startWeb,
  startWebServer,
  stopProcess,
} from './launch.mjs'
import { signIn } from './signin.mjs'
import { measureTimerSync } from './measure.mjs'

const args = new Set(process.argv.slice(2))
const env = loadEnv()
const { workDir } = env

const logTo = (name) => (text) => appendFileSync(join(workDir, name), text)

async function main() {
  mkdirSync(workDir, { recursive: true })
  rmSync(env.authUrlFile, { force: true })
  rmSync(join(workDir, 'desktop.log'), { force: true })
  rmSync(join(workDir, 'web.log'), { force: true })

  assertNoDevAppRunning(env)
  console.log('Preparing Logto (test app and user)…')
  const { desktopClientId, webClientId } = await prepareLogto(env)

  console.log(`Starting the desktop test app (logs in ${workDir})…`)
  const desktopProcess = startDesktop(env, desktopClientId, logTo('desktop.log'))
  const webServer = startWebServer(env, webClientId, logTo('web.log'))
  let web = null
  let desktop = null
  try {
    desktop = await attachDesktop(env, desktopProcess)
    console.log('Desktop is up. Starting the web app in Chrome…')
    web = await startWeb(env)

    await signIn(env, 'web', web.page, web.context)
    await signIn(env, 'desktop', desktop.page, web.context)
    console.log('Both apps are signed in as', env.username)

    if (!args.has('--no-measure')) await measureTimerSync(env, web.page, desktop.page)

    if (args.has('--keep')) {
      console.log('Both apps stay open. Press Ctrl+C to close them.')
      await new Promise(() => {})
    }
  } catch (e) {
    // What each app showed when it went wrong, next to the desktop log.
    for (const [name, page] of [
      ['web', web?.page],
      ['desktop', desktop?.page],
    ]) {
      const path = join(workDir, `failure-${name}.png`)
      if (page)
        await page.screenshot({ path }).then(
          () => console.error(`Screenshot: ${path}`),
          () => {},
        )
    }
    throw e
  } finally {
    await web?.context.close().catch(() => {})
    await desktop?.browser.close().catch(() => {})
    stopProcess(desktopProcess)
    stopProcess(webServer)
  }
}

main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
