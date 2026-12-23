<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { useTimerStore } from '@/stores/timer'
import { useBreaksStore } from '@/stores/breaks'
import { useWorkingDaysStore } from '@/stores/workingDays'
import { useAgentActivityStore } from '@/stores/agentActivity'
import { useDeviceStore } from '@/stores/device'
import { useSettingsStore } from '@/stores/settings'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useSavedViewsStore } from '@/stores/savedViews'
import { useAccountStore } from '@/stores/account'
import { usePlanStore } from '@/stores/plan'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { useUpdateStore } from '@/stores/update'
import { useDatabaseStatus } from '@/composables/useDatabaseStatus'
import { useTimePrompt } from '@/composables/useTimePrompt'
import { useTimerSafety } from '@/composables/useTimerSafety'
import { useServerClock } from '@/composables/useServerClock'
import { useDesktopTaskbar } from '@/composables/useDesktopTaskbar'
import { useFirstSyncGate } from '@/composables/useFirstSyncGate'
import { useSidebarWidth } from '@/composables/useSidebarWidth'
import { useIsPhone } from '@/composables/useIsPhone'
import { useNoteUnloadGuard, useSaveNotesOnQuit } from '@/notes/quitSave'
import { useTrayIndicator } from '@/composables/useTrayIndicator'
import { useTabIndicator } from '@/composables/useTabIndicator'
import { useTrayLabels } from '@/composables/useTrayLabels'
import { useLongTimerNotice } from '@/composables/useLongTimerNotice'
import { useKeymap } from '@/composables/useKeymap'
import { useBackupScheduler } from '@/composables/useBackupScheduler'
import { usePendingLinkFill } from '@/composables/usePendingLinkFill'
import { useIssueStatusSync } from '@/composables/useIssueStatusSync'
import { useScopeRestore } from '@/composables/useScopeRestore'
import { useTasksViewInAddress } from '@/composables/useTasksViewInAddress'
import { useDemoMode } from '@/composables/useDemoMode'
import { useTimerAnnouncements } from '@/composables/useTimerAnnouncements'
import LiveAnnouncer from '@/components/LiveAnnouncer.vue'
import DbErrorScreen from '@/components/DbErrorScreen.vue'
import IdleDialog from '@/components/IdleDialog.vue'
import SchemaUpgradeDialog from '@/components/SchemaUpgradeDialog.vue'
import PlanDialogs from '@/components/plan/PlanDialogs.vue'
import ShortcutsDialog from '@/components/ShortcutsDialog.vue'
import PageView from '@/components/PageView.vue'
import { isSettingsPath } from '@/router/settingsModal'
import SyncPausedBanner from '@/components/SyncPausedBanner.vue'
import CatchUpSkeleton from '@/components/sync/CatchUpSkeleton.vue'
import { getRepository, isMemoryDemo, isTauri } from '@/storage'
import OtherTabNotice from '@/components/OtherTabNotice.vue'
import SkipLink from '@/components/SkipLink.vue'
import TitleBar from '@/components/TitleBar.vue'
import StatusBar from '@/components/StatusBar.vue'
import SidePanel from '@/components/panel/SidePanel.vue'
import RightBar from '@/components/RightBar.vue'
import ToastHost from '@/components/ToastHost.vue'
import { TooltipProvider } from 'reka-ui'
import WindowResizeGrips from '@/components/WindowResizeGrips.vue'
import AppSidebar from '@/components/sidebar/AppSidebar.vue'
import FloatingPlayer from '@/components/FloatingPlayer.vue'
import DemoBanner from '@/components/demo/DemoBanner.vue'
import DemoWelcomeDialog from '@/components/demo/DemoWelcomeDialog.vue'
import { createLogger } from '@/utils/log'
import { tookFreshUpdateMarker } from '@/utils/updateMarker'
import { hasStoredSession } from '@/sync/web/webStorage'
import { useTelemetry } from '@/composables/useTelemetry'
import { useAiChatSettings } from '@/ai/aiChatSettings'

const log = createLogger('app')

const clients = useClientsStore()
const ui = useUiStore()
const timer = useTimerStore()
const breaks = useBreaksStore()
const workingDays = useWorkingDaysStore()
const agentActivity = useAgentActivityStore()
const device = useDeviceStore()
const settings = useSettingsStore()
const aiChatSettings = useAiChatSettings()
const projects = useProjectsStore()
const savedViews = useSavedViewsStore()
const account = useAccountStore()
const plan = usePlanStore()
const sync = useSyncStore()
const updates = useUpdateStore()

const { dbError, dbPath, dbMoveResult, schemaAhead } = useDatabaseStatus()
// Before the heartbeat below: it reads the previous session's last beat.
const timePrompt = useTimePrompt()
const { prompt } = timePrompt
useTimerSafety()
useServerClock()
const taskbar = useDesktopTaskbar()
const firstSync = useFirstSyncGate()
const sidebar = useSidebarWidth()
const isPhone = useIsPhone()
// the settings are a modal over the page: PageView keeps that page behind it
const route = useRoute()
const settingsOpen = computed(() => isSettingsPath(route.path))
// The signed-out web app keeps nothing: it says so, and offers an account.
const { demo, welcomeOpen } = useDemoMode()

// Running indicator badge on the taskbar overlay and the system tray, or on
// the browser tab's title and icon.
useTrayIndicator()
useSaveNotesOnQuit()
useNoteUnloadGuard()
useTabIndicator()
useTrayLabels()
// One system message for a timer that has run for a very long time.
useLongTimerNotice()
// The keybinding dispatcher, the user keymap, OS-global shortcuts and the
// keymap.json watcher — installed exactly once, here.
useKeymap()
// Automatic Super Productivity backups on the user's chosen interval.
useBackupScheduler()
// Imported issue links that wait for Linear or GitHub to be connected.
usePendingLinkFill()
// The trackers' states of the open tasks' issues, for their badges.
useIssueStatusSync()
// Open on the client or project used last — also once a sign-in's download is
// in, which a pick made here at launch would come too early for.
useScopeRestore()
// The tasks page's client, project and tab in its address, for Back and reload.
useTasksViewInAddress()
// Usage statistics and error reports, only with the switches in Settings on.
useTelemetry()
// Screen readers hear a timer or a break start and stop (LiveAnnouncer below).
useTimerAnnouncements()

/** How long a button is pointed at or focused before its tooltip shows (ms). */
const TOOLTIP_DELAY = 600

/** Whether a signed-in web app's copy exists only once its database is open. */
async function startCatchUp(): Promise<void> {
  try {
    await getRepository()
  } catch {
    sync.endCatchUp()
    return // the database error screen says what went wrong
  }
  if (isMemoryDemo()) sync.endCatchUp()
  else sync.beginCatchUp()
}
// Signed in on the web, that wait is certain: from the start, so no page mounts
// and reads its data only to be taken away again.
if (!isTauri() && hasStoredSession()) sync.holdScreens()

onMounted(async () => {
  // First: the settings hold the theme, and until they are read the page shows
  // the light default. On the web they come from localStorage at once, while
  // the database below can take a few seconds to open.
  await settings.load()
  // The signed-in web app opens on the copy its browser kept: the screens wait
  // for the first sync before they show it (sync/catchUp.ts).
  if (!isTauri()) await startCatchUp()
  await aiChatSettings.load()
  // Neither failing may stop the rest of the app from opening: sync sits on
  // top of an app that already works without it, and a broken IPC bridge or a
  // rejected promise here must not become a blank screen. Separate blocks:
  // account.load() failing must not also skip sync.load().
  try {
    await account.load()
  } catch (e) {
    log.error('could not start the account store', e)
  }
  // signed out (or the account unreadable), nothing will sync to wait for
  if (!account.signedIn) sync.endCatchUp()
  try {
    await sync.load() // after the account store
  } catch (e) {
    log.error('could not start the sync store', e)
  }
  await firstSync.openAtLaunch()
  await Promise.all([
    clients.load(),
    clients.loadAll(),
    projects.load(),
    projects.loadAll(),
    // the sidebar lists them per workspace, so they load with the rest of the
    // tree rather than only when the report is opened
    savedViews.load(),
  ])
  // the account's limits, kept from the last check; asks the server again when signed in
  plan.init().catch((e) => log.error('could not start the plan store', e))
  await timer.init()
  await breaks.load()
  await workingDays.load()
  await agentActivity.load()
  await device.load()
  timePrompt.checkClosedGap({ afterUpdate: await tookFreshUpdateMarker() })
  await taskbar.listenForToggle()
  // not awaited: a slow or failed check must not hold up anything else
  void updates.start()
})
</script>

<template>
  <!-- one provider for every tooltip: they share its delay (AppTooltip) -->
  <TooltipProvider :delay-duration="TOOLTIP_DELAY">
    <DbErrorScreen
      v-if="dbError"
      :message="dbError"
      :path="dbPath"
      :move-result="dbMoveResult"
      :ahead="schemaAhead"
    />
    <!-- `dbError === undefined` is "not answered yet" and renders neither branch:
       mounting the shell before the answer arrives lets its children write. -->
    <div
      v-else-if="dbError !== undefined"
      class="shell"
      :class="{ 'player-floats': ui.playerFloats }"
      data-test="app-shell"
      :style="{ '--sidebar-w': `${sidebar.width.value}px` }"
    >
      <SkipLink />
      <TitleBar />
      <div class="app">
        <AppSidebar :width="sidebar.width.value" :drag="sidebar.drag" />
        <main id="main" class="content" tabindex="-1">
          <DemoBanner v-if="demo" />
          <!-- only while the sync server refuses this version; renders nothing otherwise -->
          <SyncPausedBanner />
          <!-- only while a tab the phone has stopped holds the database file -->
          <OtherTabNotice />
          <div class="page-scroll">
            <CatchUpSkeleton v-if="sync.catchingUp" />
            <PageView v-else />
          </div>
        </main>
        <SidePanel />
        <!-- a phone has no room for the rail: the status bar carries its buttons -->
        <RightBar v-if="!isPhone" />
      </div>
      <StatusBar />
      <!-- with no room in the title bar (a phone, a narrow window) the running
         task floats at the foot instead -->
      <FloatingPlayer v-if="ui.playerFloats" />
      <IdleDialog
        v-if="prompt"
        :away-seconds="prompt.awaySeconds"
        :idle-start-iso="prompt.idleStartIso"
        :returned-iso="prompt.returnedIso"
        :reason="prompt.reason"
        :task-titles="prompt.taskTitles"
        @worked="timePrompt.worked"
        @away="timePrompt.wasAway"
        @not-working="timePrompt.notWorking"
      />
      <DemoWelcomeDialog v-if="welcomeOpen" />
      <!-- the web app's launch, held while its changes go up before a rebuild -->
      <SchemaUpgradeDialog />
      <!-- the account's plan: the upgrade window and the sign-in over-limit check -->
      <PlanDialogs />
      <ShortcutsDialog />
      <!-- the settings modal: /settings/… renders settings.vue, which draws it -->
      <RouterView v-if="settingsOpen" />
      <ToastHost />
      <!-- what announce() says; always mounted, so a new message is read -->
      <LiveAnnouncer />
      <WindowResizeGrips />
    </div>
  </TooltipProvider>
</template>

<style scoped>
.shell {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}
.app {
  display: grid;
  /* --sidebar-w (set on .shell: the dragged width, or 60px collapsed) is shared
     with the title bar so its centered content lines up with this content
     column. The two trailing auto columns are the panel and the right rail;
     each collapses to nothing when it renders no element. */
  grid-template-columns: var(--sidebar-w) 1fr auto auto;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  background: var(--surface);
  transition: grid-template-columns 0.16s ease;
}
/* SidePanel.vue toggles this on document.body for the duration of a resize
   drag: the panel occupies one of .app's grid tracks, so without suppressing
   the transition here every drag frame would animate and the panel edge would
   trail the pointer by ~160ms instead of tracking it. */
:global(body.panel-dragging) .app {
  transition: none;
}
.content {
  /* focused by the skip link; no ring around the whole page */
  outline: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  margin: var(--gutter);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
}
.page-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  /* The main content column's scroll region (the panel has its own). The
     gutter is always reserved so pages that scroll (Settings) and pages that
     don't (short Tasks views) lay out identically. */
  scrollbar-gutter: stable;
  padding: var(--space-6);
}
/* the floating player sits over the page's foot: keep the last row clear */
.player-floats .page-scroll {
  padding-bottom: 72px;
}
/* A phone: the sidebar slides in over the content instead of taking a
   column, the rail is gone, and the page keeps a thin margin. */
@media (max-width: 640px) {
  .app {
    grid-template-columns: 1fr auto;
  }
  .page-scroll {
    /* the bottom keeps the last row clear of the floating player */
    padding: var(--space-3) var(--space-2) 72px;
  }
}
</style>
