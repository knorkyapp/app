<script setup lang="ts">
import { computed } from 'vue'

// The box on a workspace: ticked, its work counts in the title bar's day total.
const notInDailyTotal = defineModel<boolean>({ required: true })
const included = computed({
  get: () => !notInDailyTotal.value,
  set: (value) => {
    notInDailyTotal.value = !value
  },
})
</script>

<template>
  <div class="not-in-total">
    <label class="box">
      <input
        v-model="included"
        type="checkbox"
        name="in-daily-total"
        autocomplete="off"
        data-test="in-daily-total"
      />
      {{ $t('top.inDailyTotal') }}
    </label>
    <span class="hint">{{ $t('top.inDailyTotalHint') }}</span>
  </div>
</template>

<style scoped>
.not-in-total {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.box {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  cursor: pointer;
}
.box input {
  margin: 0;
}
.hint {
  font-size: 0.8rem;
  color: var(--text-muted);
}
</style>
