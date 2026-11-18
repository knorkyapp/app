<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { DialogTitle } from 'reka-ui'
import { runsElsewhere, useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useElapsed } from '@/composables/useElapsed'
import { useTimerControls } from '@/composables/useTimerControls'
import { useGoToTask } from '@/composables/useGoToTask'
import { useTaskTotal } from '@/composables/useTaskTotal'
import { useFormat } from '@/composables/useFormat'
import { useSwipe } from '@/composables/useSwipe'
import ElsewhereMark from './ElsewhereMark.vue'
import LiveClock from '@/components/LiveClock.vue'
import StopIcon from '@/components/icons/StopIcon.vue'
import AppSheet from '@/components/ui/AppSheet.vue'
import { SHEET_LAYER } from '@/components/ui/layers'
import { clockNow } from '@/utils/clock'
import BaseButton from '@/components/ui/BaseButton.vue'

// The phone's running timers, in a sheet the floating bar opens: the task it
// shows and every one tracked alongside it (the cards' plus button), each with
// its live share and its own stop. While the group is paused, the tasks the
// bar's play would resume instead, each with its own play and its total, and
// Resume all. Slides up from the bar; swipe down, the backdrop, Escape or Back
// puts it away.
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
  <AppSheet
    side="bottom"
    :open="open"
    :z-index="SHEET_LAYER"
    overlay-test="running-sheet-scrim"
    data-test="running-sheet"
    :style="{ transform: swipe.offset.value.y ? `translateY(${swipe.offset.value.y}px)` : '' }"
    @close="emit('close')"
  >
    <!-- the swipe down lives on the head, so a long list still scrolls -->
    <header ref="head" class="sheet-head">
      <span class="grabber" aria-hidden="true" />
      <DialogTitle as="h2" class="sheet-title">
        {{ $t(paused ? 'top.pausedTitle' : 'top.runningTitle') }}
      </DialogTitle>
    </header>
    <p v-if="timer.runningEntries.length > 1" class="hint">{{ $t('top.splitHint') }}</p>
    <ul v-if="timer.runningEntries.length" class="rows">
      <li v-for="e in timer.runningEntries" :key="e.id" class="row" data-test="running-row">
        <span class="dot" :style="{ background: colorFor(e.taskId) }" />
        <BaseButton
          variant="plain"
          class="row-name"
          :title="$t('top.openTask')"
          @click="openTask(e.taskId)"
        >
          {{ titleFor(e.taskId) }}
          <ElsewhereMark v-if="runsElsewhere(e)" :entry="e" />
        </BaseButton>
        <LiveClock class="row-clock" :ms="timer.liveCreditedFor(e.id, now)" />
        <BaseButton
          variant="plain"
          class="row-stop"
          data-test="running-stop"
          :title="$t('top.stopTimer')"
          :aria-label="$t('top.stopTimerFor', { title: titleFor(e.taskId) })"
          @click="stopOne(e.id)"
        >
          <StopIcon :size="24" />
        </BaseButton>
      </li>
    </ul>
    <ul v-else-if="paused" class="rows">
      <li v-for="id in controls.resumeIds" :key="id" class="row" data-test="paused-row">
        <span class="dot hollow" :style="{ borderColor: colorFor(id) }" />
        <BaseButton
          variant="plain"
          class="row-name"
          :title="$t('top.openTask')"
          @click="openTask(id)"
        >
          {{ titleFor(id) }}
        </BaseButton>
        <span class="row-total" :title="$t('tasks.totalTracked')">
          <span class="sigma">Σ</span>{{ fmt.duration(taskTotalMs(id, now)) }}
        </span>
        <BaseButton
          variant="plain"
          class="row-play"
          data-test="paused-play"
          :title="$t('tasks.startTimer')"
          :aria-label="$t('tasks.startTimerFor', { title: titleFor(id) })"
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
        </BaseButton>
      </li>
    </ul>
    <p v-else class="hint">{{ $t('top.noTimer') }}</p>
    <BaseButton
      v-if="controls.anyRunning && timer.runningEntries.length > 1"
      variant="plain"
      class="stop-all"
      data-test="running-stop-all"
      @click="stopAll"
    >
      {{ $t('top.stopAll') }}
    </BaseButton>
    <BaseButton
      v-if="paused && controls.resumeIds.length > 1"
      variant="plain"
      class="stop-all"
      data-test="paused-resume-all"
      @click="resumeAll"
    >
      {{ $t('top.resumeAll') }}
    </BaseButton>
  </AppSheet>
</template>

<style scoped src="./sheet.css"></style>
<style scoped>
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
</style>
