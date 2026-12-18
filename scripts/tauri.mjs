// `pnpm tauri …`: the Tauri CLI, except that `dev` runs under a profile of
// its own. A profile moves the data folder, settings file and WebView2 data
// (another bundle identifier) and the sign-in (`<SLUG>_PROFILE`, see
// `keyring_service` in src-tauri/src/identity.rs) away from the installed
// app, so a dev build never writes to the same database as the app in use.
//
// The profile is `dev`, or the one `<SLUG>_PROFILE` already names (the sync
// tests' `synctest`). Every other command passes through unchanged.

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

export const DEV_PROFILE = 'dev'

/**
 * The arguments and environment for one CLI run. For `dev`, the profile's
 * identifier goes first, so a `--config` given on the command line still
 * overrides it.
 */
export function withDevProfile(args, env, { identifier, slug }) {
  if (args[0] !== 'dev') return { args, env }
  const profileVar = `${slug.toUpperCase()}_PROFILE`
  const profile = env[profileVar]?.trim() || DEV_PROFILE
  return {
    args: [
      'dev',
      '--config',
      JSON.stringify({ identifier: `${identifier}.${profile}` }),
      ...args.slice(1),
    ],
    env: { ...env, [profileVar]: profile },
  }
}

function main() {
  const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
  const { identifier } = read('../src-tauri/tauri.conf.json')
  const { slug } = read('../src/config/app-identity.json')
  const run = withDevProfile(process.argv.slice(2), process.env, { identifier, slug })
  const cli = createRequire(import.meta.url).resolve('@tauri-apps/cli/tauri.js')
  const result = spawnSync(process.execPath, [cli, ...run.args], { stdio: 'inherit', env: run.env })
  process.exit(result.status ?? 1)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
