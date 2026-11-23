import type { ChartData } from '../data/series'
import type { ChartProps } from '../catalog/props'
import type { ChartOption, ChartTheme } from './useEChart'

/** For groups without a colour of their own (tasks, days, "no client"). */
const FALLBACK = ['#3b82f6', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899']

const colorAt = (own: string | null, i: number): string => own ?? FALLBACK[i % FALLBACK.length]

/**
 * The ECharts option for a Chart widget. The agent never writes this: it
 * names a kind, a measure and a source, and the look stays the app's.
 */
export function chartOption(
  data: ChartData,
  props: Pick<ChartProps, 'kind' | 'stacked'>,
  theme: ChartTheme,
  format: (value: number) => string,
): ChartOption {
  const base = {
    animationDuration: 300,
    textStyle: { color: theme.text, fontFamily: theme.font },
    tooltip: {
      trigger: props.kind === 'pie' ? ('item' as const) : ('axis' as const),
      valueFormatter: (v: unknown) => format(Number(v)),
      backgroundColor: theme.surface,
      borderColor: theme.border,
      textStyle: { color: theme.text },
    },
  }
  const multi = data.series.length > 1
  const legend = multi
    ? { legend: { bottom: 0, textStyle: { color: theme.muted }, type: 'scroll' as const } }
    : {}

  if (props.kind === 'pie') {
    const values = data.series[0]?.values ?? []
    return {
      ...base,
      legend: { bottom: 0, textStyle: { color: theme.muted }, type: 'scroll' },
      series: [
        {
          type: 'pie',
          radius: ['45%', '72%'],
          center: ['50%', '45%'],
          label: { show: false },
          itemStyle: { borderColor: theme.surface, borderWidth: 2 },
          data: data.categories.map((c, i) => ({
            name: c.label,
            value: values[i] ?? 0,
            itemStyle: { color: colorAt(c.color, i) },
          })),
        },
      ],
    }
  }

  const line = props.kind === 'line' || props.kind === 'area'
  return {
    ...base,
    ...legend,
    grid: { left: 8, right: 8, top: 16, bottom: multi ? 36 : 8, containLabel: true },
    xAxis: {
      type: 'category',
      data: data.categories.map((c) => c.label),
      axisLine: { lineStyle: { color: theme.border } },
      axisLabel: { color: theme.muted, hideOverlap: true },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: theme.muted, formatter: (v: number) => format(v) },
      splitLine: { lineStyle: { color: theme.border } },
    },
    series: data.series.map((s, i) => {
      const color = multi ? colorAt(s.color, i) : theme.primary
      const stack = props.stacked ? 'total' : undefined
      return line
        ? {
            type: 'line' as const,
            name: s.label,
            data: s.values,
            stack,
            smooth: true,
            // no curve dips below zero between two points
            smoothMonotone: 'x' as const,
            showSymbol: false,
            itemStyle: { color },
            areaStyle: props.kind === 'area' ? { opacity: 0.25 } : undefined,
          }
        : {
            type: 'bar' as const,
            name: s.label,
            data: s.values,
            stack,
            itemStyle: { color, borderRadius: props.stacked ? 0 : [3, 3, 0, 0] },
          }
    }),
  }
}
