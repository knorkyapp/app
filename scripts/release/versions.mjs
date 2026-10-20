// The app's version lives in four files; a release changes all of them at
// once, and CI refuses a tag that does not match them. Pure functions over the
// files' text, so the formatting of everything else stays as it is.

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/
const JSON_VERSION = /("version":\s*")([^"]+)(")/
const CARGO_VERSION = /^(\[package\]\r?\nname = "[^"]+"\r?\nversion = ")([^"]+)(")/m
const LOCK_VERSION = /^(name = "app"\r?\nversion = ")([^"]+)(")/m

const read = (text, re) => text.match(re)?.[2] ?? null
const write = (text, re, version) => text.replace(re, `$1${version}$3`)

export function versionsIn({ packageJson, cargoToml, cargoLock, tauriConf }) {
  return {
    packageJson: read(packageJson, JSON_VERSION),
    cargoToml: read(cargoToml, CARGO_VERSION),
    cargoLock: read(cargoLock, LOCK_VERSION),
    tauriConf: read(tauriConf, JSON_VERSION),
  }
}

export function withVersion({ packageJson, cargoToml, cargoLock, tauriConf }, version) {
  return {
    packageJson: write(packageJson, JSON_VERSION, version),
    cargoToml: write(cargoToml, CARGO_VERSION, version),
    cargoLock: write(cargoLock, LOCK_VERSION, version),
    tauriConf: write(tauriConf, JSON_VERSION, version),
  }
}

/** Why `next` cannot follow `current`, or null when it can. */
export function bumpError(current, next) {
  const n = SEMVER.exec(next)
  if (!n) return `"${next}" is not a version like x.y.z`
  const c = SEMVER.exec(current)
  if (!c) return `the current version "${current}" is not like x.y.z`
  for (let i = 1; i <= 3; i++) {
    if (Number(n[i]) > Number(c[i])) return null
    if (Number(n[i]) < Number(c[i])) break
  }
  return `${next} is not newer than ${current}`
}

/** Why `tag` does not match the files' versions, or null when it does. */
export function tagError(tag, versions) {
  if (!tag.startsWith('v')) return `the tag "${tag}" does not start with v`
  const version = tag.slice(1)
  const wrong = Object.entries(versions).filter(([, v]) => v !== version)
  if (wrong.length === 0) return null
  return `the tag says ${version}, but ${wrong.map(([file, v]) => `${file} says ${v}`).join(', ')}`
}
