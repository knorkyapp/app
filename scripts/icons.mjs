// Builds every app icon from the two logo sources in src/assets/logo/:
//   logo.svg        the logo, for 48 px and up
//   logo-small.svg  a simpler drawing on a 16 px grid, for 16, 24 and 32 px,
//                   where the logo's detail would blur
// into
//   public/favicon.svg, favicon.ico, apple-touch-icon.png   (the web app)
//   src-tauri/icons/*                                       (the desktop app)
// Run `pnpm icons` after changing either, and commit what it writes.
//
// The logo is tall, so the icons use a square cut of it: the same drawing with
// a square viewBox around it. PNGs are drawn by the local Chrome through
// playwright-core; the desktop set by `tauri icon`, then its small sizes are
// swapped for the small drawing.
import { execSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const at = (...p) => join(root, ...p)

const TALL_VIEWBOX = /viewBox="44 58 152 268" width="608" height="1072"/
// Centred on the drawing (its outlines reach x 49.5–190.5, y 67–320.5) with a
// little room around it.
const SQUARE = 'viewBox="-10 64 260 260" width="1024" height="1024"'

const logo = readFileSync(at('src/assets/logo/logo.svg'), 'utf8')
if (!TALL_VIEWBOX.test(logo)) {
  throw new Error('logo.svg has a new viewBox: update TALL_VIEWBOX and SQUARE in scripts/icons.mjs')
}
const square = logo.replace(TALL_VIEWBOX, SQUARE)
const small = readFileSync(at('src/assets/logo/logo-small.svg'), 'utf8')
/** The drawing for an icon of `size` px. */
const drawingFor = (size) => (size <= 32 ? small : square)

mkdirSync(at('public'), { recursive: true })
// a browser tab shows the SVG favicon at 16–32 px
writeFileSync(at('public/favicon.svg'), small)

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()

/** The icon as a PNG, `size` px, `inset` px of `background` around it. */
async function png(size, { inset = 0, background = 'transparent' } = {}) {
  const art = size - 2 * inset
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(
    `<style>html,body{margin:0;background:${background}}` +
      `svg{display:block;margin:${inset}px;width:${art}px;height:${art}px}</style>` +
      drawingFor(art),
  )
  return page.screenshot({ omitBackground: background === 'transparent' })
}

/** An .ico holding PNG images (every browser and Windows since Vista read these). */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length)
  head.writeUInt16LE(1, 2) // type: icon
  head.writeUInt16LE(images.length, 4)
  let offset = head.length
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i
    head.writeUInt8(size >= 256 ? 0 : size, e)
    head.writeUInt8(size >= 256 ? 0 : size, e + 1)
    head.writeUInt16LE(1, e + 4) // colour planes
    head.writeUInt16LE(32, e + 6) // bits per pixel
    head.writeUInt32LE(data.length, e + 8)
    head.writeUInt32LE(offset, e + 12)
    offset += data.length
  })
  return Buffer.concat([head, ...images.map((i) => i.data)])
}

const images = async (sizes) => {
  const out = []
  for (const size of sizes) out.push({ size, data: await png(size) })
  return out
}

writeFileSync(at('public/favicon.ico'), ico(await images([16, 32, 48])))
// iOS fills a transparent icon with black and rounds the corners itself
writeFileSync(
  at('public/apple-touch-icon.png'),
  await png(180, { inset: 14, background: '#ffffff' }),
)

// The desktop set, written over src-tauri/icons. `tauri icon` also writes
// Android and iOS sets; the app has no mobile build, so they are dropped.
const source = at('src-tauri/icons/app-icon.svg')
writeFileSync(source, square)
execSync(`pnpm tauri icon "${source}"`, { cwd: root, stdio: 'inherit' })
rmSync(source)
for (const dir of ['android', 'ios'])
  rmSync(at('src-tauri/icons', dir), { recursive: true, force: true })
// `tauri icon` draws every size from one source; the small ones get the small
// drawing (Windows shows the .ico's 16–32 px images in the title bar and taskbar)
writeFileSync(at('src-tauri/icons/32x32.png'), await png(32))
writeFileSync(at('src-tauri/icons/icon.ico'), ico(await images([16, 24, 32, 48, 64, 256])))
await browser.close()
