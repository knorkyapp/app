<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Task } from '@/domain/types'
import { useFormat } from '@/composables/useFormat'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useToastsStore } from '@/stores/toasts'
import { useWorkspacesStore } from '@/stores/workspaces'
import { effectiveCurrency } from '@/utils/report/rate'
import { isPlanLimitError } from '@/capabilities/planLimitError'
import BaseButton from '@/components/ui/BaseButton.vue'

// The task's own hourly rate. A task takes its project's or client's rate when
// it is created (storage/sql/tasks.ts), so a later change there leaves the
// work already done alone; this is where one task is set apart from that.
// Empty means no rate of its own: reports then fall back to project, client
// and workspace (utils/report/rate.ts). 0 is a rate: work that is not charged.
const props = defineProps<{ task: Task }>()

const { t } = useI18n()
const fmt = useFormat()
const tasks = useTasksStore()
const toasts = useToastsStore()
const projects = useProjectsStore()
const clients = useClientsStore()
const workspaces = useWorkspacesStore()

const project = computed(() => projects.lookup.get(props.task.projectId) ?? null)
const client = computed(() =>
  project.value?.clientId ? (clients.lookup.get(project.value.clientId) ?? null) : null,
)
const workspace = computed(() =>
  project.value ? (workspaces.lookup.get(project.value.workspaceId) ?? null) : null,
)
const currency = computed(() =>
  effectiveCurrency({ client: client.value, workspace: workspace.value }),
)

/** The rate the task would have without its own, and where it comes from. */
const inherited = computed(() => {
  const levels = [
    ['project', project.value?.hourlyRateCents],
    ['client', client.value?.hourlyRateCents],
    ['workspace', workspace.value?.hourlyRateCents],
  ] as const
  const found = levels.find(([, cents]) => cents != null)
  return found ? { from: found[0], cents: found[1] as number } : null
})

const toInput = (cents: number | null) => (cents === null ? '' : String(cents / 100))
// v-model.number hands back '' for an empty or unreadable field
const draft = ref<number | string>(toInput(props.task.hourlyRateCents))
watch(
  () => props.task.hourlyRateCents,
  (cents) => (draft.value = toInput(cents)),
)

/** Cents for the field's value; null when it is empty; undefined when it is no rate. */
function draftCents(): number | null | undefined {
  const v = draft.value
  if (v === '' || v === null) return null
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return undefined
  return Math.round(v * 100)
}

async function save(cents: number | null) {
  if (cents === props.task.hourlyRateCents) return
  try {
    await tasks.update({ ...props.task, hourlyRateCents: cents }, props.task)
  } catch (e) {
    draft.value = toInput(props.task.hourlyRateCents)
    if (isPlanLimitError(e)) return // the upgrade window says why
    toasts.show({ message: t('taskInfo.rateFailed', { message: (e as Error).message }) })
  }
}

function commit() {
  const cents = draftCents()
  // something that is no rate goes back to what is stored, rather than to empty
  if (cents === undefined) draft.value = toInput(props.task.hourlyRateCents)
  else void save(cents)
}

const placeholder = computed(() => (inherited.value ? toInput(inherited.value.cents) : '0.00'))
// offered only against a rate of the task's own: an empty field already bills the default
const differs = computed(
  () =>
    !!inherited.value &&
    props.task.hourlyRateCents !== null &&
    props.task.hourlyRateCents !== inherited.value.cents,
)
</script>

<template>
  <div class="rate-field" data-test="task-rate">
    <label class="rate-row">
      <span class="lbl">{{ $t('taskInfo.hourlyRate') }}</span>
      <input
        v-model.number="draft"
        class="rate-input"
        data-test="task-rate-input"
        type="number"
        min="0"
        step="0.01"
        :placeholder="placeholder"
        @change="commit"
        @keydown.enter="($event.target as HTMLInputElement).blur()"
      />
      <span class="unit">{{ $t('taskInfo.ratePerHour', { currency }) }}</span>
    </label>
    <p class="hint" data-test="task-rate-hint">
      <template v-if="inherited">
        {{
          $t(`taskInfo.rateFrom.${inherited.from}`, { rate: fmt.money(inherited.cents, currency) })
        }}
        <BaseButton
          v-if="differs"
          variant="plain"
          class="link"
          data-test="task-rate-use-default"
          @click="save(inherited.cents)"
        >
          {{ $t('taskInfo.rateUseDefault') }}
        </BaseButton>
      </template>
      <template v-else>{{ $t('taskInfo.rateNone') }}</template>
    </p>
  </div>
</template>

<style scoped>
.rate-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
/* hugs its content, like the tracked time above it */
.rate-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.rate-input {
  width: 7rem;
  font-variant-numeric: tabular-nums;
}
.unit {
  color: var(--text-muted);
}
.hint {
  margin: 0;
  font-size: 0.82rem;
  color: var(--text-muted);
}
.link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--primary);
  cursor: pointer;
  font-size: inherit;
}
.link:hover {
  text-decoration: underline;
}
</style>
