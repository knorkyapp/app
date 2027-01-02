// Builds every app icon from the logo, src/assets/logo/logo.svg (square, and
// plain enough to read at 16 px)
// into
//   public/favicon.svg, favicon.ico, apple-touch-icon.png   (the web app)
//   src/assets/pwa/*.png                                  (the installed web app)
//   src-tauri/icons/*                                       (the desktop app)
// Run `pnpm icons` after changing it (`--web`: without the desktop set), and commit what it writes. The Claude
// Code plugin, in its own repository, uses src-tauri/icons/icon.png.
//
// PNGs are drawn by the local Chrome through playwright-core; the desktop set
// by `tauri icon`, then its small sizes by Chrome as well, which draws them
// sharper.
import { execSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const at = (...p) => join(root, ...p)

const logo = readFileSync(at('src/assets/logo/logo.svg'), 'utf8')
const viewBox = /viewBox="([\d.\s-]+)"/.exec(logo)?.[1].trim().split(/\s+/).map(Number)
if (!viewBox || viewBox[2] !== viewBox[3]) {
  throw new Error('logo.svg must be square: every icon is drawn from it as it is')
}
// `tauri icon` wants a large source; the drawing is the same at any size
const large = logo.replace(/width="[\d.]+" height="[\d.]+"/, 'width="1024" height="1024"')

mkdirSync(at('public'), { recursive: true })
writeFileSync(at('public/favicon.svg'), logo)

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()

/** The icon as a PNG, `size` px, `inset` px of `background` around it. */
async function png(size, { inset = 0, background = 'transparent' } = {}) {
  const art = size - 2 * inset
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(
    `<style>html,body{margin:0;background:${background}}` +
      `svg{display:block;margin:${inset}px;width:${art}px;height:${art}px}</style>` +
      logo,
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
  await png(180, { inset: 8, background: '#ffffff' }),
)

// The installed web app's icons (src/pwa/buildFiles.ts). A phone cuts the
// maskable one into its own shape, down to a circle of 80 % of its width: the
// logo's circle fills just that, on its own colour.
mkdirSync(at('src/assets/pwa'), { recursive: true })
writeFileSync(at('src/assets/pwa/icon-192.png'), await png(192))
writeFileSync(at('src/assets/pwa/icon-512.png'), await png(512))
writeFileSync(
  at('src/assets/pwa/icon-maskable-512.png'),
  await png(512, { inset: 51, background: '#3fe6c0' }),
)

if (process.argv.includes('--web')) {
  await browser.close()
  process.exit()
}

// The desktop set, written over src-tauri/icons. `tauri icon` also writes
// Android and iOS sets; the app has no mobile build, so they are dropped.
const source = at('src-tauri/icons/app-icon.svg')
writeFileSync(source, large)
execSync(`pnpm tauri icon "${source}"`, { cwd: root, stdio: 'inherit' })
rmSync(source)
for (const dir of ['android', 'ios'])
  rmSync(at('src-tauri/icons', dir), { recursive: true, force: true })
// Chrome draws the small sizes sharper than `tauri icon` (Windows shows the
// .ico's 16–32 px images in the title bar and taskbar)
writeFileSync(at('src-tauri/icons/32x32.png'), await png(32))
writeFileSync(at('src-tauri/icons/icon.ico'), ico(await images([16, 24, 32, 48, 64, 256])))
await browser.close()
