// CI: refuses to build a release whose tag does not match the version files.
//   node scripts/release/check-tag.mjs v0.2.0
import fs from 'node:fs'
import { tagError, versionsIn } from './versions.mjs'

const texts = {
  packageJson: fs.readFileSync('package.json', 'utf8'),
  cargoToml: fs.readFileSync('src-tauri/Cargo.toml', 'utf8'),
  cargoLock: fs.readFileSync('src-tauri/Cargo.lock', 'utf8'),
  tauriConf: fs.readFileSync('src-tauri/tauri.conf.json', 'utf8'),
}
const error = tagError(process.argv[2] ?? '', versionsIn(texts))
if (error) {
  console.error(error)
  process.exit(1)
}
