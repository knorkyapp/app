// Starts the two apps a sync-pair run drives: a test copy of the desktop app
// (its own data folder, credential entry and port) and the web app in Chrome.
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function waitFor(what, check, { timeoutMs = 60_000, everyMs = 250 } = {}) {
  const until = Date.now() + timeoutMs
  let lastError = null
  while (Date.now() < until) {
    try {
      const value = await check()
      if (value) return value
    } catch (e) {
      if (e.fatal) throw e
      lastError = e
    }
    await sleep(everyMs)
  }
  throw new Error(`timed out waiting for ${what}${lastError ? `: ${lastError.message}` : ''}`)
}

/** Environment an app and its Vite server start with. */
function appEnv(env, clientId) {
  const upper = env.slug.toUpperCase()
  return {
    ...process.env,
    [`VITE_${upper}_LOGIN_URL`]: `${env.logtoUrl}/oidc`,
    [`VITE_${upper}_CLIENT_ID`]: clientId,
    [`VITE_${upper}_API_URL`]: env.apiUrl,
    [`${upper}_PROFILE`]: env.profile,
    [`${upper}_AUTH_URL_FILE`]: env.authUrlFile,
    // Lets Playwright attach to the desktop app's WebView2 over CDP.
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${env.desktopCdpPort}`,
  }
}

/**
 * `tauri dev` with a config override: another identifier moves the data
 * folder, settings file and WebView2 profile away from the developer's own
 * dev app, and another port keeps clear of a dev server already on 1420.
 */
export function startDesktop(env, clientId, log) {
  mkdirSync(env.workDir, { recursive: true })
  const configPath = join(env.workDir, 'tauri.override.json')
  writeFileSync(
    configPath,
    JSON.stringify({
      identifier: `${env.identifier}.${env.profile}`,
      build: {
        devUrl: env.desktopUrl,
        beforeDevCommand: `pnpm exec vite --port ${env.desktopPort} --strictPort`,
      },
    }),
  )
  // One command string: `pnpm` is a .cmd shim on Windows, which needs a shell.
  const child = spawn(`pnpm tauri dev --config "${configPath}"`, {
    cwd: env.repoRoot,
    env: appEnv(env, clientId),
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', (d) => log(d.toString()))
  child.stderr.on('data', (d) => log(d.toString()))
  return child
}

/**
 * The test copy builds into the same `target/debug` as the developer's own
 * dev app — a separate build folder would cost several GB — so a dev app
 * still running keeps `app.exe` locked and the build fails. Windows only:
 * elsewhere a running binary can be replaced.
 */
export function assertNoDevAppRunning(env) {
  if (process.platform !== 'win32') return
  const exe = join(env.repoRoot, 'src-tauri', 'target', 'debug', 'app.exe')
  const running = execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `(Get-Process app -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe}' }).Id`,
    ],
    { encoding: 'utf8' },
  ).trim()
  if (running) {
    throw new Error(
      `Your dev desktop app is running (${exe}, pid ${running}). Close it first: the test copy builds into the same folder.`,
    )
  }
}

/** Kills the whole process tree: `tauri dev` leaves Vite and the app behind otherwise. */
export function stopProcess(child) {
  if (!child || child.exitCode !== null) return
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    } catch {
      // already gone
    }
  } else {
    child.kill('SIGTERM')
  }
}

export async function attachDesktop(env, child) {
  const browser = await waitFor(
    'the desktop app (the first build can take several minutes)',
    () => {
      if (child.exitCode !== null) {
        throw Object.assign(
          new Error(`the desktop app exited (code ${child.exitCode}); see desktop.log`),
          { fatal: true },
        )
      }
      return chromium.connectOverCDP(`http://127.0.0.1:${env.desktopCdpPort}`)
    },
    { timeoutMs: 15 * 60_000, everyMs: 2000 },
  )
  const page = await waitFor('the desktop window', () =>
    browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => p.url().startsWith(env.desktopUrl)),
  )
  return { browser, page }
}

/**
 * The web app's own Vite server: it is built with the web application's
 * client id, the desktop's server with the desktop's.
 */
export function startWebServer(env, clientId, log) {
  const child = spawn(`pnpm exec vite --port ${env.webPort} --strictPort`, {
    cwd: env.repoRoot,
    env: appEnv(env, clientId),
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', (d) => log(d.toString()))
  child.stderr.on('data', (d) => log(d.toString()))
  return child
}

/** Chrome with its own profile: the web app's database and session stay in it. */
export async function startWeb(env) {
  const context = await chromium.launchPersistentContext(join(env.workDir, 'chrome-profile'), {
    channel: 'chrome',
    headless: env.headless,
    viewport: { width: 1280, height: 860 },
  })
  const page = context.pages()[0] ?? (await context.newPage())
  await waitFor("the web app's dev server", () => page.goto(env.webUrl).then(() => true))
  return { context, page }
}
