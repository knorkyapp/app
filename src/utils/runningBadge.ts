// Renders the "timer running" indicator badge (a filled colored circle with a
// white glyph) to raw RGBA, so the desktop shell can show it as the taskbar
// overlay icon and composite it onto the system-tray icon; and onto the app
// icon for the browser tab.

export interface Badge {
  rgba: number[] // length = size * size * 4
  size: number
}

export interface BadgeOptions {
  color: string // CSS color of the circle
  glyph?: 'pause' | 'none' // white symbol drawn on top (default 'pause')
  size?: number // square pixel size (default 72)
}

/**
 * Draw two centered pause bars, matching the in-app pill toggle: the badge only
 * appears while a timer runs, and the action it stands for keeps the running set
 * for a one-press resume.
 */
function drawPause(ctx: CanvasRenderingContext2D, size: number): void {
  const barW = size * 0.12
  const top = size * 0.32
  const height = size * 0.36
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(size * 0.33, top, barW, height)
  ctx.fillRect(size * 0.55, top, barW, height)
}

/** Draw the badge as a `size` square with its top-left corner at (x, y). */
function drawBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  glyph: 'pause' | 'none',
): void {
  const r = size / 2
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  ctx.arc(r, r, r, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
  if (glyph === 'pause') drawPause(ctx, size)
  ctx.restore()
}

/** A square 2D canvas, or null when there is none (e.g. jsdom). */
function canvas2d(
  size: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  let ctx: CanvasRenderingContext2D | null = null
  try {
    ctx = canvas.getContext('2d')
  } catch {
    return null
  }
  return ctx ? { canvas, ctx } : null
}

/**
 * Draw the badge and return its RGBA bytes. Returns null when a 2D canvas is
 * unavailable (e.g. jsdom), so callers can no-op safely.
 */
export function renderBadge({ color, glyph = 'pause', size = 72 }: BadgeOptions): Badge | null {
  const c = canvas2d(size)
  if (!c) return null
  c.ctx.clearRect(0, 0, size, size)
  drawBadge(c.ctx, 0, 0, size, color, glyph)
  const data = c.ctx.getImageData(0, 0, size, size).data
  return { rgba: Array.from(data), size }
}

/** Share of the icon the badge covers, anchored bottom-right, as on the tray (`tray.rs`). */
const BADGE_SHARE = 0.58

/**
 * The app icon with the pause badge on its bottom-right, as a PNG data URL:
 * the browser tab's version of the taskbar overlay. Null without a 2D canvas.
 */
export function renderBadgedIcon(icon: CanvasImageSource, color: string, size = 64): string | null {
  const c = canvas2d(size)
  if (!c) return null
  c.ctx.drawImage(icon, 0, 0, size, size)
  const badge = Math.round(size * BADGE_SHARE)
  drawBadge(c.ctx, size - badge, size - badge, badge, color, 'pause')
  return c.canvas.toDataURL('image/png')
}
