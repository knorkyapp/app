<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ownedByThisDevice, useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useElapsed } from '@/composables/useElapsed'
import { useTimerControls } from '@/composables/useTimerControls'
import { useGoToTask } from '@/composables/useGoToTask'
import { useSwipe } from '@/composables/useSwipe'
import { elsewhereLabelKey } from '@/sync/assistant'
import LiveClock from '@/components/LiveClock.vue'
import StopIcon from '@/components/icons/StopIcon.vue'
import type { TimeEntry } from '@/domain/types'
import { clockNow } from '@/utils/clock'

// The phone's running timers, in a sheet the floating bar opens: the task it
// shows and every one tracked alongside it (the cards' plus button), each with
// its live share and its own stop. Slides up from the bar; swipe down, the
// backdrop or Back puts it away.
defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const timer = useTimerStore()
const tasks = useTasksStore()
const projects = useProjectsStore()
const controls = reactive(useTimerControls())
const goToTask = useGoToTask()
const { t } = useI18n()

// one rAF "now" for every clock in the list
const { elapsedMs } = useElapsed(() => (timer.runningEntries.length ? 0 : null))
const now = computed(() => {
  void elapsedMs.value
  return clockNow()
})

function titleFor(taskId: string): string {
  return tasks.lookup.get(taskId)?.title ?? t('common.unnamedTask')
}
function colorFor(taskId: string): string {
  const projectId = tasks.lookup.get(taskId)?.projectId
  return (projectId && projects.lookup.get(projectId)?.color) || 'var(--primary)'
}
// claimed by another device: stoppable here, but its time is written there
const elsewhere = (e: TimeEntry) => e.ownerDeviceId !== null && !ownedByThisDevice(e)

function openTask(taskId: string) {
  emit('close')
  goToTask(taskId)
}
async function stopOne(id: string) {
  await timer.stop(id)
  await controls.refresh()
  if (timer.runningEntries.length === 0) emit('close')
}
async function stopAll() {
  await controls.stopAll()
  emit('close')
}

const head = ref<HTMLElement | null>(null)
const swipe = useSwipe(head, { down: () => emit('close') })
</script>

<template>
  <Transition name="sheet">
    <div
      v-if="open"
      class="sheet-scrim"
      data-test="running-sheet-scrim"
      @click.self="emit('close')"
    >
      <section
        class="sheet"
        role="dialog"
        aria-modal="true"
        :aria-label="$t('top.runningTitle')"
        data-test="running-sheet"
        :style="{ transform: swipe.offset.value.y ? `translateY(${swipe.offset.value.y}px)` : '' }"
      >
        <!-- the swipe down lives on the head, so a long list still scrolls -->
        <header ref="head" class="sheet-head">
          <span class="grabber" aria-hidden="true" />
          <h2 class="sheet-title">{{ $t('top.runningTitle') }}</h2>
        </header>
        <p v-if="timer.runningEntries.length > 1" class="hint">{{ $t('top.splitHint') }}</p>
        <ul v-if="timer.runningEntries.length" class="rows">
          <li v-for="e in timer.runningEntries" :key="e.id" class="row" data-test="running-row">
            <span class="dot" :style="{ background: colorFor(e.taskId) }" />
            <button
              type="button"
              class="row-name"
              :title="$t('top.openTask')"
              @click="openTask(e.taskId)"
            >
              {{ titleFor(e.taskId) }}
              <small v-if="elsewhere(e)" class="elsewhere" data-test="running-elsewhere">{{
                $t(elsewhereLabelKey(e))
              }}</small>
            </button>
            <LiveClock class="row-clock" :ms="timer.liveCreditedFor(e.id, now)" />
            <button
              type="button"
              class="row-stop"
              data-test="running-stop"
              :title="$t('top.stopTimer')"
              :aria-label="$t('top.stopTimer')"
              @click="stopOne(e.id)"
            >
              <StopIcon :size="24" />
            </button>
          </li>
        </ul>
        <p v-else class="hint">{{ $t('top.noTimer') }}</p>
        <button
          v-if="controls.anyRunning && timer.runningEntries.length > 1"
          type="button"
          class="stop-all"
          data-test="running-stop-all"
          @click="stopAll"
        >
          {{ $t('top.stopAll') }}
        </button>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.sheet-scrim {
  position: fixed;
  inset: 0;
  z-index: 65; /* over the floating bar (45) and the sidebar panel (59) */
  display: flex;
  align-items: flex-end;
  background: rgba(20, 28, 44, 0.35);
}
.sheet {
  width: 100%;
  max-height: 75vh;
  overflow-y: auto;
  padding: var(--space-2) var(--space-4) calc(var(--space-4) + var(--gutter));
  background: var(--surface);
  border-top: 1px solid var(--border);
  border-radius: 16px 16px 0 0;
  box-shadow: 0 -8px 24px rgba(20, 30, 50, 0.18);
  transition: transform 0.12s ease;
}
.sheet-head {
  padding-top: var(--space-1);
  touch-action: none; /* the swipe down is ours, not the page's scroll */
}
.grabber {
  display: block;
  width: 36px;
  height: 4px;
  margin: 0 auto var(--space-3);
  border-radius: 2px;
  background: var(--border);
}
.sheet-title {
  margin: 0 0 var(--space-2);
  font-size: 1rem;
}
.hint {
  margin: 0 0 var(--space-2);
  font-size: 0.8rem;
  color: var(--text-muted);
}
.rows {
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 48px;
  border-bottom: 1px solid var(--border);
}
.dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}
.row-name {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: var(--space-2) 0;
  border: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}
.elsewhere {
  color: var(--text-muted);
  font-size: 0.75rem;
}
.row-clock {
  flex: none;
  color: var(--primary);
  --seg-height: 14px;
}
.row-stop {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.row-stop:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.stop-all {
  width: 100%;
  margin-top: var(--space-3);
  min-height: 44px;
}
/* slides up from the bar, over a backdrop that fades in */
.sheet-enter-active,
.sheet-leave-active {
  transition: background 0.28s ease;
}
.sheet-enter-active .sheet,
.sheet-leave-active .sheet {
  transition: transform 0.28s cubic-bezier(0.32, 0.72, 0, 1);
}
.sheet-enter-from,
.sheet-leave-to {
  background: transparent;
}
.sheet-enter-from .sheet,
.sheet-leave-to .sheet {
  transform: translateY(100%);
}
@media (prefers-reduced-motion: reduce) {
  .sheet-enter-active,
  .sheet-leave-active,
  .sheet-enter-active .sheet,
  .sheet-leave-active .sheet {
    transition: none;
  }
}
</style>
