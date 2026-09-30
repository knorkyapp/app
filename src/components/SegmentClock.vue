<script setup lang="ts">
import { computed } from 'vue'
import { millisecondsToTimeBreakdown, formatTimeBreakdown } from '@/vendor/useResilientTimer'

// A seven-segment (LCD-style) rendering of BlinkingClock's text: same formatter,
// same blinking colon, drawn as SVG segments instead of glyphs. Drawn rather
// than fonted so it needs no font file and inherits `currentColor`, and so the
// unlit segments can stay faintly visible — the "ghost" segments are what make a
// real seven-segment display read as one.
const props = defineProps<{ ms: number }>()

// Under a minute, the reading is the bare second count. BlinkingClock adds an
// "s" there, but on a seven-segment display "s" is drawn exactly like "5", so
// "45s" reads as "455" — the segments show only the digits, and the unit stays
// in the readable text below.
const seconds = computed(() =>
  props.ms < 60_000 ? String(millisecondsToTimeBreakdown(props.ms).seconds) : null,
)
const text = computed(() => {
  if (seconds.value !== null) return seconds.value
  return String(
    formatTimeBreakdown(millisecondsToTimeBreakdown(props.ms), {
      showHours: true,
      showSeconds: false,
      hoursPad: 1,
    }),
  )
})
// what BlinkingClock would show — the one reading screen readers and tests get
const readable = computed(() => (seconds.value !== null ? `${seconds.value}s` : text.value))

/* ---- glyph geometry -------------------------------------------------------
   One digit cell is CELL_W x CELL_H user units. Each segment is a mitred
   hexagon, so neighbouring segments meet at a 45-degree joint; GAP shortens
   every segment at both ends to open that joint into the thin diagonal slit a
   real display has. Everything below is a constant — computed once, not per
   render. */
const CELL_W = 12
const CELL_H = 20
const COLON_W = 6
const TRACK = 2.2 // space between cells
const HALF = 1.2 // half the segment thickness
const GAP = 0.5
const X0 = 1
const X1 = CELL_W - 1
const Y_TOP = 1
const Y_MID = CELL_H / 2
const Y_BOT = CELL_H - 1
const SKEW = -6 // degrees; the forward lean of a clock-radio display
const LEAN = Math.tan((-SKEW * Math.PI) / 180) * CELL_H // horizontal room the skew eats

function pts(p: [number, number][]): string {
  return p.map(([x, y]) => `${x},${y}`).join(' ')
}
// horizontal segment: a flat hexagon centred on yc
function bar(x0: number, x1: number, yc: number): string {
  return pts([
    [x0, yc],
    [x0 + HALF, yc - HALF],
    [x1 - HALF, yc - HALF],
    [x1, yc],
    [x1 - HALF, yc + HALF],
    [x0 + HALF, yc + HALF],
  ])
}
// vertical segment: the same hexagon stood on end, centred on xc
function post(xc: number, y0: number, y1: number): string {
  return pts([
    [xc, y0],
    [xc + HALF, y0 + HALF],
    [xc + HALF, y1 - HALF],
    [xc, y1],
    [xc - HALF, y1 - HALF],
    [xc - HALF, y0 + HALF],
  ])
}

// the classic a..g naming, drawn top-left-clockwise then the middle bar
const ORDER = ['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const
type Seg = (typeof ORDER)[number]
const SHAPES: Record<Seg, string> = {
  a: bar(X0 + GAP, X1 - GAP, Y_TOP),
  b: post(X1, Y_TOP + GAP, Y_MID - GAP),
  c: post(X1, Y_MID + GAP, Y_BOT - GAP),
  d: bar(X0 + GAP, X1 - GAP, Y_BOT),
  e: post(X0, Y_MID + GAP, Y_BOT - GAP),
  f: post(X0, Y_TOP + GAP, Y_MID - GAP),
  g: bar(X0 + GAP, X1 - GAP, Y_MID),
}
// which segments light up per digit
const LIT: Record<string, string> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abged',
  '3': 'abgcd',
  '4': 'fgbc',
  '5': 'afgcd',
  '6': 'afgedc',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
}
// colon dots, sized and placed to sit on the segment grid
const DOT = 2.4
const DOT_X = (COLON_W - DOT) / 2
const DOT_YS = [Y_TOP + 3.6, Y_BOT - 3.6 - DOT]

type Glyph = { kind: 'digit'; x: number; lit: string } | { kind: 'colon'; x: number; on: boolean }

const glyphs = computed<Glyph[]>(() => {
  const out: Glyph[] = []
  let x = 0
  for (const ch of text.value) {
    // the formatter blinks by swapping ':' for ' ': keep the colon cell either
    // way so the width never jitters, and let the dots go dark instead
    if (ch === ':' || ch === ' ') {
      out.push({ kind: 'colon', x, on: ch === ':' })
      x += COLON_W + TRACK
    } else {
      out.push({ kind: 'digit', x, lit: LIT[ch] ?? '' })
      x += CELL_W + TRACK
    }
  }
  return out
})

const totalW = computed(() => {
  const last = glyphs.value.at(-1)
  if (!last) return 0
  return last.x + (last.kind === 'colon' ? COLON_W : CELL_W)
})
// the lean pushes the bottom of every glyph left, so pad the box by that much
const viewBox = computed(() => `${-LEAN - 0.5} 0 ${totalW.value + LEAN + 1} ${CELL_H}`)
</script>

<template>
  <span class="segclock">
    <svg class="seg" :viewBox="viewBox" preserveAspectRatio="xMinYMid meet" aria-hidden="true">
      <g :transform="`skewX(${SKEW})`">
        <g v-for="(gl, i) in glyphs" :key="i" :transform="`translate(${gl.x} 0)`">
          <template v-if="gl.kind === 'digit'">
            <polygon
              v-for="s in ORDER"
              :key="s"
              :points="SHAPES[s]"
              :class="{ on: gl.lit.includes(s) }"
            />
          </template>
          <template v-else>
            <rect
              v-for="(y, j) in DOT_YS"
              :key="j"
              :x="DOT_X"
              :y="y"
              :width="DOT"
              :height="DOT"
              rx="0.6"
              :class="{ on: gl.on }"
            />
          </template>
        </g>
      </g>
    </svg>
    <!-- the readable value: screen readers and tests both need real text -->
    <span class="sr-only">{{ readable }}</span>
  </span>
</template>

<style scoped>
.segclock {
  display: inline-flex;
  align-items: center;
}
.seg {
  display: block;
  /* height drives it; the viewBox ratio supplies the width, so the box grows a
     cell at a time as the reading gains a digit */
  height: var(--seg-height, 15px);
  width: auto;
  overflow: visible;
}
.seg polygon,
.seg rect {
  fill: currentColor;
  /* the unlit "ghost" segments: present, but barely */
  opacity: 0.13;
  transition: opacity 0.18s ease;
}
.seg .on {
  opacity: 1;
}
@media (prefers-reduced-motion: reduce) {
  .seg polygon,
  .seg rect {
    transition: none;
  }
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
