// Warns when the built installer or app is bigger than it should be
// (limits in sizes.mjs). Run after `pnpm tauri build`, and in the release workflow:
//   node scripts/release/check-sizes.mjs
import fs from 'node:fs'
import path from 'node:path'
import { LIMITS, LINUX_LIMITS, sizeWarnings } from './sizes.mjs'

const RELEASE = 'src-tauri/target/release'
const onLinux = process.platform === 'linux'
const binary = onLinux
  ? JSON.parse(fs.readFileSync('src-tauri/tauri.linux.conf.json', 'utf8')).mainBinaryName
  : 'app.exe'
const BUNDLE = path.join(RELEASE, onLinux ? 'bundle/appimage' : 'bundle/nsis')
const SUFFIX = onLinux ? '.AppImage' : '-setup.exe'

const sizeOf = (file) => (file && fs.existsSync(file) ? fs.statSync(file).size : null)
const installer = fs.existsSync(BUNDLE)
  ? fs.readdirSync(BUNDLE).find((f) => f.endsWith(SUFFIX))
  : undefined

const warnings = sizeWarnings(
  {
    installer: sizeOf(installer && path.join(BUNDLE, installer)),
    app: sizeOf(path.join(RELEASE, binary)),
  },
  onLinux ? LINUX_LIMITS : LIMITS,
)
// in GitHub Actions, a warning shows on the run's summary page
const prefix = process.env.GITHUB_ACTIONS ? '::warning title=Download size::' : 'Warning: '
for (const w of warnings) console.log(prefix + w)
if (!warnings.length) console.log('Installer and app are within their size limits.')
