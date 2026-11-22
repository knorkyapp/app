<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ExpiryDays } from '@/integrations/apiKeys'
import BaseButton from '@/components/ui/BaseButton.vue'

// The "New key" form of Settings → Account → API keys: a name, how long
// the key lasts (90 days unless the user picks otherwise), and whether it
// may only read.
defineProps<{ busy: boolean }>()
const emit = defineEmits<{ create: [name: string, days: ExpiryDays, readOnly: boolean] }>()

const MAX_NAME = 100
const choices = [
  { value: '30', label: 'settings.apiKeys.days30' },
  { value: '90', label: 'settings.apiKeys.days90' },
  { value: '365', label: 'settings.apiKeys.days365' },
  { value: 'never', label: 'settings.apiKeys.never' },
] as const

const name = ref('')
const expiry = ref<(typeof choices)[number]['value']>('90')
const readOnly = ref(false)
const ready = computed(() => name.value.trim() !== '')

function submit(): void {
  if (!ready.value) return
  const days = expiry.value === 'never' ? null : (Number(expiry.value) as ExpiryDays)
  emit('create', name.value.trim(), days, readOnly.value)
  name.value = ''
  readOnly.value = false
}
</script>

<template>
  <form class="new-key" data-test="api-key-new" @submit.prevent="submit">
    <h4>{{ $t('settings.apiKeys.newTitle') }}</h4>
    <div class="fields">
      <label class="field">
        <span>{{ $t('settings.apiKeys.name') }}</span>
        <input
          v-model="name"
          type="text"
          name="api-key-name"
          autocomplete="off"
          :maxlength="MAX_NAME"
          :placeholder="$t('settings.apiKeys.namePlaceholder')"
          data-test="api-key-name"
        />
      </label>
      <label class="field">
        <span>{{ $t('settings.apiKeys.expiry') }}</span>
        <select v-model="expiry" name="api-key-expiry" data-test="api-key-expiry">
          <option v-for="choice in choices" :key="choice.value" :value="choice.value">
            {{ $t(choice.label) }}
          </option>
        </select>
      </label>
      <label class="read-only">
        <input
          v-model="readOnly"
          type="checkbox"
          name="api-key-read-only"
          autocomplete="off"
          data-test="api-key-read-only"
        />
        <span>{{ $t('settings.apiKeys.readOnly') }}</span>
      </label>
      <BaseButton
        variant="primary"
        type="submit"
        :disabled="!ready || busy"
        data-test="api-key-create"
      >
        {{ $t('settings.apiKeys.create') }}
      </BaseButton>
    </div>
    <p class="muted hint">{{ $t('settings.apiKeys.readOnlyHint') }}</p>
  </form>
</template>

<style scoped>
.new-key {
  margin-top: var(--space-3);
}
h4 {
  margin: 0 0 var(--space-1);
  font-size: 0.9rem;
}
.fields {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-2);
}
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: 0.85rem;
}
.field:first-child {
  flex: 1 1 12rem;
  min-width: 0;
}
input[type='text'] {
  width: 100%;
}
.read-only {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 2rem;
  font-size: 0.85rem;
}
.hint {
  margin: var(--space-1) 0 0;
  font-size: 0.8rem;
}
</style>
