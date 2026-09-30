// Renders the "timer running" indicator badge (a filled colored circle with a
// white glyph) to raw RGBA, so the desktop shell can show it as the taskbar
// overlay icon and composite it onto the system-tray icon.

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

/**
 * Draw the badge and return its RGBA bytes. Returns null when a 2D canvas is
 * unavailable (e.g. jsdom), so callers can no-op safely.
 */
export function renderBadge({ color, glyph = 'pause', size = 72 }: BadgeOptions): Badge | null {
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
  if (!ctx) return null

  const r = size / 2
  ctx.clearRect(0, 0, size, size)
  ctx.beginPath()
  ctx.arc(r, r, r, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()

  if (glyph === 'pause') drawPause(ctx, size)

  const data = ctx.getImageData(0, 0, size, size).data
  return { rgba: Array.from(data), size }
}
