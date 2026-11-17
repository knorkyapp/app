<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSyncStore } from '@/stores/sync'
import { useTasksStore } from '@/stores/tasks'
import { useTagsStore } from '@/stores/tags'
import { useTaskFieldsStore } from '@/stores/taskFields'
import { useSettingsStore } from '@/stores/settings'
import { useToastsStore } from '@/stores/toasts'
import { useFormat } from '@/composables/useFormat'
import { formatDate } from '@/utils/datetime'
import { describeRejection, rejectionDetails } from '@/utils/describeRejection'
import { groupRejections } from '@/utils/rejectionGroups'
import { NOTHING_TO_RESTORE, PARENT_MISSING } from '@/sync/rejections'
import CopyButton from '@/components/CopyButton.vue'
import { createLogger } from '@/utils/log'
import { usePlanStore } from '@/stores/plan'
import { PLAN_REFUSED } from '@/capabilities/restorePlanRefusals'
import { openExternal } from '@/utils/openExternal'
import BaseButton from '@/components/ui/BaseButton.vue'

const log = createLogger('sync')

/**
 * The changes the server refused, or that never got sent, each said in
 * words — what the row was and what became of it on this device — with the
 * full details to copy. One line per row: a rebuild keeps every queued
 * change of a row, and the newest stands for all of them. A row whose
 * snapshot is kept can be put back on this device from it.
 */
const sync = useSyncStore()
const tasks = useTasksStore()
const tags = useTagsStore()
const taskFields = useTaskFieldsStore()
const settings = useSettingsStore()
const toasts = useToastsStore()
const fmt = useFormat()
const { t } = useI18n()

onMounted(() => {
  sync.loadRejections().catch((e) => {
    log.error('could not load the changes the server refused', e)
  })
  // Time entries, links and tags are described by their task's title, and
  // a task's tag by the tag's name.
  if (tasks.lookup.size === 0) void tasks.loadAll()
  if (tags.lookup.size === 0) void tags.loadAll()
  if (taskFields.lookup.size === 0) void taskFields.loadAll()
})

const rows = computed(() =>
  groupRejections(sync.rejections).map(({ newest, ids }) => ({
    id: newest.id,
    ids,
    more: ids.length - 1,
    text: describeRejection(newest, {
      t: (key, named) => (named ? t(key, named) : t(key)),
      taskTitle: (id) => tasks.lookup.get(id)?.title ?? null,
      tagName: (id) => tags.lookup.get(id)?.name ?? null,
      fieldLabel: (id) => taskFields.lookup.get(id)?.label ?? null,
      time: fmt.time,
      date: (iso) => formatDate(iso, settings.dateFormat, settings.locale),
    }),
    details: rejectionDetails(newest),
    restorable: newest.localRow !== null,
    // refused for the plan: while the plan is still limited a restore is
    // refused again, so it offers the upgrade; after one, a row the automatic
    // restore missed can be put back by hand
    planRefused: newest.code === PLAN_REFUSED,
  })),
)

const plan = usePlanStore()
function upgrade(): void {
  if (plan.upgradeUrl) void openExternal(plan.upgradeUrl)
}

async function dismiss(ids: number[]): Promise<void> {
  try {
    for (const id of ids) await sync.dismiss(id)
  } catch (e) {
    log.error('could not dismiss a refused change', e)
  }
}

// the row being put back, so its button cannot be clicked twice
const restoring = ref<number | null>(null)
async function restore(id: number): Promise<void> {
  restoring.value = id
  try {
    await sync.restore(id)
    toasts.show({ message: t('sync.rejections.restoreDone') })
  } catch (e) {
    toasts.show({ message: restoreError(e) })
  } finally {
    restoring.value = null
  }
}

/** The backend's refusal, in the reader's words. */
function restoreError(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e)
  if (message.startsWith(`${PARENT_MISSING}:`)) {
    const parent = message.slice(PARENT_MISSING.length + 1)
    return t('sync.rejections.restoreParentMissing', {
      parent: t(`sync.rejections.parents.${parent}`),
    })
  }
  if (message === NOTHING_TO_RESTORE) return t('sync.rejections.nothingToRestore')
  return t('sync.rejections.restoreFailed', { message })
}
</script>

<template>
  <div v-if="rows.length" id="sync-rejections" class="rejections" data-test="sync-rejections-list">
    <h3>{{ $t('sync.rejections.title') }}</h3>
    <p class="muted intro">{{ $t('sync.rejections.intro') }}</p>
    <ul>
      <li v-for="row in rows" :key="row.id" class="rejection" data-test="rejection">
        <div class="words">
          <p class="text" data-test="rejection-text">{{ row.text }}</p>
          <p v-if="row.more" class="muted more" data-test="rejection-more">
            {{ $t('sync.rejections.repeats', row.more) }}
          </p>
        </div>
        <span class="row-actions">
          <CopyButton :text="row.details" :label="$t('sync.rejections.copy')" />
          <BaseButton
            v-if="row.planRefused && plan.limited && plan.upgradeUrl"
            variant="plain"
            class="small"
            data-test="rejection-upgrade"
            @click="upgrade"
          >
            {{ $t('plan.upgrade') }}
          </BaseButton>
          <BaseButton
            v-else-if="row.restorable"
            variant="plain"
            class="small"
            data-test="rejection-restore"
            :disabled="restoring !== null"
            @click="restore(row.id)"
          >
            {{ $t('sync.rejections.restore') }}
          </BaseButton>
          <BaseButton
            variant="outline"
            class="small"
            data-test="rejection-dismiss"
            @click="dismiss(row.ids)"
          >
            {{ $t('sync.rejections.dismiss') }}
          </BaseButton>
        </span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.rejections {
  max-width: 620px;
}
.rejections h3 {
  margin: 0;
  font-size: 0.95rem;
}
.intro {
  margin: var(--space-1) 0 var(--space-2);
  font-size: 0.85rem;
}
ul {
  list-style: none;
  margin: 0;
  padding: 0;
  border-top: 1px solid var(--border);
}
.rejection {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--border);
}
.words {
  flex: 1 1 16rem;
  min-width: 0;
}
.text,
.more {
  margin: 0;
  font-size: 0.9rem;
  overflow-wrap: anywhere;
}
.more {
  margin-top: var(--space-1);
  font-size: 0.8rem;
}
.row-actions {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  margin-left: auto;
}
button.small {
  padding: var(--space-1) var(--space-2);
  font-size: 0.8rem;
}
</style>
