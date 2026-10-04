<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Plus, ChevronRight, LayoutDashboard, Settings } from '@lucide/vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { invoke } from '@tauri-apps/api/core'
import { isTauri } from '@/storage'
import { ownedByThisDevice, useTimerStore } from '@/stores/timer'
import { useDeviceStore } from '@/stores/device'
import {
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  useSettingsStore,
} from '@/stores/settings'
import { useClientsStore } from '@/stores/clients'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useSavedViewsStore } from '@/stores/savedViews'
import { useAccountStore } from '@/stores/account'
import { useSyncStore } from '@/stores/sync'
import { useIdleWatcher, type IdleReturn } from '@/composables/useIdleWatcher'
import { useTimerControls } from '@/composables/useTimerControls'
import { mergeAway, shouldPrompt } from '@/composables/idle'
import { useTrayIndicator } from '@/composables/useTrayIndicator'
import { useTimerHeartbeat } from '@/composables/useTimerHeartbeat'
import { useRemoteTimerDiscovery } from '@/composables/useRemoteTimerDiscovery'
import { detectClosedGap, readHeartbeat } from '@/composables/timerHeartbeat'
import { useKeymap } from '@/composables/useKeymap'
import { useBackupScheduler } from '@/composables/useBackupScheduler'
import { useResizeHandle } from '@/composables/useResizeHandle'
import IdleDialog from '@/components/IdleDialog.vue'
import TitleBar from '@/components/TitleBar.vue'
import StatusBar from '@/components/StatusBar.vue'
import SidePanel from '@/components/panel/SidePanel.vue'
import RightBar from '@/components/RightBar.vue'
import ToastHost from '@/components/ToastHost.vue'
import { useToastsStore } from '@/stores/toasts'
import WorkspaceMenu from '@/components/WorkspaceMenu.vue'
import SidebarSavedViews from '@/components/SidebarSavedViews.vue'
import SidebarAccount from '@/components/SidebarAccount.vue'
import ProjectModal from '@/components/ProjectModal.vue'
import { useWindowControls } from '@/composables/useWindowControls'
import type { Client, Workspace } from '@/domain/types'
import { entityGlyph } from '@/utils/glyph'
import { APP_NAME } from '@/config/app'

const router = useRouter()
const route = useRoute()
const clients = useClientsStore()
const ws = useWorkspacesStore()
const view = useViewStore()
const timer = useTimerStore()
const device = useDeviceStore()
const timerControls = useTimerControls()
const settings = useSettingsStore()
const tasks = useTasksStore()
const projects = useProjectsStore()
const savedViews = useSavedViewsStore()
const toasts = useToastsStore()
const account = useAccountStore()
const sync = useSyncStore()
const { t } = useI18n()

// Why the database could not be opened, or null on a healthy launch. When it
// is set, the template shows it instead of the app shell: the shell must never
// mount on top of the throwaway stand-in database the backend opens instead.
//
// `undefined` means the backend has not answered yet and renders nothing.
// Starting at `null` would mount the shell on the first tick, and its
// children's onMounted hooks (workspaces' `ensureDefault` writes a row) would
// run against the stand-in before the answer arrived.
const dbError = ref<string | null | undefined>(undefined)
// Where the file is, so the error screen can point at something the user can
// act on. Settings is unreachable from here — this screen replaces the shell.
const dbPath = ref('')
// How a deferred database move (`set_db_path`, `settings/data.vue`) went at
// the previous launch, if it did not succeed outright. The backend logs the
// detail and returns only a path and which localized sentence to show
// (`settings.dbMoveFailed` / `settings.dbMoveStuck`; see
// `commands::DbMoveResultView` in `src-tauri` for what `stuck` means).
// Read regardless of `dbError`: a failed move and a database that refuses to
// open are independent, and the error screen needs this too.
interface DbMoveResultView {
  path: string
  stuck: boolean
}
const dbMoveResult = ref<DbMoveResultView | null>(null)
onMounted(async () => {
  try {
    dbError.value = await invoke<string | null>('db_error')
  } catch (e) {
    dbError.value = null
    // The web app has no backend and opens no database file: nothing to ask.
    if (!isTauri()) return
    // On the desktop, anything — a dropped handler, a broken IPC — must not be
    // read as "the database is fine" without a trace, or the shell mounts
    // silently over the stand-in.
    if (!/not found/i.test(String(e))) {
      console.error('could not ask the backend whether the database opened', e)
    }
  }
  if (dbError.value) {
    dbPath.value = await invoke<string>('get_db_path').catch(() => '')
  }
  dbMoveResult.value = await invoke<DbMoveResultView | null>('db_move_result').catch(() => null)
  // A toast only when the shell mounts. With `dbError` set, the error screen
  // shows the same fact itself, since ToastHost never mounts behind it.
  if (!dbError.value && dbMoveResult.value) {
    const key = dbMoveResult.value.stuck ? 'settings.dbMoveStuck' : 'settings.dbMoveFailed'
    toasts.show({ message: t(key, { path: dbMoveResult.value.path }) }, 0)
  }
})

// A pending "what to do with this time?" prompt — either the user went idle
// (desktop idle watcher) or the app was closed while a timer kept running.
// keepMs/discardMs are the resulting tracked time on the running task(s) for
// each choice, snapshotted when the prompt opens (Keep = away included,
// Discard = rolled back to when the user stepped away).
type TimePrompt = IdleReturn & { reason: 'idle' | 'closed'; keepMs: number; discardMs: number }
const prompt = ref<TimePrompt | null>(null)

// Tracked time on the running set as of `ts` — mirrors the top-bar pill: the
// combined session for a parallel group, else today's total on the shown task.
function creditedAt(ts: number): number {
  const entries = timer.runningEntries
  if (entries.length === 0) return 0
  if (entries.length >= 2) return timer.totalLiveCreditedMs(ts)
  const p = entries[0]
  const todayMs = (tasks.todayTotals.get(p.taskId) ?? 0) * 1000
  return todayMs + timer.liveCreditedFor(p.id, ts)
}
function buildTimePrompt(e: IdleReturn, reason: 'idle' | 'closed'): TimePrompt {
  const keepMs = creditedAt(Date.now())
  // Idle: the timer ran (and banked) through the away period, so discarding
  // rolls the total back by exactly that away time. Closed: banking stops when
  // the process dies, so the offline gap was never credited and neither choice
  // moves the total — Discard only corrects the entry's end time. (Asking
  // creditedAt for the gap's start would be pointless: liveCreditedMs floors
  // elapsed at zero, so any past instant returns today's value anyway.)
  const discardMs = reason === 'idle' ? Math.max(0, keepMs - e.awaySeconds * 1000) : keepMs
  return { ...e, reason, keepMs, discardMs }
}

// Captured synchronously BEFORE the heartbeat starts overwriting it, so startup
// detection sees the timestamp from the previous session.
const bootHeartbeat = readHeartbeat()

// running indicator badge on the taskbar overlay + system tray (Windows/desktop)
useTrayIndicator()

// install the keybinding dispatcher, load the user keymap, sync OS-global
// shortcuts and watch keymap.json for external edits — exactly once, here.
useKeymap()

// automatic Super Productivity backups on the user's chosen interval
useBackupScheduler()

// reflect running state on the taskbar thumbnail play/stop button
watch(
  () => timer.runningEntries.length > 0,
  async (running) => {
    if (!isTauri()) return
    const { invoke } = await import('@tauri-apps/api/core')
    invoke('thumbbar_update', { running }).catch(() => {})
  },
  { immediate: true },
)

// show the running task in the window title (the taskbar thumbnail caption on hover + Alt+Tab)
const runningTaskTitle = computed(() => {
  const p = timer.primaryEntry
  if (!p) return null
  const title = tasks.lookup.get(p.taskId)?.title ?? 'Task'
  const extra = timer.runningEntries.length - 1
  return extra > 0 ? `${title} +${extra}` : title
})
watch(
  runningTaskTitle,
  async (title) => {
    if (!isTauri()) return
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    getCurrentWindow()
      .setTitle(title ? `● ${title} — ${APP_NAME}` : APP_NAME)
      .catch(() => {})
  },
  { immediate: true },
)

// saved manual order (ids); unknown ids (newly created) sort last, keeping
// creation order via the stable sort. archived stay below active regardless.
function clientOrderIndex(id: string) {
  const i = settings.clientOrder.indexOf(id)
  return i === -1 ? Number.MAX_SAFE_INTEGER : i
}
const sidebarClients = computed(() => {
  const base = settings.showArchivedClients ? clients.allItems : clients.items
  return base.slice().sort((a, b) => {
    if (Number(a.archived) !== Number(b.archived)) return Number(a.archived) - Number(b.archived)
    return clientOrderIndex(a.id) - clientOrderIndex(b.id)
  })
})

// sidebar workspace sections, stacked, each listing its clients. Sorted by the
// saved manual order; unknown ids (newly created) sort last, keeping creation
// order via the stable sort. An archived workspace is still rendered while it
// has a visible client, so archiving a workspace never hides that client.
function workspaceOrderIndex(id: string) {
  const i = settings.workspaceOrder.indexOf(id)
  return i === -1 ? Number.MAX_SAFE_INTEGER : i
}
const sidebarWorkspaces = computed(() =>
  ws.allItems
    .filter((w) => !w.archived || sidebarClients.value.some((c) => c.workspaceId === w.id))
    .slice()
    .sort((a, b) => workspaceOrderIndex(a.id) - workspaceOrderIndex(b.id)),
)
function clientsInWorkspace(wsId: string) {
  return sidebarClients.value.filter((c) => c.workspaceId === wsId)
}
function looseProjectsInWorkspace(wsId: string) {
  return projects.items.filter((p) => p.clientId === null && p.workspaceId === wsId)
}
function isWorkspaceCollapsed(id: string) {
  return settings.collapsedWorkspaceIds.includes(id)
}
function toggleWorkspace(id: string) {
  const set = new Set(settings.collapsedWorkspaceIds)
  if (set.has(id)) set.delete(id)
  else set.add(id)
  settings.collapsedWorkspaceIds = [...set]
}
function pickWorkspace(id: string) {
  view.selectWorkspace(id)
}
function addClientTo(wsId: string) {
  view.selectWorkspace(wsId)
  router.push('/clients/new')
}
const showLooseProjectModal = ref(false)
const looseProjectWorkspaceId = ref<string | null>(null)
function addProjectTo(wsId: string) {
  looseProjectWorkspaceId.value = wsId
  showLooseProjectModal.value = true
}
async function onLooseProjectSubmit(payload: { name: string; color: string }) {
  const wsId = looseProjectWorkspaceId.value
  showLooseProjectModal.value = false
  if (!wsId) return
  const created = await projects.create({
    name: payload.name,
    color: payload.color,
    clientId: null,
    workspaceId: wsId,
  })
  if (created) pickLooseProject(created.id)
}
// drag-and-drop reordering of the sidebar client list
const draggingClientId = ref<string | null>(null)
const dragOverClientId = ref<string | null>(null)

function onClientDragStart(e: DragEvent, c: Client) {
  draggingClientId.value = c.id
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    // Required: without setData the `drop` event never fires in Chromium/WebView2.
    e.dataTransfer.setData('text/plain', c.id)
  }
}
function onClientDragOver(e: DragEvent, c: Client) {
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  if (!draggingClientId.value || draggingClientId.value === c.id) return
  // mirror the drop rule: only paint the insertion indicator when the hovered
  // client is in the same workspace as the dragged one — a cross-workspace
  // target is a no-op on drop, so it shouldn't look droppable either.
  const dragged = clients.lookup.get(draggingClientId.value)
  if (dragged && dragged.workspaceId !== c.workspaceId) return
  dragOverClientId.value = c.id
}
function onClientDragEnd() {
  draggingClientId.value = null
  dragOverClientId.value = null
}
function onClientDrop(target: Client) {
  const dragId = draggingClientId.value
  onClientDragEnd()
  if (!dragId || dragId === target.id) return
  const dragged = clients.lookup.get(dragId)
  // client reorder is scoped to a single workspace — a drop from a different
  // workspace's list is a no-op rather than merging the two groups.
  if (dragged && dragged.workspaceId !== target.workspaceId) return
  const ids = clientsInWorkspace(target.workspaceId).map((c) => c.id)
  const from = ids.indexOf(dragId)
  const to = ids.indexOf(target.id)
  if (from < 0 || to < 0) return
  ids.splice(to, 0, ids.splice(from, 1)[0])
  // persist the full order: reordered visible ids (from this workspace) first,
  // then any ids not currently shown (other workspaces, or hidden while
  // archived), preserving their prior order.
  const shown = new Set(ids)
  const rest = settings.clientOrder.filter((id) => !shown.has(id))
  settings.clientOrder = [...ids, ...rest]
}

// drag-and-drop reordering of the sidebar workspace sections
const draggingWorkspaceId = ref<string | null>(null)
const dragOverWorkspaceId = ref<string | null>(null)

function onWorkspaceDragStart(e: DragEvent, w: Workspace) {
  draggingWorkspaceId.value = w.id
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    // Required: without setData the `drop` event never fires in Chromium/WebView2.
    e.dataTransfer.setData('text/plain', w.id)
  }
}
function onWorkspaceDragOver(e: DragEvent, w: Workspace) {
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  if (draggingWorkspaceId.value && draggingWorkspaceId.value !== w.id)
    dragOverWorkspaceId.value = w.id
}
function onWorkspaceDragEnd() {
  draggingWorkspaceId.value = null
  dragOverWorkspaceId.value = null
}
function onWorkspaceDrop(target: Workspace) {
  const dragId = draggingWorkspaceId.value
  onWorkspaceDragEnd()
  if (!dragId || dragId === target.id) return
  const ids = sidebarWorkspaces.value.map((w) => w.id)
  const from = ids.indexOf(dragId)
  const to = ids.indexOf(target.id)
  if (from < 0 || to < 0) return
  ids.splice(to, 0, ids.splice(from, 1)[0])
  // persist the full order: reordered visible ids first, then any ids not
  // currently shown, preserving their prior order.
  const shown = new Set(ids)
  const rest = settings.workspaceOrder.filter((id) => !shown.has(id))
  settings.workspaceOrder = [...ids, ...rest]
}

// Whether there is still a first-sync gate to resolve. Doubles as a mutex:
// `checkFirstSync` claims it (sets it `false`) synchronously, before its
// `await`, so a second call while the first is in flight does not start a
// concurrent query and possibly create a second default workspace. It is set
// back to `true` only when a check finds the sync still pending.
const waitingForFirstSync = ref(false)
// A status event that arrives while a check is in flight must not start a
// concurrent one (the double-create race above), but its news must not be
// lost either: the in-flight answer may predate it. The watch sets this
// instead of checking, and `checkFirstSync` re-checks once it is free.
let statusChangedWhileChecking = false

async function ensureDefaultWorkspace() {
  const def = await ws.ensureDefault()
  await ws.load()
  if (!view.selectedWorkspaceId) view.selectWorkspace(def.id)
}

/**
 * The one place that asks `sync.firstSyncPending()` and acts on the answer —
 * called both by the launch decision and by the status watch below, so the
 * claim/restore dance around `waitingForFirstSync` only has to be right in
 * one place. Resolves to whether the gate is STILL pending after this call
 * (the launch branch decides from that, not from the flag, which a
 * concurrent re-check may legitimately clear). A no-op resolving `false`
 * unless something has left the gate armed (`waitingForFirstSync === true`).
 */
async function checkFirstSync(): Promise<boolean> {
  if (!waitingForFirstSync.value) return false
  waitingForFirstSync.value = false
  statusChangedWhileChecking = false
  let stillPending: boolean
  try {
    stillPending = await sync.firstSyncPending()
  } catch (e) {
    // A failed check must not block the default forever: a local default is
    // recoverable (it merges or is deleted), no default is a broken app. So
    // create it as if there were no gate; nothing is left to re-check.
    console.error('could not check whether the first sync is still pending', e)
    statusChangedWhileChecking = false
    await ensureDefaultWorkspace()
    return false
  }
  if (stillPending) {
    waitingForFirstSync.value = true
    if (statusChangedWhileChecking) {
      // The answer may already be stale. Ask again now rather than wait for
      // another event that may never come.
      statusChangedWhileChecking = false
      return await checkFirstSync()
    }
    return true
  }
  await ensureDefaultWorkspace()
  return false
}

onMounted(async () => {
  await settings.load()
  // Neither failing may stop the rest of the app from opening: sync is
  // desktop-only sugar on top of an app that already worked without it, and
  // a broken IPC bridge or a rejected promise from the Rust side here must
  // not become a blank screen. Separate blocks: account.load() failing must
  // not also skip sync.load().
  try {
    await account.load()
  } catch (e) {
    console.error('could not start the account store', e)
  }
  try {
    await sync.load() // mounts after the account store
  } catch (e) {
    console.error('could not start the sync store', e)
  }
  // A device mid-first-sync — just signed in, or just rebuilt its database —
  // must not get a locally-created "Default" workspace before the account's
  // own workspaces arrive: it would sit beside them instead of being replaced
  // by them. See "The auto-created Default workspace" in docs/sync.md.
  //
  // Decided with `sync.firstSyncPending()`, a pure DB read, never from the
  // event-driven `sync.status`: the backend's `resume()` at launch is spawned,
  // not awaited, so the in-memory status can still say "off" when this mounts
  // on a signed-in device. `waitingForFirstSync` is armed before the first
  // query is sent, so a completion event arriving meanwhile is re-asked, not
  // lost. An install that never signs in always gets `false`, and so gets its
  // default immediately.
  waitingForFirstSync.value = true
  if (await checkFirstSync()) {
    // Still pending: `checkFirstSync` already restored the flag; just load
    // whatever is already there. `ensureDefaultWorkspace()` runs later,
    // from the watch below, once a check finally says it is done.
    await ws.load()
    await ws.loadAll()
  }
  await Promise.all([
    clients.load(),
    clients.loadAll(),
    projects.load(),
    projects.loadAll(),
    // the sidebar lists them per workspace, so they load with the rest of the
    // tree rather than only when the report is opened
    savedViews.load(),
  ])
  // default to the first client so the app opens on a real client view
  if (!view.selectedClientId && clients.items.length > 0) {
    view.selectClient(clients.items[0].id)
    // keep the active-workspace highlight in sync with the auto-selected client
    view.selectWorkspace(clients.items[0].workspaceId)
  }

  // Safeguard: if a timer was still running when the app was last closed, detect
  // how long it was offline and let the user decide what to do with that time.
  await timer.init()
  // The gap belongs to this machine's timers: this process was the one that
  // stopped writing heartbeats. A timer on another device kept running and kept
  // being banked by its owner, so there is no gap in it to reconcile.
  await device.load()
  const ownedRunning = timer.runningEntries.some(ownedByThisDevice)
  if (ownedRunning) {
    const gap = detectClosedGap(bootHeartbeat, Date.now())
    if (gap) {
      prompt.value = buildTimePrompt(
        { idleStartIso: gap.lastSeenIso, awaySeconds: gap.awaySeconds },
        'closed',
      )
    }
  }
  // taskbar thumbnail button click -> toggle the timer (desktop only)
  if (isTauri()) {
    const { listen } = await import('@tauri-apps/api/event')
    await listen('thumbbar-toggle', async () => {
      await timerControls.toggle() // already reloads entries/tasks
    })
  }
})

// The other half of the gate above: once the first sync after sign-in (or a
// rebuild) finishes, make sure a default workspace exists. That is a no-op
// when the account's own workspaces arrived, and creates one only for an
// empty account. Triggered by `sync.status` changes, but re-asks the same DB
// read as the launch decision before acting. While a check is in flight this
// only records that something happened; two concurrent checks could each see
// "not pending" and each create a default.
watch(
  () => sync.status,
  () => {
    if (!waitingForFirstSync.value) {
      statusChangedWhileChecking = true
      return
    }
    void checkFirstSync()
  },
)

function pickClient(id: string) {
  view.selectClient(id)
  // keep the active workspace section in sync with the selected client
  const c = clients.lookup.get(id)
  if (c) view.selectWorkspace(c.workspaceId)
  if (route.path !== '/') router.push('/')
}

function pickLooseProject(id: string) {
  view.selectLooseProject(id)
  // keep the active workspace section in sync with the selected loose project
  const p = projects.lookup.get(id)
  if (p) view.selectWorkspace(p.workspaceId)
  if (route.path !== '/') router.push('/')
}

useIdleWatcher((e) => {
  // Same rule as the closed-gap prompt above: an idle prompt reconciles this
  // machine's own timer, never one running (and being banked) elsewhere.
  if (!timer.runningEntries.some(ownedByThisDevice)) return
  // An unanswered idle prompt absorbs the new episode instead of being replaced,
  // so away time cannot go missing while the window sits in the tray. A pending
  // app-closed prompt is left alone: its offline gap was never credited, so the
  // two cannot share one keep/discard decision.
  const pending = prompt.value
  if (pending && pending.reason !== 'idle') return
  const away = pending ? mergeAway(pending, e) : e
  if (!shouldPrompt(away.awaySeconds, settings.idleThresholdMinutes)) return
  prompt.value = buildTimePrompt(away, 'idle')
})

// keep a "last seen alive" heartbeat while a timer runs (powers the closed-gap detection)
// and bank running durations on each beat so a crash loses at most one interval of time.
useTimerHeartbeat(
  () => timer.runningEntries.length > 0,
  () => timer.persistRunning(),
)

// Notices another device's timer while this one has none running. The
// heartbeat above only beats while something runs here.
useRemoteTimerDiscovery(
  () => timer.runningEntries.length > 0,
  () => timer.discover(),
)

// Best-effort persist on app-hide / tab-close so the bank is fresh at the gap edge.
function onAppHide(): void {
  if (timer.runningEntries.length > 0) timer.persistRunning().catch(() => {})
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', onAppHide)
  document.addEventListener('visibilitychange', onAppHide)
}
onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('pagehide', onAppHide)
    document.removeEventListener('visibilitychange', onAppHide)
  }
})

// custom (borderless) window: edge grips drive resizing on desktop
const { desktop, startResize } = useWindowControls()

// how much away time to drop: the credited idle period for the idle case, none
// for the app-closed case (that offline gap was never credited).
function awayMsToDrop(p: TimePrompt): number {
  return p.reason === 'idle' ? p.awaySeconds * 1000 : 0
}
async function onKeep() {
  prompt.value = null
}
async function onDiscard() {
  if (prompt.value)
    await timer.discardIdleAndResumeAll(prompt.value.idleStartIso, awayMsToDrop(prompt.value))
  prompt.value = null
}

// ---- the sidebar's dragged width ----
// Only the expanded sidebar resizes; collapsed it is a fixed icon column.
// Same gesture as the right panel (useResizeHandle), mirrored: the handle is
// on the sidebar's right edge, so dragging right widens it.
function clampSidebarWidth(next: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, next))
}
const sidebarDrag = useResizeHandle({
  width: () => settings.sidebarWidth,
  clamp: clampSidebarWidth,
  commit: (next) => (settings.sidebarWidth = next),
  direction: 1,
})
const sidebarWidth = computed(() => {
  if (settings.sidebarCollapsed) return SIDEBAR_COLLAPSED_WIDTH
  return Math.round(sidebarDrag.dragWidth.value ?? settings.sidebarWidth)
})
</script>

<template>
  <div v-if="dbError" class="db-error" role="alert">
    <h1>{{ $t('dbError.title') }}</h1>
    <p class="db-error__message">{{ dbError }}</p>
    <p>{{ $t('dbError.hint') }}</p>
    <p v-if="dbPath" class="db-error__path">
      <span>{{ $t('dbError.path') }}</span>
      <code>{{ dbPath }}</code>
    </p>
    <!-- This screen replaces the shell, so ToastHost (below) never mounts
         while it is showing — the move-result notice has to appear here
         directly instead, or it would never be seen at all. -->
    <p v-if="dbMoveResult" class="db-error__move">
      {{
        $t(dbMoveResult.stuck ? 'settings.dbMoveStuck' : 'settings.dbMoveFailed', {
          path: dbMoveResult.path,
        })
      }}
    </p>
  </div>
  <!-- `dbError === undefined` is "not answered yet" and renders neither branch:
       mounting the shell before the answer arrives lets its children write. -->
  <div
    v-else-if="dbError !== undefined"
    class="shell"
    data-test="app-shell"
    :style="{ '--sidebar-w': `${sidebarWidth}px` }"
  >
    <TitleBar />
    <div class="app" :class="{ collapsed: settings.sidebarCollapsed }">
      <aside class="sidebar" :class="{ collapsed: settings.sidebarCollapsed }">
        <nav>
          <RouterLink to="/dashboard" class="navlink" :title="$t('nav.dashboard')">
            <LayoutDashboard :size="16" />
            <span class="label">{{ $t('nav.dashboard') }}</span>
          </RouterLink>
          <button
            class="add-ws-top"
            data-test="add-workspace-btn"
            :title="$t('workspace.new')"
            @click="router.push('/workspaces/new')"
          >
            <Plus :size="16" />
          </button>
        </nav>

        <div class="workspaces">
          <p v-if="sidebarWorkspaces.length === 0" class="muted empty-hint label">
            {{ $t('nav.addWorkspaceHint') }}
          </p>
          <div v-for="w in sidebarWorkspaces" :key="w.id" class="ws-section">
            <div
              class="section-head ws-head"
              :class="{
                dragging: draggingWorkspaceId === w.id,
                'drag-over': dragOverWorkspaceId === w.id,
              }"
              :data-test="`workspace-link-${w.id}`"
              draggable="true"
              role="button"
              tabindex="0"
              @click="pickWorkspace(w.id)"
              @keydown.enter.prevent="pickWorkspace(w.id)"
              @keydown.space.prevent="pickWorkspace(w.id)"
              @dragstart="onWorkspaceDragStart($event, w)"
              @dragover.prevent="onWorkspaceDragOver($event, w)"
              @drop.prevent="onWorkspaceDrop(w)"
              @dragend="onWorkspaceDragEnd"
            >
              <div class="ws-main">
                <span class="ws-label">
                  <span class="label ws-name">{{ w.name }}</span>
                  <button
                    class="ws-toggle"
                    :aria-expanded="!isWorkspaceCollapsed(w.id)"
                    :title="w.name"
                    :data-test="`workspace-toggle-${w.id}`"
                    @click.stop="toggleWorkspace(w.id)"
                  >
                    <ChevronRight
                      class="chevron"
                      :class="{ open: !isWorkspaceCollapsed(w.id) }"
                      :size="14"
                    />
                  </button>
                </span>
              </div>
              <div class="ws-actions">
                <WorkspaceMenu
                  :workspace-id="w.id"
                  @add-project="addProjectTo(w.id)"
                  @add-client="addClientTo(w.id)"
                />
              </div>
            </div>
            <div v-if="!isWorkspaceCollapsed(w.id)" class="clients">
              <div
                v-for="c in clientsInWorkspace(w.id)"
                :key="c.id"
                class="custrow"
                :class="{
                  active: view.selectedClientId === c.id,
                  archived: c.archived,
                  dragging: draggingClientId === c.id,
                  'drag-over': dragOverClientId === c.id,
                }"
              >
                <button
                  class="custlink"
                  :title="c.name"
                  draggable="true"
                  data-test="client-link"
                  @click="pickClient(c.id)"
                  @dragstart="onClientDragStart($event, c)"
                  @dragover.prevent="onClientDragOver($event, c)"
                  @drop.prevent="onClientDrop(c)"
                  @dragend="onClientDragEnd"
                >
                  <span class="dot" :style="{ background: c.color }">{{
                    entityGlyph(c.name, c.icon)
                  }}</span>
                  <span class="custname label">{{ c.name }}</span>
                </button>
                <RouterLink
                  class="cog"
                  :to="`/client/${c.id}/edit`"
                  :title="$t('client.settings')"
                  :aria-label="$t('client.settings')"
                  :data-test="`client-settings-${c.id}`"
                >
                  <Settings :size="14" />
                </RouterLink>
              </div>
              <p v-if="clientsInWorkspace(w.id).length === 0" class="muted empty-hint label">
                {{ $t('workspace.emptyClients') }}
              </p>
              <div
                v-for="p in looseProjectsInWorkspace(w.id)"
                :key="p.id"
                class="custrow loose-project"
                :class="{ active: view.selectedLooseProjectId === p.id }"
              >
                <button
                  class="custlink"
                  :title="p.name"
                  :data-test="`loose-project-link-${w.id}`"
                  @click="pickLooseProject(p.id)"
                >
                  <span class="dot" :style="{ background: p.color }">{{
                    entityGlyph(p.name)
                  }}</span>
                  <span class="custname label">{{ p.name }}</span>
                </button>
                <RouterLink
                  class="cog"
                  :to="`/project/${p.id}/edit`"
                  :title="$t('project.settings')"
                  :aria-label="$t('project.settings')"
                  :data-test="`project-settings-${p.id}`"
                >
                  <Settings :size="14" />
                </RouterLink>
              </div>
              <SidebarSavedViews :workspace-id="w.id" />
            </div>
          </div>
        </div>
        <SidebarAccount :collapsed="settings.sidebarCollapsed" />
        <!-- the seam to the content: drag (or arrow keys) to set the width -->
        <div
          v-if="!settings.sidebarCollapsed"
          class="sidebar-handle"
          data-test="sidebar-resize"
          role="separator"
          tabindex="0"
          aria-orientation="vertical"
          :aria-label="$t('nav.resizeSidebar')"
          :aria-valuenow="sidebarWidth"
          :aria-valuemin="SIDEBAR_MIN_WIDTH"
          :aria-valuemax="SIDEBAR_MAX_WIDTH"
          @pointerdown="sidebarDrag.onPointerDown"
          @keydown="sidebarDrag.onKeydown"
        />
      </aside>
      <main class="content">
        <div class="page-scroll">
          <RouterView />
        </div>
      </main>
      <SidePanel />
      <RightBar />
    </div>
    <StatusBar />

    <IdleDialog
      v-if="prompt"
      :away-seconds="prompt.awaySeconds"
      :reason="prompt.reason"
      :keep-ms="prompt.keepMs"
      :discard-ms="prompt.discardMs"
      @keep="onKeep"
      @discard="onDiscard"
    />

    <ToastHost />

    <ProjectModal
      v-if="showLooseProjectModal"
      :title="$t('workspace.newProject')"
      @submit="onLooseProjectSubmit"
      @close="showLooseProjectModal = false"
    />

    <!-- borderless-window resize grips (desktop only) -->
    <template v-if="desktop">
      <div class="rz rz-n" @mousedown="startResize('North')" />
      <div class="rz rz-s" @mousedown="startResize('South')" />
      <div class="rz rz-e" @mousedown="startResize('East')" />
      <div class="rz rz-w" @mousedown="startResize('West')" />
      <div class="rz rz-ne" @mousedown="startResize('NorthEast')" />
      <div class="rz rz-nw" @mousedown="startResize('NorthWest')" />
      <div class="rz rz-se" @mousedown="startResize('SouthEast')" />
      <div class="rz rz-sw" @mousedown="startResize('SouthWest')" />
    </template>
  </div>
</template>

<style scoped>
/* Replaces the shell entirely (never sits beside it): the stand-in database
   the backend mounts on a failed open is never meant to be written to, and an
   app rendered next to this message could still let the user try. */
.db-error {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: var(--space-3);
  height: 100%;
  max-width: 40rem;
  margin: 0 auto;
  padding: var(--space-6);
  text-align: center;
  color: var(--text);
}
.db-error h1 {
  color: var(--danger);
  font-size: 1.2rem;
}
.db-error__message {
  padding: var(--space-3) var(--space-4);
  border: 1px solid color-mix(in srgb, var(--danger) 35%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--danger) 7%, transparent);
  font-weight: 600;
}
.db-error__path {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  max-width: 100%;
  color: var(--text-muted);
}
.db-error__path code {
  overflow-wrap: anywhere;
  font-size: 0.85rem;
}
.db-error__move {
  color: var(--text-muted);
  font-size: 0.85rem;
}
.shell {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}
.app {
  display: grid;
  /* --sidebar-w (set on .shell: the dragged width, or 60px collapsed) is shared
     with the title bar so its centered content lines up with this content column. The two
     trailing auto columns are the panel and the right rail; each collapses to
     nothing when it renders no element. */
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
/* borderless-window resize grips */
.rz {
  position: fixed;
  z-index: 40;
}
.rz-n {
  top: 0;
  left: 0;
  right: 0;
  height: 5px;
  cursor: ns-resize;
}
.rz-s {
  bottom: 0;
  left: 0;
  right: 0;
  height: 5px;
  cursor: ns-resize;
}
.rz-e {
  top: 0;
  bottom: 0;
  right: 0;
  width: 5px;
  cursor: ew-resize;
}
.rz-w {
  top: 0;
  bottom: 0;
  left: 0;
  width: 5px;
  cursor: ew-resize;
}
.rz-ne {
  top: 0;
  right: 0;
  width: 10px;
  height: 10px;
  cursor: nesw-resize;
}
.rz-nw {
  top: 0;
  left: 0;
  width: 10px;
  height: 10px;
  cursor: nwse-resize;
}
.rz-se {
  bottom: 0;
  right: 0;
  width: 10px;
  height: 10px;
  cursor: nwse-resize;
}
.rz-sw {
  bottom: 0;
  left: 0;
  width: 10px;
  height: 10px;
  cursor: nesw-resize;
}
.sidebar {
  position: relative; /* the resize handle sits on its right seam */
  background: var(--surface);
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-height: 0;
}
/* A grab strip astride the sidebar's right edge. It reaches past the edge so
   the cursor changes exactly where the seam looks grabbable, and paints a soft
   accent line while hovered or dragged so the affordance is discoverable. */
.sidebar-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  right: -5px;
  width: 11px;
  z-index: 1;
  cursor: col-resize;
  touch-action: none;
}
/* The line grows out from the middle of the seam as it fades in, and only after
   the pointer has rested a moment — brushing past must not flash it. Hover
   shows it in the accent softened towards the border; a drag turns it fully on. */
.sidebar-handle::after {
  content: '';
  position: absolute;
  top: var(--space-2);
  bottom: var(--space-2);
  left: 4px;
  width: 3px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--primary) 55%, var(--border));
  opacity: 0;
  transform: scaleY(0.4);
  transition:
    opacity 0.18s ease-out,
    transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1),
    background 0.12s ease;
}
.sidebar-handle:hover::after,
.sidebar-handle:focus-visible::after {
  opacity: 1;
  transform: scaleY(1);
  transition-delay: 0.08s;
}
:global(body.panel-dragging) .sidebar-handle::after {
  opacity: 1;
  transform: scaleY(1);
  background: var(--primary);
  transition-delay: 0s;
}
@media (prefers-reduced-motion: reduce) {
  .sidebar-handle::after {
    transition: none;
    transform: none;
  }
}
nav {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}
.navlink {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius);
  color: var(--text-muted);
  text-decoration: none;
  font-weight: 500;
}
.navlink:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.navlink.router-link-active {
  background: var(--primary-soft);
  color: var(--primary);
}
.section-label {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  margin-top: var(--space-2);
}
.section-link {
  text-decoration: none;
  border-radius: var(--radius-sm);
  padding: 2px 4px;
  margin-left: -4px;
}
.section-link:hover,
.section-link.router-link-active {
  color: var(--text);
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.workspaces {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}
.ws-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ws-head {
  cursor: pointer;
  border-radius: var(--radius-sm);
  padding: 2px 4px;
  margin-left: -4px;
}
.ws-head:hover {
  background: var(--surface-hover);
}
.ws-head.dragging {
  opacity: 0.5;
}
.ws-head.drag-over {
  border-top: 2px solid var(--primary);
}
.ws-main {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow: hidden;
}
.ws-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  flex: 0 0 auto;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.ws-toggle .chevron {
  transition: transform 0.12s ease;
}
.ws-toggle .chevron.open {
  transform: rotate(90deg);
}
.ws-label {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: 0;
  min-width: 0;
  overflow: hidden;
}
.ws-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-transform: none;
}
.ws-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
  opacity: 0;
  transition: opacity 0.12s ease;
}
.ws-head:hover .ws-actions,
.ws-section:hover .ws-actions,
.ws-head:focus-within .ws-actions {
  opacity: 1;
}
.add-ws-top {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.add-ws-top:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.clients {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
/* The row owns the highlight; the link inside is transparent so the hover
   background reaches under the settings cog sitting beside it. */
.custrow {
  display: flex;
  align-items: center;
  border: 1px solid transparent;
  border-radius: var(--radius);
  color: var(--text-muted);
}
.custrow:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.custrow.active {
  background: var(--primary-soft);
  color: var(--primary);
  font-weight: 600;
}
.custrow.dragging {
  opacity: 0.5;
}
.custrow.drag-over {
  border-color: var(--primary);
  box-shadow: inset 0 2px 0 0 var(--primary);
}
.custrow.archived {
  opacity: 0.55;
  font-style: italic;
}
.custrow.archived .dot {
  filter: grayscale(1);
}
.custlink {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: none;
  border-radius: var(--radius);
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: inherit;
  text-align: left;
  cursor: pointer;
}
/* Revealed on hover, but the space is reserved at all times (opacity, not
   display) — same idiom as .ws-actions, and it keeps the name from re-wrapping
   the moment the pointer enters the row. */
.cog {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-right: var(--space-2);
  border-radius: var(--radius-sm);
  color: inherit;
  opacity: 0;
  transition:
    opacity 0.12s ease,
    background 0.12s ease;
}
.custrow:hover .cog,
.custrow:focus-within .cog {
  opacity: 1;
}
.cog:hover {
  background: var(--surface);
}
.cog:focus-visible {
  opacity: 1;
}
.custname {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.empty-hint {
  font-size: 0.8rem;
  padding: var(--space-2) var(--space-3);
  margin: 0;
}

/* ---- collapsed (icons-only) sidebar ---- */
.sidebar.collapsed {
  padding: var(--space-3) var(--space-2);
  align-items: stretch;
}
.sidebar.collapsed .label,
.sidebar.collapsed .section-label,
.sidebar.collapsed .empty-hint {
  display: none;
}
.sidebar.collapsed .navlink,
.sidebar.collapsed .custlink {
  justify-content: center;
  padding: var(--space-2);
  gap: 0;
}
.sidebar.collapsed .section-head,
.sidebar.collapsed .add-ws-top,
.sidebar.collapsed .cog {
  display: none; /* no add-client / add-workspace / settings buttons while collapsed */
}
.sidebar.collapsed .dot {
  width: 26px;
  height: 26px;
  font-size: 15px;
}
.content {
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
  /* the scroll region for the main content column — the panel (SidePanel.vue)
     has its own separate scroll region.
     Always reserve the scrollbar gutter so pages that scroll (Settings) and
     pages that don't (short Tasks views) lay out identically — no shift/resize
     of the content area when navigating between them. */
  scrollbar-gutter: stable;
  padding: var(--space-6);
}
</style>
