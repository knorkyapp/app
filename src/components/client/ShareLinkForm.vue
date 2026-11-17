<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  MAX_LABEL,
  SHARE_SECTIONS,
  type ShareChoices,
  type ShareSection,
} from '@/integrations/shareLinks'
import BaseButton from '@/components/ui/BaseButton.vue'

// Making or changing a share link: its name, the sections its page shows,
// amounts in the month, and the first month. Nothing is sent until "save";
// a new link starts with the live work and the month report.
const props = defineProps<{
  initial?: ShareChoices
  busy: boolean
  submitLabel: string
}>()
const emit = defineEmits<{ save: [choices: ShareChoices]; cancel: [] }>()

function thisMonth(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

const label = ref(props.initial?.label ?? '')
const sections = ref<ShareSection[]>([...(props.initial?.sections ?? ['working', 'month'])])
const showAmounts = ref(props.initial?.showAmounts ?? false)
const startMonth = ref(props.initial?.startMonth ?? thisMonth())
const timezone = props.initial?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone

const showsMonth = computed(() => sections.value.includes('month'))
const showsReport = computed(() => showsMonth.value || sections.value.includes('goals'))
const ready = computed(
  () => label.value.trim() !== '' && sections.value.length > 0 && startMonth.value !== '',
)

function submit(): void {
  if (!ready.value || props.busy) return
  emit('save', {
    label: label.value.trim(),
    // in the page's order, whatever order they were ticked in
    sections: SHARE_SECTIONS.filter((s) => sections.value.includes(s)),
    showAmounts: showsMonth.value && showAmounts.value,
    startMonth: startMonth.value,
    timezone,
  })
}
</script>

<template>
  <form class="share-form" data-test="share-form" @submit.prevent="submit">
    <label class="field">
      <span>{{ $t('client.share.label') }}</span>
      <input
        v-model="label"
        type="text"
        name="share-link-label"
        autocomplete="off"
        required
        :maxlength="MAX_LABEL"
        :placeholder="$t('client.share.labelPlaceholder')"
        data-test="share-form-label"
      />
      <small class="muted">{{ $t('client.share.labelHint') }}</small>
    </label>

    <fieldset class="sections">
      <legend>{{ $t('client.share.sections') }}</legend>
      <template v-for="section in SHARE_SECTIONS" :key="section">
        <label class="choice">
          <input
            v-model="sections"
            type="checkbox"
            :name="`share-section-${section}`"
            autocomplete="off"
            :value="section"
            :data-test="`share-form-section-${section}`"
          />
          {{ $t(`client.share.section.${section}`) }}
        </label>
        <label v-if="section === 'month' && showsMonth" class="choice nested">
          <input
            v-model="showAmounts"
            type="checkbox"
            name="share-show-amounts"
            autocomplete="off"
            data-test="share-form-amounts"
          />
          {{ $t('client.share.showAmounts') }}
        </label>
      </template>
      <small v-if="!sections.length" class="error" data-test="share-form-no-section">
        {{ $t('client.share.needsSection') }}
      </small>
    </fieldset>

    <label v-if="showsReport" class="field month">
      <span>{{ $t('client.share.startMonth') }}</span>
      <input
        v-model="startMonth"
        type="month"
        name="share-start-month"
        autocomplete="off"
        required
        :max="thisMonth()"
        data-test="share-form-start"
      />
    </label>

    <div class="actions">
      <BaseButton
        variant="primary"
        type="submit"
        class="cta"
        :disabled="!ready || busy"
        data-test="share-form-save"
      >
        {{ submitLabel }}
      </BaseButton>
      <BaseButton data-test="share-form-cancel" @click="emit('cancel')">
        {{ $t('common.cancel') }}
      </BaseButton>
    </div>
  </form>
</template>

<style scoped>
.share-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  width: 100%;
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: 0.85rem;
}
.field input {
  width: 100%;
}
.month input {
  width: auto;
}
.sections {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  border: none;
  font-size: 0.9rem;
}
legend {
  margin-bottom: var(--space-1);
  padding: 0;
  font-size: 0.85rem;
}
.choice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.choice input {
  flex: none;
  width: auto;
}
.nested {
  padding-left: var(--space-6);
}
.error {
  color: var(--danger);
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
