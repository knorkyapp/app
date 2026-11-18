<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Project } from '@/domain/types'
import { DEFAULT_COLOR } from '@/config/colors'
import { isTaskType, DEFAULT_TASK_TYPE, type TaskType } from '@/domain/taskTypes'
import TaskTypeControl from '@/components/task/TaskTypeControl.vue'
import ColorSwatches from '@/components/ColorSwatches.vue'
import IdentityPreview from '@/components/IdentityPreview.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

export interface ProjectFormPayload {
  name: string
  color: string
  hourlyRateCents: number | null
  /** Left out while the stored value is one this app does not know and nobody picked. */
  defaultTaskType?: TaskType
}

const props = defineProps<{ initial?: Project | null }>()
const emit = defineEmits<{
  submit: [ProjectFormPayload]
  cancel: []
  'can-save': [boolean]
}>()

const name = ref(props.initial?.name ?? '')
const color = ref(props.initial?.color ?? DEFAULT_COLOR)
const rate = ref<number | null>(
  props.initial?.hourlyRateCents != null ? props.initial.hourlyRateCents / 100 : null,
)

// A value a newer app stored is kept as it is until the user picks one; the
// control only shows the default for it.
const pickedTaskType = ref<TaskType | null>(null)
const defaultTaskType = computed<TaskType>({
  get: () =>
    pickedTaskType.value ??
    (isTaskType(props.initial?.defaultTaskType)
      ? props.initial.defaultTaskType
      : DEFAULT_TASK_TYPE),
  set: (v) => {
    pickedTaskType.value = v
  },
})

const vFocus = { mounted: (el: HTMLInputElement) => el.focus() }

const trimmedName = computed(() => name.value.trim())
const normCents = computed(() =>
  rate.value != null && Number.isFinite(rate.value) && rate.value > 0
    ? Math.round(rate.value * 100)
    : null,
)

// Same rule as ClientForm: a name is required, and for an existing project at
// least one field has to differ from what is stored.
const canSave = computed(() => {
  if (trimmedName.value === '') return false
  const init = props.initial
  if (!init) return true
  return (
    trimmedName.value !== init.name ||
    color.value !== init.color ||
    normCents.value !== init.hourlyRateCents ||
    (pickedTaskType.value !== null && pickedTaskType.value !== init.defaultTaskType)
  )
})
watch(canSave, (v) => emit('can-save', v), { immediate: true })

function submit() {
  if (!canSave.value) return
  emit('submit', {
    name: trimmedName.value,
    color: color.value,
    hourlyRateCents: normCents.value,
    ...(pickedTaskType.value !== null || isTaskType(props.initial?.defaultTaskType)
      ? { defaultTaskType: defaultTaskType.value }
      : {}),
  })
}

defineExpose({ submit })
</script>

<template>
  <form class="pform" @submit.prevent="submit">
    <!-- live identity preview — driven by the chosen color. A project has no
         icon of its own, so it shows the letter the sidebar draws for it. -->
    <IdentityPreview :name="name" :color="color" :placeholder="$t('project.namePlaceholder')" />

    <label class="field">
      <span class="lbl">{{ $t('project.name') }}</span>
      <input
        v-model="name"
        v-focus
        data-test="project-name-input"
        :placeholder="$t('project.namePlaceholder')"
        @keyup.escape="emit('cancel')"
      />
    </label>

    <div class="field">
      <span class="lbl">{{ $t('project.color') }}</span>
      <ColorSwatches v-model="color" />
    </div>

    <label class="field">
      <span class="lbl">{{ $t('project.hourlyRate') }}</span>
      <input
        v-model.number="rate"
        data-test="project-rate-input"
        type="number"
        min="0"
        step="0.01"
        placeholder="0.00"
      />
      <span class="hint">{{ $t('project.rateHint') }}</span>
    </label>

    <div class="field">
      <span class="lbl">{{ $t('project.defaultTaskType') }}</span>
      <TaskTypeControl v-model="defaultTaskType" name="project-default-task-type" />
      <span class="hint">{{ $t('project.defaultTaskTypeHint') }}</span>
    </div>

    <!-- enables Enter-to-submit; visible actions live in the parent -->
    <BaseButton variant="plain" type="submit" class="sr-only" tabindex="-1" aria-hidden="true" />
  </form>
</template>

<style scoped>
.pform {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}

/* ---- fields ---- */
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.lbl {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}
.field input {
  width: 100%;
}
.hint {
  font-size: 0.8rem;
  color: var(--text-muted);
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}
</style>
