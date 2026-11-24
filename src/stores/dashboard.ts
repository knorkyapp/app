import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { getRepository } from '@/storage'
import type { Widget, WidgetLayout } from '@/dashboard/widget'
import type { WidgetStore } from '@/ai/widgetTools'
import { createLogger } from '@/utils/log'
import { accountSetting } from './accountSetting'

const log = createLogger('dashboard')

const isIdList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((id) => typeof id === 'string')

/**
 * The dashboard's widgets, from the synced `dashboard_widgets` table. The AI
 * chat writes through `widgetStore`, the page moves and removes them; both
 * re-read the table afterwards, as sync does after another device's change.
 */
export const useDashboardStore = defineStore('dashboard', () => {
  const widgets = ref<Widget[]>([])
  const loaded = ref(false)
  const failed = ref(false)
  // The widgets at the top of every client's page, in place of the goal card.
  // A list so a slider can show several later; today only the first shows.
  const clientSlot = accountSetting('client_slot_widgets', isIdList, [])
  const clientSlotWidget = computed(
    () =>
      clientSlot.value.value
        .map((id) => widgets.value.find((w) => w.id === id))
        .find((w) => w !== undefined) ?? null,
  )

  /** Puts a widget at the top of client pages, or (null) brings the goal card back. */
  function setClientSlot(id: string | null): void {
    clientSlot.value.value = id === null ? [] : [id]
  }

  async function load(): Promise<void> {
    try {
      const repo = await getRepository()
      widgets.value = await repo.listDashboardWidgets()
      await clientSlot.load()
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
    if (clientSlot.value.value.includes(id)) {
      clientSlot.value.value = clientSlot.value.value.filter((other) => other !== id)
    }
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

  return {
    widgets,
    loaded,
    failed,
    clientSlotWidget,
    setClientSlot,
    load,
    move,
    remove,
    widgetStore,
  }
})
