#!/usr/bin/env node
// Renames the app.
//
//   node scripts/rename-app.mjs <NewName> [--slug <new-slug>] [--domain <new-domain>] [--dry-run]
//
// The name lives in src/config/app-identity.json. The frontend
// (src/config/app.ts), index.html's <title> (vite.config.ts) and the Rust side
// (src-tauri/build.rs -> src-tauri/src/identity.rs) all read it from there, so
// the code needs no edits. What cannot read it is changed here as text:
// tauri.conf.json (guarded by a Rust test), package.json, docker-compose.yml,
// the Postgres init script, the Railway files, the e2e script, and the docs.
//
// `--slug` defaults to the new name, lowercased. `--domain` replaces the old
// `<slug>.com` addresses; without it they are left alone and listed.
//
// Changing the slug changes stored names: the data folder (bundle
// identifier), the credential-store entry, every settings key, the database
// file, and the compose project and its Postgres user/database. Existing
// installs and the local compose volume then start fresh; nothing is moved
// or deleted. Brand-free names (sync headers, trigger names, the sync-api
// crate) are not affected.

import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const IDENTITY = 'src/config/app-identity.json'
const SELF = 'scripts/rename-app.mjs'

function parseArgs(argv) {
  const args = { name: null, slug: null, domain: null, dryRun: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') args.dryRun = true
    else if (a === '--slug') args.slug = argv[++i]
    else if (a === '--domain') args.domain = argv[++i]
    else if (!a.startsWith('--') && !args.name) args.name = a
    else throw new Error(`unknown argument: ${a}`)
  }
  if (!args.name)
    throw new Error(
      'usage: node scripts/rename-app.mjs <NewName> [--slug s] [--domain d] [--dry-run]',
    )
  args.slug ??= args.name.toLowerCase()
  if (!/^[a-z][a-z0-9-]*$/.test(args.slug))
    throw new Error(`slug must match [a-z][a-z0-9-]*: ${args.slug}`)
  return args
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// Not preceded by a letter, so a longer word that merely ends in the name is
// left alone.
const word = (s) => new RegExp(`(?<![A-Za-zÄÖÜäöüß])${escape(s)}`, 'g')

function main() {
  const args = parseArgs(process.argv.slice(2))
  const current = JSON.parse(readFileSync(IDENTITY, 'utf8'))
  const from = { name: current.name, slug: current.slug }
  const to = { name: args.name, slug: args.slug }
  if (from.name === to.name && from.slug === to.slug) throw new Error('that is already the name')

  const oldDomain = `${from.slug}.com`
  const rules = [
    ...(args.domain ? [[word(oldDomain), args.domain]] : []),
    [word(from.slug.toUpperCase().replace(/-/g, '_')), to.slug.toUpperCase().replace(/-/g, '_')],
    [word(from.name), to.name],
    [word(from.slug), to.slug],
  ]
  // Without --domain, keep `<slug>.com` intact through the slug rule.
  const HOLD = '\u0000domain\u0000'

  const files = execSync('git ls-files', { encoding: 'utf8' }).split('\n').filter(Boolean)
  const touched = []
  const domainLeft = []
  for (const f of files) {
    if (f === SELF || f === IDENTITY) continue
    let buf
    try {
      buf = readFileSync(f)
    } catch {
      continue
    }
    if (buf.includes(0)) continue
    const before = buf.toString('utf8')
    let s = args.domain ? before : before.replace(word(oldDomain), HOLD)
    for (const [re, value] of rules) s = s.replace(re, () => value)
    if (!args.domain && s.includes(HOLD)) {
      domainLeft.push(f)
      s = s.split(HOLD).join(oldDomain)
    }
    if (s !== before) {
      touched.push(f)
      if (!args.dryRun) writeFileSync(f, s)
    }
  }
  if (!args.dryRun)
    writeFileSync(
      IDENTITY,
      JSON.stringify({ ...current, name: to.name, slug: to.slug }, null, 2) + '\n',
    )

  console.log(
    `${args.dryRun ? 'Would rename' : 'Renamed'} ${from.name}/${from.slug} -> ${to.name}/${to.slug}`,
  )
  console.log(`${IDENTITY} plus ${touched.length} files:`)
  for (const f of touched) console.log(`  ${f}`)
  if (domainLeft.length) {
    console.log(`\n${oldDomain} left unchanged (pass --domain) in:`)
    for (const f of domainLeft) console.log(`  ${f}`)
  }
  if (from.slug !== to.slug) {
    console.log(
      `\nThe slug changed: installs start with a fresh data folder, credentials and settings.` +
        `\nLocal stack: set POSTGRES_USER=${to.slug} in .env; \`docker compose up -d\` then starts a new, empty volume.`,
    )
  }
}

main()
