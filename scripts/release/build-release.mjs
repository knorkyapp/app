// The release build: `pnpm build`, and the source maps sent to PostHog
// (see sourcemaps.mjs). The desktop release runs it as Tauri's
// beforeBuildCommand (src-tauri/tauri.release.conf.json), the web app's
// Dockerfile runs it on every deploy.
//   pnpm build:release
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { leftovers, uploadPlan } from './sourcemaps.mjs'

const DIST = 'dist'
const identity = JSON.parse(fs.readFileSync('src/config/app-identity.json', 'utf8'))
const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'))

// in GitHub Actions, a warning shows on the run's summary page
const warn = (text) =>
  console.log((process.env.GITHUB_ACTIONS ? '::warning title=Source maps::' : 'Warning: ') + text)

function pnpm(args, env = process.env) {
  // The pnpm that runs this script, through Node: on Windows `pnpm` is a .cmd
  // file, which only a shell runs, and a shell would split the arguments again.
  const self = process.env.npm_execpath
  const run = /\.c?js$/.test(self ?? '')
    ? spawnSync(process.execPath, [self, ...args], { stdio: 'inherit', env })
    : spawnSync('pnpm', args, { stdio: 'inherit', env, shell: process.platform === 'win32' })
  return run.status === 0
}

function filesIn(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).flatMap((entry) => {
    if (!entry.isFile()) return []
    const file = path.join(entry.parentPath, entry.name)
    const text = /\.(m?js|css)$/.test(entry.name) ? fs.readFileSync(file, 'utf8') : undefined
    return [{ path: file.split(path.sep).join('/'), text }]
  })
}

const plan = uploadPlan(process.env, { name: identity.slug, version, dir: DIST })
if (!plan) warn('No POSTHOG_CLI_API_KEY: built without source maps, none uploaded to PostHog.')

if (!pnpm(['build'], { ...process.env, SOURCE_MAPS: plan ? 'hidden' : '' })) process.exit(1)

if (plan) {
  // A PostHog outage costs readable error reports, not the release.
  const sent = plan.steps.every((step) => pnpm(step))
  if (sent) console.log(`Source maps of ${identity.slug} ${version} uploaded to PostHog.`)
  else warn('Uploading the source maps to PostHog failed; error reports show the minified code.')
}

// Whatever happened above: no map leaves this build.
for (const file of filesIn(DIST)) if (file.path.endsWith('.map')) fs.rmSync(file.path)
const left = leftovers(filesIn(DIST))
if (left.length) {
  console.error(`Still naming a source map:\n  ${left.join('\n  ')}`)
  process.exit(1)
}
