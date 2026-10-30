// Warns when the built installer or app is bigger than it should be
// (limits in sizes.mjs). Run after `pnpm tauri build`, and in the release workflow:
//   node scripts/release/check-sizes.mjs
import fs from 'node:fs'
import path from 'node:path'
import { sizeWarnings } from './sizes.mjs'

const RELEASE = 'src-tauri/target/release'
const NSIS = path.join(RELEASE, 'bundle/nsis')

const sizeOf = (file) => (file && fs.existsSync(file) ? fs.statSync(file).size : null)
const installer = fs.existsSync(NSIS)
  ? fs.readdirSync(NSIS).find((f) => f.endsWith('-setup.exe'))
  : undefined

const warnings = sizeWarnings({
  installer: sizeOf(installer && path.join(NSIS, installer)),
  app: sizeOf(path.join(RELEASE, 'app.exe')),
})
// in GitHub Actions, a warning shows on the run's summary page
const prefix = process.env.GITHUB_ACTIONS ? '::warning title=Download size::' : 'Warning: '
for (const w of warnings) console.log(prefix + w)
if (!warnings.length) console.log('Installer and app are within their size limits.')
