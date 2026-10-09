<script setup lang="ts">
import { computed } from 'vue'
import { useFormat } from '@/composables/useFormat'

const props = withDefaults(
  defineProps<{
    awaySeconds: number
    reason?: 'idle' | 'closed'
    // Resulting tracked time on the running task(s) for each choice: `keepMs`
    // includes the away period, `discardMs` rolls back to when you stepped away.
    keepMs?: number
    discardMs?: number
  }>(),
  // keepMs/discardMs stay undefined when there is no "before" value to show
  { reason: 'idle', keepMs: undefined, discardMs: undefined },
)
const emit = defineEmits<{ keep: []; discard: []; break: [] }>()

const fmt = useFormat()
const awayLabel = computed(() => fmt.duration(props.awaySeconds * 1000))
const title = computed(() => (props.reason === 'closed' ? 'idle.closedTitle' : 'idle.away'))
const body = computed(() => (props.reason === 'closed' ? 'idle.closedBody' : 'idle.body'))

// Discard shows the roll-back as a transition ("1h 30m → 1h 20m") so the cost of
// the choice is visible. Falls back to the bare result when there is no before,
// and when the two are equal — the app-closed case never credited the offline
// gap, so neither choice moves the total and "21h 7m → 21h 7m" is just noise.
const discardTime = computed(() => {
  if (props.discardMs == null) return null
  const after = fmt.duration(props.discardMs)
  if (props.keepMs == null || props.keepMs === props.discardMs) return after
  return `${fmt.duration(props.keepMs)} → ${after}`
})
</script>

<template>
  <div class="overlay">
    <div class="dialog card stack" role="dialog" aria-modal="true">
      <h2>{{ $t(title) }}</h2>
      <i18n-t :keypath="body" tag="p" scope="global">
        <template #duration>
          <strong>{{ awayLabel }}</strong>
        </template>
      </i18n-t>
      <div class="choices">
        <button data-test="idle-keep" class="secondary choice" @click="emit('keep')">
          <span class="choice-label">{{ $t('idle.keep') }}</span>
          <span v-if="keepMs != null" class="choice-time" data-test="idle-keep-time">
            {{ fmt.duration(keepMs) }}
          </span>
        </button>
        <button data-test="idle-discard" class="choice" @click="emit('discard')">
          <span class="choice-label">{{ $t('idle.discard') }}</span>
          <span v-if="discardTime" class="choice-time" data-test="idle-discard-time">
            {{ discardTime }}
          </span>
        </button>
        <!-- discard, then the away time is saved as a break of that length -->
        <button data-test="idle-break" class="secondary choice" @click="emit('break')">
          <span class="choice-label">{{ $t('idle.countAsBreak') }}</span>
          <span class="choice-time" data-test="idle-break-time">{{ awayLabel }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}
.dialog {
  max-width: 440px;
  width: calc(100% - var(--space-8));
}
.choices {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
}
.choice {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  line-height: 1.15;
}
.choice-time {
  font-family: var(--font);
  font-variant-numeric: tabular-nums;
  font-size: 0.8rem;
  font-weight: 700;
  opacity: 0.72;
}
</style>
