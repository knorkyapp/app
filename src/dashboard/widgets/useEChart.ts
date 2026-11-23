import { onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from 'vue'
import { use, init, type ECharts, type ComposeOption } from 'echarts/core'
import { BarChart, LineChart, PieChart } from 'echarts/charts'
import type { BarSeriesOption, LineSeriesOption, PieSeriesOption } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import type {
  GridComponentOption,
  LegendComponentOption,
  TooltipComponentOption,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

// Only the parts the catalog's Chart draws, so the bundle stays small.
use([
  BarChart,
  LineChart,
  PieChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
])

export type ChartOption = ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | PieSeriesOption
  | GridComponentOption
  | LegendComponentOption
  | TooltipComponentOption
>

/** The theme's colours as the chart needs them, read from the CSS tokens. */
export interface ChartTheme {
  text: string
  muted: string
  border: string
  primary: string
  surface: string
  /** A canvas inherits no CSS font; the app's is passed in by name. */
  font: string
}

function readTheme(): ChartTheme {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string) => css.getPropertyValue(name).trim()
  return {
    text: v('--text'),
    muted: v('--text-muted'),
    border: v('--border'),
    primary: v('--primary'),
    surface: v('--surface'),
    font: getComputedStyle(document.body).fontFamily,
  }
}

/**
 * An ECharts instance on `el`, redrawn from `option(theme)` whenever the
 * option, the element's size or the app's theme changes.
 */
export function useEChart(el: Ref<HTMLElement | null>, option: (theme: ChartTheme) => ChartOption) {
  const chart = shallowRef<ECharts | null>(null)
  const theme = shallowRef<ChartTheme | null>(null)
  let resize: ResizeObserver | null = null
  let themeWatch: MutationObserver | null = null

  onMounted(() => {
    if (!el.value) return
    theme.value = readTheme()
    chart.value = init(el.value, undefined, { renderer: 'canvas' })
    resize = new ResizeObserver(() => chart.value?.resize())
    resize.observe(el.value)
    // a theme switch changes classes or data attributes on <html>
    themeWatch = new MutationObserver(() => (theme.value = readTheme()))
    themeWatch.observe(document.documentElement, { attributes: true })
  })

  watch(
    () => (theme.value ? option(theme.value) : null),
    (next) => next && chart.value?.setOption(next, { notMerge: true }),
    { flush: 'post' },
  )

  onBeforeUnmount(() => {
    resize?.disconnect()
    themeWatch?.disconnect()
    chart.value?.dispose()
  })
}
