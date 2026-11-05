<script setup lang="ts">
import { CheckboxIndicator, CheckboxRoot } from 'reka-ui'
import { Check } from '@lucide/vue'

// The box on a workspace: ticked, its work counts in the title bar's day total.
const inDailyTotal = defineModel<boolean>({ required: true })
</script>

<template>
  <div class="in-total">
    <label class="box">
      <CheckboxRoot
        v-model="inDailyTotal"
        class="check"
        name="in-daily-total"
        data-test="in-daily-total"
      >
        <CheckboxIndicator class="mark">
          <Check :size="12" :stroke-width="3" />
        </CheckboxIndicator>
      </CheckboxRoot>
      {{ $t('top.inDailyTotal') }}
    </label>
    <span class="hint">{{ $t('top.inDailyTotalHint') }}</span>
  </div>
</template>

<style scoped>
.in-total {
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
.check {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 1px solid var(--text-muted);
  border-radius: 4px;
  background: var(--surface);
  cursor: pointer;
}
.check[data-state='checked'] {
  border-color: var(--primary);
  background: var(--primary);
}
.check:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
.mark {
  display: flex;
  color: var(--surface);
}
.hint {
  font-size: 0.8rem;
  color: var(--text-muted);
}
</style>
