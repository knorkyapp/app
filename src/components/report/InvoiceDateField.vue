<script setup lang="ts">
// The invoice date: today by default, any day the user picks instead.
const day = defineModel<string>({ required: true })
defineProps<{ disabled?: boolean }>()
</script>

<template>
  <label class="date">
    <span class="muted">{{ $t('invoice.date') }}</span>
    <input v-model="day" type="date" data-test="invoice-date" :disabled="disabled" />
  </label>
</template>

<style scoped>
.date {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 0.85rem;
}
</style>
