<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSyncStore } from '@/stores/sync'
import { useTasksStore } from '@/stores/tasks'
import { useTagsStore } from '@/stores/tags'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import { formatDate } from '@/utils/datetime'
import { describeRejection, rejectionDetails } from '@/utils/describeRejection'
import CopyButton from '@/components/CopyButton.vue'
import { createLogger } from '@/utils/log'

const log = createLogger('sync')

/**
 * The changes the server refused, each said in words — what the row was and
 * what became of it on this device — with the full details to copy, since a
 * refused row is gone from the device and this list is its only copy.
 */
const sync = useSyncStore()
const tasks = useTasksStore()
const tags = useTagsStore()
const settings = useSettingsStore()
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
})

const rows = computed(() =>
  sync.rejections.map((r) => ({
    id: r.id,
    text: describeRejection(r, {
      t: (key, named) => (named ? t(key, named) : t(key)),
      taskTitle: (id) => tasks.lookup.get(id)?.title ?? null,
      tagName: (id) => tags.lookup.get(id)?.name ?? null,
      time: fmt.time,
      date: (iso) => formatDate(iso, settings.dateFormat),
    }),
    details: rejectionDetails(r),
  })),
)

function dismiss(id: number): void {
  sync.dismiss(id).catch((e) => {
    log.error('could not dismiss a refused change', e)
  })
}
</script>

<template>
  <div v-if="rows.length" id="sync-rejections" class="rejections" data-test="sync-rejections-list">
    <h3>{{ $t('sync.rejections.title') }}</h3>
    <p class="muted intro">{{ $t('sync.rejections.intro') }}</p>
    <ul>
      <li v-for="row in rows" :key="row.id" class="rejection" data-test="rejection">
        <p class="text" data-test="rejection-text">{{ row.text }}</p>
        <span class="row-actions">
          <CopyButton :text="row.details" :label="$t('sync.rejections.copy')" />
          <button
            type="button"
            class="outline small"
            data-test="rejection-dismiss"
            @click="dismiss(row.id)"
          >
            {{ $t('sync.rejections.dismiss') }}
          </button>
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
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--border);
}
.text {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  font-size: 0.9rem;
  overflow-wrap: anywhere;
}
.row-actions {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}
button.small {
  padding: var(--space-1) var(--space-2);
  font-size: 0.8rem;
}
</style>
