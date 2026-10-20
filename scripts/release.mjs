// Starts a desktop release: sets the version in every file, turns the
// "Unreleased" notes in CHANGELOG.md into the version's, commits and tags.
//   pnpm release 0.2.0
// It does not push. Pushing the tag starts the release workflow
// (.github/workflows/release.yml), which publishes a draft.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { bumpError, versionsIn, withVersion } from './release/versions.mjs'
import { unreleased, withRelease } from './release/changelog.mjs'

const FILES = {
  packageJson: 'package.json',
  cargoToml: 'src-tauri/Cargo.toml',
  cargoLock: 'src-tauri/Cargo.lock',
  tauriConf: 'src-tauri/tauri.conf.json',
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const fail = (message) => {
  console.error(message)
  process.exit(1)
}

const next = process.argv[2]
if (!next) fail('Usage: pnpm release <version>, e.g. pnpm release 0.2.0')
if (git('status', '--porcelain')) fail('Commit or stash your changes first.')

const texts = Object.fromEntries(
  Object.entries(FILES).map(([key, file]) => [key, fs.readFileSync(file, 'utf8')]),
)
const versions = Object.values(versionsIn(texts))
if (new Set(versions).size !== 1) fail(`The files disagree on the version: ${versions.join(', ')}`)
const error = bumpError(versions[0], next)
if (error) fail(error)

const CHANGELOG = 'CHANGELOG.md'
const changelog = fs.readFileSync(CHANGELOG, 'utf8')
if (!unreleased(changelog))
  fail(`${CHANGELOG} has nothing under "## Unreleased": write what changed for the users first.`)

const written = withVersion(texts, next)
for (const [key, file] of Object.entries(FILES)) fs.writeFileSync(file, written[key])
const today = new Date().toISOString().slice(0, 10)
fs.writeFileSync(CHANGELOG, withRelease(changelog, next, today))
git('add', ...Object.values(FILES), CHANGELOG)
git('commit', '-m', `chore(release): v${next}`)
git('tag', `v${next}`)
console.log(`Tagged v${next}. To build and publish the draft: git push origin main v${next}`)
