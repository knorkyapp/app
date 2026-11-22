import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { Widget, WidgetLayout } from '@/dashboard/widget'
import type { WidgetStore } from '@/ai/widgetTools'
import { createLogger } from '@/utils/log'

const log = createLogger('dashboard')

/**
 * The dashboard's widgets, from the synced `dashboard_widgets` table. The AI
 * chat writes through `widgetStore`, the page moves and removes them; both
 * re-read the table afterwards, as sync does after another device's change.
 */
export const useDashboardStore = defineStore('dashboard', () => {
  const widgets = ref<Widget[]>([])
  const loaded = ref(false)
  const failed = ref(false)

  async function load(): Promise<void> {
    try {
      widgets.value = await (await getRepository()).listDashboardWidgets()
      failed.value = false
    } catch (err) {
      log.error('could not read the dashboard', err)
      failed.value = true
    } finally {
      loaded.value = true
    }
  }

  /** Where the user dragged or resized widgets to. Only the changed ones are written. */
  async function move(changes: readonly { id: string; layout: WidgetLayout }[]): Promise<void> {
    const repo = await getRepository()
    for (const { id, layout } of changes) await repo.updateDashboardWidget(id, { layout })
    await load()
  }

  async function remove(id: string): Promise<void> {
    await (await getRepository()).deleteDashboardWidget(id)
    await load()
  }

  /** The chat's way in: each write re-reads, so the page shows it at once. */
  const widgetStore: WidgetStore = {
    list: async () => {
      await load()
      return widgets.value
    },
    create: async (widget) => {
      const created = await (await getRepository()).createDashboardWidget(widget)
      await load()
      return created
    },
    update: async (id, patch) => {
      await (await getRepository()).updateDashboardWidget(id, patch)
      await load()
    },
    remove,
  }

  return { widgets, loaded, failed, load, move, remove, widgetStore }
})
