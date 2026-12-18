import identity from './app-identity.json'

/**
 * The app's name, in one place: `app-identity.json` beside this file.
 *
 * The frontend reads it here, `vite.config.ts` puts it into index.html's
 * <title>, and `src-tauri/build.rs` compiles it into the Rust side
 * (`src-tauri/src/identity.rs`). The one copy it cannot reach,
 * `src-tauri/tauri.conf.json`, is checked against it by a Rust test;
 * `scripts/rename-app.mjs` changes both, plus the docs and config files.
 *
 * Names that are stored or sent over the wire without depending on the brand
 * (sync headers, trigger names, the Super Productivity export's fields) are
 * deliberately brand-free instead, so a rename never has to touch them.
 */

/** The name people read: window title, menus, messages. */
export const APP_NAME: string = identity.name

/**
 * The lowercase name inside identifiers: every settings key, event name and
 * exported file name starts with it, and so does the build-time
 * `VITE_<SLUG>_*` configuration.
 *
 * Changing it starts every install with default settings, since the stored
 * keys are named after it — the same as the data folder, which follows the
 * bundle identifier.
 */
export const APP_SLUG: string = identity.slug

/** The public page of the newest release, where the desktop app is downloaded. */
export const RELEASES_URL = `https://github.com/${identity.releases}/releases/latest`

/** A settings key under the app's own prefix, e.g. `knorky.theme`. */
export function settingKey(name: string): string {
  return `${APP_SLUG}.${name}`
}

/** The build-time variable for `name`, e.g. `VITE_KNORKY_API_URL`. */
export function buildEnvName(name: string): string {
  return `VITE_${APP_SLUG.toUpperCase()}_${name}`
}
