import { h } from 'vue'
import { defineRegistry } from '@json-render/vue'
import { catalog } from './catalog'
import ChartWidget from './widgets/ChartWidget.vue'
import MetricWidget from './widgets/MetricWidget.vue'
import TableWidget from './widgets/TableWidget.vue'
import GoalCardWidget from './widgets/GoalCardWidget.vue'
import WidgetRow from './widgets/WidgetRow.vue'

/**
 * The Vue side of the catalog. Each entry hands its validated props to a
 * real component; data comes from the component itself, never from the spec.
 */
export const { registry } = defineRegistry(catalog, {
  components: {
    Chart: ({ props }) => h(ChartWidget, { config: props }),
    Metric: ({ props }) => h(MetricWidget, { config: props }),
    Table: ({ props }) => h(TableWidget, { config: props }),
    GoalCard: ({ props }) => h(GoalCardWidget, { config: props }),
    Row: ({ children }) => h(WidgetRow, null, () => children),
  },
})
