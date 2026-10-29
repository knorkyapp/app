<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { runsElsewhere, useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useElapsed } from '@/composables/useElapsed'
import { useTimerControls } from '@/composables/useTimerControls'
import { useGoToTask } from '@/composables/useGoToTask'
import { useTaskTotal } from '@/composables/useTaskTotal'
import { useFormat } from '@/composables/useFormat'
import { useSwipe } from '@/composables/useSwipe'
import { elsewhereLabelKey } from '@/sync/assistant'
import LiveClock from '@/components/LiveClock.vue'
import StopIcon from '@/components/icons/StopIcon.vue'
import { clockNow } from '@/utils/clock'

// The phone's running timers, in a sheet the floating bar opens: the task it
// shows and every one tracked alongside it (the cards' plus button), each with
// its live share and its own stop. While the group is paused, the tasks the
// bar's play would resume instead, each with its own play and its total, and
// Resume all. Slides up from the bar; swipe down, the backdrop or Back puts it
// away.
defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const timer = useTimerStore()
const tasks = useTasksStore()
const projects = useProjectsStore()
const controls = reactive(useTimerControls())
const goToTask = useGoToTask()
const { taskTotalMs } = useTaskTotal()
const fmt = useFormat()
const { t } = useI18n()

// paused: nothing runs, and the bar's play would resume these
const paused = computed(() => !controls.anyRunning && controls.resumeIds.length > 0)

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
// one task out of the paused group, on its own
async function playOne(taskId: string) {
  await timer.start(taskId, '')
  await controls.refresh()
  emit('close')
}
// the whole group, as the bar's play does
async function resumeAll() {
  await controls.toggle()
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
        :aria-label="$t(paused ? 'top.pausedTitle' : 'top.runningTitle')"
        data-test="running-sheet"
        :style="{ transform: swipe.offset.value.y ? `translateY(${swipe.offset.value.y}px)` : '' }"
      >
        <!-- the swipe down lives on the head, so a long list still scrolls -->
        <header ref="head" class="sheet-head">
          <span class="grabber" aria-hidden="true" />
          <h2 class="sheet-title">
            {{ $t(paused ? 'top.pausedTitle' : 'top.runningTitle') }}
          </h2>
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
              <small v-if="runsElsewhere(e)" class="elsewhere" data-test="running-elsewhere">{{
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
        <ul v-else-if="paused" class="rows">
          <li v-for="id in controls.resumeIds" :key="id" class="row" data-test="paused-row">
            <span class="dot hollow" :style="{ borderColor: colorFor(id) }" />
            <button
              type="button"
              class="row-name"
              :title="$t('top.openTask')"
              @click="openTask(id)"
            >
              {{ titleFor(id) }}
            </button>
            <span class="row-total" :title="$t('tasks.totalTracked')">
              <span class="sigma">Σ</span>{{ fmt.duration(taskTotalMs(id, now)) }}
            </span>
            <button
              type="button"
              class="row-play"
              data-test="paused-play"
              :title="$t('tasks.startTimer')"
              :aria-label="$t('tasks.startTimer')"
              @click="playOne(id)"
            >
              <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
                <polygon
                  points="9,6.5 17.5,12 9,17.5"
                  stroke="currentColor"
                  stroke-width="2.4"
                  stroke-linejoin="round"
                />
              </svg>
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
        <button
          v-if="paused && controls.resumeIds.length > 1"
          type="button"
          class="stop-all"
          data-test="paused-resume-all"
          @click="resumeAll"
        >
          {{ $t('top.resumeAll') }}
        </button>
      </section>
    </div>
  </Transition>
</template>

<style scoped src="./sheet.css"></style>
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
