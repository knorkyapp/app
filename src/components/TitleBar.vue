<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ListPlus, Menu, Settings } from '@lucide/vue'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useEntriesStore } from '@/stores/entries'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import { useUiStore } from '@/stores/ui'
import { useTaskScope } from '@/composables/useTaskScope'
import { useWindowControls } from '@/composables/useWindowControls'
import { useSidebarMode } from '@/composables/useSidebarMode'
import { topBarFit, useTitleBarPlayerBox } from '@/composables/useTitleBarPlayerBox'
import { useCommandRegistry } from '@/composables/useKeymap'
import { useCreateTask, type NewTaskPayload } from '@/composables/useCreateTask'
import { restoreScope } from '@/composables/useScopeRestore'
import { runCommand } from '@/keymap/commands'
import { todayRange } from '@/utils/datetime'
import TaskSearch from '@/components/TaskSearch.vue'
import AppMenu from '@/components/AppMenu.vue'
import AppBrand from '@/components/AppBrand.vue'
import TaskModal from '@/components/TaskModal.vue'
import NowPlaying from '@/components/NowPlaying.vue'
import BreakButton from '@/components/BreakButton.vue'
import TodayTotal from '@/components/TodayTotal.vue'
import SkeletonArea from '@/components/skeleton/SkeletonArea.vue'
import SkeletonBone from '@/components/skeleton/SkeletonBone.vue'
import UserMenu from '@/components/UserMenu.vue'
import ContextSwitcher from '@/components/ContextSwitcher.vue'
import WindowControls from '@/components/WindowControls.vue'
import AppTooltip from '@/components/ui/AppTooltip.vue'
import { useShortcut } from '@/composables/useShortcut'
import { useAccountStore } from '@/stores/account'
import { isDefaultProject } from '@/domain/defaultProject'
import BaseButton from '@/components/ui/BaseButton.vue'

const { t } = useI18n()
const addTaskShortcut = useShortcut('task.new')
const settingsShortcut = useShortcut('nav.settings')
const timer = useTimerStore()
const tasks = useTasksStore()
const entries = useEntriesStore()
const projects = useProjectsStore()
const clients = useClientsStore()
const workspaces = useWorkspacesStore()
const view = useViewStore()
const ui = useUiStore()
const account = useAccountStore()
// On a phone the burger opens the sidebar: the app menu only repeats Settings
// there, which has its own button on the right.
const sidebarMode = useSidebarMode()

const { desktop } = useWindowControls()

// the running-task player sits over the page column, clear of both ends' controls
const barEl = ref<HTMLElement | null>(null)
const leftEl = ref<HTMLElement | null>(null)
const rightEl = ref<HTMLElement | null>(null)
const playerBox = useTitleBarPlayerBox(barEl, leftEl, rightEl)
// Decided by the room the middle box has, not by the window's width: the
// controls either side (the desktop app's window buttons among them) take
// what they take. Tight, today's total drops its words; tighter, the running
// task floats above the status bar, as on a phone, and the total joins the
// controls on the right.
const fit = computed(() => (sidebarMode.isPhone.value ? 'float' : topBarFit(playerBox.width.value)))
const inBar = computed(() => fit.value !== 'float')
watch(inBar, (v) => ui.setPlayerFloats(!v), { immediate: true })

async function onTimerChanged() {
  await Promise.all([entries.load(todayRange()), tasks.loadTotals(), tasks.loadAll()])
}

// global Add Task modal: opens on what the tasks page shows — the selected
// client's projects, or the selected project without a client
const { scopedProjects } = useTaskScope()
const modalPreselect = computed(() => {
  const sel = view.selectedProjectId
  if (sel !== 'all' && scopedProjects.value.some((p) => p.id === sel)) return sel
  // a client's first real project; with none, the dialog picks "No project"
  return scopedProjects.value.find((p) => !isDefaultProject(p))?.id ?? ''
})
// the button and the task.new command (Ctrl+N) share this one guard via the
// command's `enabled`, so they can never disagree about whether there's
// anywhere to put a new task
const { commands } = useCommandRegistry()
const canAddTask = computed(() => commands.get('task.new')?.enabled?.() ?? true)
// says why the button is off, when it is
const addTaskLabel = computed(() =>
  canAddTask.value ? t('top.addATask') : t('top.createProjectFirst'),
)
function openTaskModal() {
  runCommand(commands.get('task.new'), 'task.new')
}
const { createTask: createTaskFromDialog } = useCreateTask(() => ui.closeAddTask())
async function createTask(payload: NewTaskPayload) {
  if (!(await createTaskFromDialog(payload))) return // the toast said why; keep the dialog
  ui.closeAddTask()
  await tasks.loadAll()
}

// Until the timers and their tasks are read, the player's place holds a
// skeleton: an empty set would say "no timer running" for a moment first.
const firstLoadDone = ref(false)
onMounted(async () => {
  try {
    await Promise.all([
      timer.init(),
      tasks.loadAll(),
      tasks.loadTotals(),
      projects.load(),
      clients.load(),
      entries.load(todayRange()),
    ])
  } finally {
    firstLoadDone.value = true
  }
})
</script>

<template>
  <header ref="barEl" class="titlebar" data-tauri-drag-region>
    <!-- left: burger menu (on a phone: the sidebar; on the web's wide screen
         none — the app menu there only repeats the settings icon), then the
         logo, which leads back to the client or project last worked in -->
    <div ref="leftEl" class="tb-left" data-tauri-drag-region>
      <AppTooltip v-if="sidebarMode.isPhone.value" :label="$t('nav.menu')">
        <BaseButton
          variant="plain"
          class="tb-icon-btn"
          data-test="open-sidebar"
          :aria-label="$t('nav.menu')"
          :aria-expanded="ui.drawerOpen"
          @click="sidebarMode.toggle()"
        >
          <Menu :size="20" />
        </BaseButton>
      </AppTooltip>
      <AppMenu v-else-if="desktop" />
      <AppTooltip :label="$t('top.backToWork')">
        <RouterLink
          to="/"
          class="tb-brand"
          :class="{ wordmark: !sidebarMode.isPhone.value }"
          data-test="titlebar-brand"
          :aria-label="$t('top.backToWork')"
          @click="restoreScope()"
        >
          <AppBrand :compact="sidebarMode.isPhone.value" class="tb-brand-mark" />
        </RouterLink>
      </AppTooltip>
      <ContextSwitcher v-if="sidebarMode.isPhone.value" />
    </div>

    <!-- running-task player wrapped in a page-shaped box (same max-width, centered
         over the content region) so it lines up with the page; overlaid so the
         side controls don't shift. -->
    <div
      v-if="inBar"
      class="tb-running"
      data-test="titlebar-running"
      :style="{ left: `${playerBox.left.value}px`, right: `${playerBox.right.value}px` }"
    >
      <div class="tb-running-inner">
        <template v-if="firstLoadDone">
          <NowPlaying @changed="onTimerChanged" />
          <TodayTotal :compact="fit === 'compact'" />
        </template>
        <SkeletonArea v-else class="tb-skeleton">
          <SkeletonBone width="14rem" height="2rem" round />
          <SkeletonBone width="5rem" height="0.9rem" />
        </SkeletonArea>
      </div>
    </div>

    <!-- right: search + break + add task + settings + window controls; with the
         running task floating (a phone, a narrow window), today's total too.
         A phone, signed in, gets a user menu (Settings, Sign out) instead of
         the settings icon. -->
    <div ref="rightEl" class="tb-right">
      <TodayTotal v-if="!inBar" compact />
      <TaskSearch />
      <!-- with the player floating, the cup goes with it -->
      <BreakButton v-if="inBar" />
      <AppTooltip :label="addTaskLabel" :shortcut="addTaskShortcut.text.value">
        <BaseButton
          variant="plain"
          class="tb-icon-btn"
          data-test="open-add-task"
          :disabled="!canAddTask"
          :aria-label="addTaskLabel"
          :aria-keyshortcuts="addTaskShortcut.aria.value"
          @click="openTaskModal"
        >
          <ListPlus :size="20" />
        </BaseButton>
      </AppTooltip>

      <UserMenu v-if="sidebarMode.isPhone.value && account.signedIn" />
      <AppTooltip v-else :label="$t('nav.settings')" :shortcut="settingsShortcut.text.value">
        <RouterLink
          to="/settings"
          class="tb-icon-btn"
          data-test="titlebar-settings"
          :aria-label="$t('nav.settings')"
          :aria-keyshortcuts="settingsShortcut.aria.value"
        >
          <Settings :size="20" />
        </RouterLink>
      </AppTooltip>

      <WindowControls v-if="desktop" />
    </div>

    <TaskModal
      v-if="ui.addTaskOpen"
      :clients="clients.items"
      :projects="projects.items"
      :workspaces="workspaces.items"
      :preset-workspace-id="view.selectedWorkspaceId ?? undefined"
      :preset-client-id="view.selectedClientId ?? undefined"
      :preset-project-id="modalPreselect"
      @create="createTask"
      @close="ui.closeAddTask()"
    />
  </header>
</template>

<style scoped>
.titlebar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  /* The bar is 50px, but the white top gutter below it (--gutter) blends in, so
     the eye reads a ~58px band and the centered content looks high. Grow the bar
     by --gutter and pull it back with a negative bottom margin: its white now
     covers that gutter and its content centers across the whole visual band,
     while the content well below stays exactly where it was. flex: 0 0 keeps the
     height from being squeezed by content pressure (tall pages / scrollbar reflow).
     position: relative (above) keeps the bar painting over the overlapped gutter. */
  flex: 0 0 calc(50px + var(--gutter));
  height: calc(50px + var(--gutter));
  margin-bottom: calc(-1 * var(--gutter));
  background: var(--surface);
}
.tb-left {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: 100%;
  min-width: 0;
}
.tb-brand {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  padding: var(--space-1);
  border-radius: var(--radius);
}
/* room at the sides: the wordmark's "y" ends right at the drawing's edge
   (a phone shows only the round logo, and needs the width) */
.tb-brand.wordmark {
  padding: var(--space-1) var(--space-2);
}
/* with no burger before it (the web, wide): the logo on the sidebar rows'
   edge below, 20px in (16px less the wider padding) */
.tb-brand:first-child {
  margin-left: calc(var(--space-4) - var(--space-1));
}
.tb-brand:hover {
  background: var(--surface-hover);
}
.tb-brand-mark {
  height: 28px;
}
.tb-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
  height: 100%;
}
/* The middle box is the page's own box (useTitleBarPlayerBox measures it), so
   the running task sits in line with the page's left edge and today's total
   with its right edge. Worked out from the sidebar's width instead, the box
   missed the page by its margin and padding and ran on under the right-hand
   controls. Narrowed where it would reach under the controls at either end.
   Overlaid + pointer-events so those controls keep their places and stay
   clickable. */
.tb-running {
  position: absolute;
  top: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  pointer-events: none;
}
.tb-running-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  width: 100%;
  min-width: 0;
}
.tb-running-inner > * {
  pointer-events: auto;
}
/* where the player and today's total will be, at either end */
.tb-skeleton {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

/* ---- round icon actions: add task, settings (borderless, lean) ---- */
.tb-icon-btn {
  width: 38px;
  height: 38px;
  flex: 0 0 auto;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.tb-icon-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}
.tb-icon-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.tb-icon-btn.router-link-active {
  color: var(--primary);
}

/* A phone: the player floats at the foot instead (FloatingPlayer), so the bar
   holds the burger and the actions, a little tighter. */
@media (max-width: 640px) {
  .titlebar {
    gap: var(--space-1);
    padding: 0 var(--space-1);
  }
  .tb-right {
    gap: 0;
  }
  .tb-icon-btn {
    width: 34px;
    height: 34px;
  }
}
</style>
