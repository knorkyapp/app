<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { DialogDescription, DialogTitle } from 'reka-ui'
import { Check, LoaderCircle } from '@lucide/vue'
import AppDialog from '@/components/ui/AppDialog.vue'
import { SLOW_SEND_MS, type SendPhase } from '@/composables/useInvoiceSend'

// Shown for as long as an invoice is on its way to the invoicing tool, which
// can take many seconds: a disabled button alone looked like nothing was
// happening. It names the tool and the step, and says so when the tool is
// slow. It cannot be closed: the send cannot be called back, and leaving
// half-way would hide whether the invoice was made.
defineProps<{
  provider: string
  phase: SendPhase
  lines: number
}>()

const slow = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
onMounted(() => {
  timer = setTimeout(() => (slow.value = true), SLOW_SEND_MS)
})
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <AppDialog
    max-width="400px"
    :backdrop-closes="false"
    has-description
    data-test="invoice-progress"
    :data-phase="phase"
  >
    <DialogTitle as="h2" class="title">
      {{ $t('invoice.progress.title', { provider }) }}
    </DialogTitle>
    <DialogDescription class="muted">
      {{ $t('invoice.progress.keepOpen') }}
    </DialogDescription>
    <ol class="steps" role="status">
      <li class="step" :class="{ done: phase === 'recording' }" data-test="invoice-progress-create">
        <Check v-if="phase === 'recording'" :size="16" class="icon" aria-hidden="true" />
        <LoaderCircle v-else :size="16" class="icon spin" aria-hidden="true" />
        <span>{{ $t('invoice.progress.creating', { provider, count: lines }, lines) }}</span>
      </li>
      <li
        class="step"
        :class="{ waiting: phase === 'creating' }"
        data-test="invoice-progress-record"
      >
        <LoaderCircle
          v-if="phase === 'recording'"
          :size="16"
          class="icon spin"
          aria-hidden="true"
        />
        <span v-else class="icon dot" aria-hidden="true" />
        <span>{{ $t('invoice.progress.recording') }}</span>
      </li>
    </ol>
    <p v-if="slow" class="slow muted" data-test="invoice-progress-slow">
      {{ $t('invoice.progress.slow', { provider }) }}
    </p>
  </AppDialog>
</template>

<style scoped>
.title {
  margin: 0;
  font-size: 1.05rem;
}
.steps {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.step {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 0.9rem;
}
.step.done {
  color: var(--text-muted);
}
.step.waiting {
  color: var(--text-muted);
}
.icon {
  flex: none;
}
.done .icon {
  color: var(--success, #2e9d5b);
}
.dot {
  display: inline-block;
  width: 16px;
  height: 16px;
  border: 2px solid var(--border);
  border-radius: 50%;
}
.slow {
  margin: 0;
  font-size: 0.85rem;
}
.spin {
  animation: progress-spin 0.9s linear infinite;
}
@keyframes progress-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
