// CI: prints one version's release notes from CHANGELOG.md, for the GitHub
// release's text. Fails when there are none, so no release goes out blank.
//   node scripts/release/notes.mjs v0.2.0
import fs from 'node:fs'
import { notesFor } from './changelog.mjs'

const version = (process.argv[2] ?? '').replace(/^v/, '')
const notes = notesFor(fs.readFileSync('CHANGELOG.md', 'utf8'), version)
if (!notes) {
  console.error(`CHANGELOG.md has no notes for ${version}`)
  process.exit(1)
}
process.stdout.write(notes + '\n')
