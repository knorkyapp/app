import { FONTS_URL } from '@/config/hosted'
import { isTauri } from '@/storage'
import DOWNLOADABLE from './downloadable-fonts.json'
import type { FontChoice } from './fonts'

/**
 * Fonts that are not built into the app. The web app serves their files
 * itself, from `/fonts/` (vite.config.ts). The desktop downloads them from the
 * hosted web app the first time someone picks one and keeps them in its cache
 * folder, so a font nobody picks costs no download and no installer size.
 */
export type DownloadableFont = keyof typeof DOWNLOADABLE

interface FaceFile {
  file: string
  weight: string
  unicodeRange: string
}

export function isDownloadable(f: FontChoice): f is FontChoice & DownloadableFont {
  return Object.hasOwn(DOWNLOADABLE, f)
}

function faceFiles(id: DownloadableFont): FaceFile[] {
  const { weights, subsets } = DOWNLOADABLE[id]
  return weights.flatMap((w) =>
    Object.entries(subsets).map(([subset, unicodeRange]) => ({
      file: `${id}-${subset}-${w}-normal.woff2`,
      weight: String(w),
      unicodeRange,
    })),
  )
}

const CACHE_DIR = 'fonts'

/** A woff2 file starts with the signature `wOF2`. */
function isWoff2(bytes: Uint8Array): boolean {
  return bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x32
}

type Fs = typeof import('@tauri-apps/plugin-fs')
type Http = typeof import('@tauri-apps/plugin-http')

/** The file's bytes: the saved copy, or downloaded and saved. */
async function desktopBytes(fs: Fs, http: Http, file: string): Promise<ArrayBuffer> {
  const path = `${CACHE_DIR}/${file}`
  const opts = { baseDir: fs.BaseDirectory.AppCache }
  if (await fs.exists(path, opts)) return new Uint8Array(await fs.readFile(path, opts)).buffer

  const res = await http.fetch(`${FONTS_URL}/${file}`)
  if (!res.ok) throw new Error(`font download failed: ${file} (${res.status})`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  // saved, a wrong file would stay the "font" for good
  if (!isWoff2(bytes)) throw new Error(`font download is not a font: ${file}`)
  await fs.mkdir(CACHE_DIR, { ...opts, recursive: true })
  await fs.writeFile(path, bytes, opts)
  return bytes.buffer
}

async function load(id: DownloadableFont): Promise<void> {
  const desktop = isTauri()
    ? await Promise.all([import('@tauri-apps/plugin-fs'), import('@tauri-apps/plugin-http')])
    : null
  const faces = await Promise.all(
    faceFiles(id).map(async ({ file, weight, unicodeRange }) => {
      const source = desktop
        ? await desktopBytes(...desktop, file)
        : `url(/fonts/${file}) format('woff2')`
      const face = new FontFace(DOWNLOADABLE[id].family, source, {
        weight,
        unicodeRange,
        display: 'swap',
      })
      return face.load()
    }),
  )
  // all or nothing: half a font would show some weights in the fallback
  for (const face of faces) document.fonts.add(face)
}

const loading = new Map<DownloadableFont, Promise<void>>()

/** Loads the font once; a failed load is forgotten, so the next call tries again. */
export function loadFont(id: DownloadableFont): Promise<void> {
  let p = loading.get(id)
  if (!p) {
    p = load(id).catch((e: unknown) => {
      loading.delete(id)
      throw e
    })
    loading.set(id, p)
  }
  return p
}

/** Tests only: forget every load. */
export function __resetFontLoader(): void {
  loading.clear()
}
