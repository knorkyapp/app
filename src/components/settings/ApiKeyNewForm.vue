<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ExpiryDays } from '@/integrations/apiKeys'
import BaseButton from '@/components/ui/BaseButton.vue'

// The "New key" form of Settings → Account → API keys: a name and how long
// the key lasts, 90 days unless the user picks otherwise.
defineProps<{ busy: boolean }>()
const emit = defineEmits<{ create: [name: string, days: ExpiryDays] }>()

const MAX_NAME = 100
const choices = [
  { value: '30', label: 'settings.apiKeys.days30' },
  { value: '90', label: 'settings.apiKeys.days90' },
  { value: '365', label: 'settings.apiKeys.days365' },
  { value: 'never', label: 'settings.apiKeys.never' },
] as const

const name = ref('')
const expiry = ref<(typeof choices)[number]['value']>('90')
const ready = computed(() => name.value.trim() !== '')

function submit(): void {
  if (!ready.value) return
  const days = expiry.value === 'never' ? null : (Number(expiry.value) as ExpiryDays)
  emit('create', name.value.trim(), days)
  name.value = ''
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
          :maxlength="MAX_NAME"
          :placeholder="$t('settings.apiKeys.namePlaceholder')"
          data-test="api-key-name"
        />
      </label>
      <label class="field">
        <span>{{ $t('settings.apiKeys.expiry') }}</span>
        <select v-model="expiry" data-test="api-key-expiry">
          <option v-for="choice in choices" :key="choice.value" :value="choice.value">
            {{ $t(choice.label) }}
          </option>
        </select>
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
input {
  width: 100%;
}
</style>
