<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { DialogTitle } from 'reka-ui'
import { Check, X } from '@lucide/vue'
import AppDialog from '@/components/ui/AppDialog.vue'
import MarkdownView from '@/components/MarkdownView.vue'
import { formatDate } from '@/utils/datetime'
import { dueDayText, dueState, localDay } from '@/utils/dueDate'
import { createLogger } from '@/utils/log'
import { GuestCallError, type GuestTask, type GuestTaskDetails } from './useGuestPage'
import BaseButton from '@/components/ui/BaseButton.vue'

// A guest's window on one to-do, read only: its state, due date, dates and
// description, from the server when it opens (useGuestPage's `details`).
// The page has no settings and no stores: dates are in the language's own
// format, the way the client share page writes them.
const props = defineProps<{
  task: GuestTask
  load: (id: string) => Promise<GuestTaskDetails | null>
}>()
const emit = defineEmits<{ close: [] }>()

const log = createLogger('guest-page')
const { t, locale } = useI18n()

const state = ref<'loading' | 'ready' | 'failed' | 'gone'>('loading')
const shown = ref<GuestTaskDetails | null>(null)

async function fetchDetails(): Promise<void> {
  state.value = 'loading'
  try {
    shown.value = await props.load(props.task.id)
    state.value = shown.value ? 'ready' : 'gone'
  } catch (err) {
    if (err instanceof GuestCallError && err.status === 404) {
      state.value = 'gone'
    } else {
      log.warn('could not load a to-do', String(err))
      state.value = 'failed'
    }
  }
}
onMounted(fetchDetails)

/** The list's title until the details come, then the server's. */
const title = computed(() => shown.value?.title ?? props.task.title)
const date = (iso: string) => formatDate(iso, 'auto', locale.value)

const due = computed(() => {
  const day = shown.value?.dueDate
  if (!day) return null
  const today = localDay()
  const kind = shown.value?.done ? 'done' : dueState(day, today)
  const text = dueDayText(day, locale.value, today)
  if (kind === 'overdue') return { kind, text: t('tasks.due.overdue', { day: text }) }
  if (kind === 'today') return { kind, text: t('tasks.due.today') }
  if (kind === 'tomorrow') return { kind, text: t('tasks.due.tomorrow') }
  return { kind, text: t('tasks.due.on', { day: text }) }
})
</script>

<template>
  <AppDialog max-width="560px" placement="top" data-test="guest-details" @close="emit('close')">
    <header class="head">
      <DialogTitle class="title" data-test="guest-details-title">{{ title }}</DialogTitle>
      <BaseButton
        variant="plain"
        class="close"
        :title="$t('common.close')"
        :aria-label="$t('common.close')"
        data-test="guest-details-close"
        @click="emit('close')"
      >
        <X :size="18" />
      </BaseButton>
    </header>

    <p v-if="state === 'loading'" class="muted">{{ $t('common.loading') }}</p>
    <p v-else-if="state === 'gone'" class="muted" data-test="guest-details-gone">
      {{ $t('share.guest.detailsGone') }}
    </p>
    <div v-else-if="state === 'failed'" class="failed" data-test="guest-details-failed">
      <p>{{ $t('share.guest.detailsFailed') }}</p>
      <BaseButton data-test="guest-details-retry" @click="fetchDetails">
        {{ $t('share.retry') }}
      </BaseButton>
    </div>

    <template v-else-if="shown">
      <div>
        <span
          class="status-badge"
          :class="shown.done ? 'is-done' : 'is-open'"
          data-test="guest-details-status"
        >
          <Check v-if="shown.done" :size="13" />
          {{ shown.done ? $t('tasks.done') : $t('taskInfo.statusOpen') }}
        </span>
      </div>

      <dl class="meta">
        <template v-if="due">
          <dt>{{ $t('taskInfo.dueDate') }}</dt>
          <dd :class="`due-${due.kind}`" data-test="guest-details-due">{{ due.text }}</dd>
        </template>
        <dt>{{ $t('taskInfo.created') }}</dt>
        <dd data-test="guest-details-created">{{ date(shown.createdAt) }}</dd>
        <template v-if="shown.completedAt">
          <dt>{{ $t('taskInfo.completed') }}</dt>
          <dd data-test="guest-details-completed">{{ date(shown.completedAt) }}</dd>
        </template>
      </dl>

      <section class="description" :aria-label="$t('taskInfo.description')">
        <MarkdownView
          v-if="shown.notes.trim()"
          :source="shown.notes"
          data-test="guest-details-notes"
        />
        <p v-else class="muted" data-test="guest-details-no-notes">
          {{ $t('share.guest.noDescription') }}
        </p>
      </section>
    </template>
  </AppDialog>
</template>

<style scoped src="../components/task/statusBadge.css"></style>
<style scoped>
.head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}
.title {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  font-size: 1.15rem;
  overflow-wrap: anywhere;
}
.close {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.close:hover {
  background: var(--surface-hover);
  color: var(--text);
}
p {
  margin: 0;
}
.failed {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
}
.meta {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: var(--space-1) var(--space-4);
  margin: 0;
}
.meta dt {
  color: var(--text-muted);
  font-size: 0.85rem;
}
.meta dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
.due-overdue {
  color: var(--danger);
}
.description {
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
  overflow-wrap: anywhere;
}
</style>
