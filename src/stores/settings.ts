import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { DATE_FORMATS, type DateFormat } from '@/utils/datetime'
import {
  isTimeFormat,
  isDurationFormat,
  isNumberFormat,
  isWeekStart,
  type TimeFormat,
  type DurationFormat,
  type NumberFormat,
  type WeekStart,
} from '@/utils/formatLocale'
import { settingsPersistence } from '@/utils/settingsPersistence'
import { i18n, detectLocale, type Locale } from '@/i18n'
import { isAccent, isBaseMode, isTheme, type Accent, type Theme } from '@/styles/themes'
import { saveBootTheme } from '@/styles/bootTheme'
import { colorBrowserBars } from '@/styles/browserBars'
import { isFont, fontStack, DEFAULT_FONT, type FontChoice } from '@/styles/fonts'
import { isDownloadable, loadFont } from '@/styles/fontLoader'
import { createLogger } from '@/utils/log'
import { isLongTimerHours } from '@/utils/longTimerNotice'
import { isClockStyle, DEFAULT_CLOCK_STYLE, type ClockStyle } from '@/styles/clock'
import { settingKey } from '@/config/app'
import { isSoundChoice, SOUND_OFF, type SoundChoice } from '@/sound/catalog'
import type { IssueSource } from '@/storage/Repository'
import { getRepository } from '@/storage'
import { accountSetting } from './accountSetting'
import {
  DEFAULT_TASK_GROUPING,
  DEFAULT_TASK_SORT,
  isTaskGrouping,
  isTaskSort,
} from '@/utils/taskOrder'

const log = createLogger('settings')

const IDLE_KEY = settingKey('idleThresholdMinutes')
const LONG_TIMER_NOTICE_KEY = settingKey('longTimerNoticeEnabled')
const LONG_TIMER_HOURS_KEY = settingKey('longTimerNoticeHours')
const DATE_KEY = settingKey('dateFormat')
const TIME_FORMAT_KEY = settingKey('timeFormat')
const DURATION_FORMAT_KEY = settingKey('durationFormat')
const NUMBER_FORMAT_KEY = settingKey('numberFormat')
const WEEK_START_KEY = settingKey('weekStart')
const LOCALE_KEY = settingKey('locale')
const ARCHIVED_KEY = settingKey('showArchivedClients')
const THEME_KEY = settingKey('theme')
const ACCENT_KEY = settingKey('accent')
const CUSTOM_ACCENT_KEY = settingKey('customAccent')
const INDICATOR_COLOR_KEY = settingKey('indicatorColor')
const SIDEBAR_COLLAPSED_KEY = settingKey('sidebarCollapsed')
const SIDEBAR_WIDTH_KEY = settingKey('sidebarWidth')
const RIGHT_PANEL_WIDTH_KEY = settingKey('rightPanelWidth')
/** The expanded sidebar's width when dragged: its default and the range. */
export const SIDEBAR_DEFAULT_WIDTH = 220
export const SIDEBAR_MIN_WIDTH = 180
export const SIDEBAR_MAX_WIDTH = 480
/** The icons-only sidebar; fixed, it is not resizable. */
export const SIDEBAR_COLLAPSED_WIDTH = 60
/**
 * Floor only, mirroring MIN_WIDTH in SidePanel.vue. There is deliberately no
 * ceiling here: how wide the panel may get depends on the window, so SidePanel
 * caps it live — a width stored on a wide monitor must survive being read back
 * on a narrow one rather than being discarded as out of range.
 */
const PANEL_MIN_WIDTH = 280
const FONT_KEY = settingKey('font')
const CLOCK_STYLE_KEY = settingKey('clockStyle')
const CLIENT_ORDER_KEY = settingKey('clientOrder')
const COARSE_DONE_GROUPING_KEY = settingKey('coarseDoneGrouping')
const BREAKS_ENABLED_KEY = settingKey('breaksEnabled')
const COLLAPSED_WORKSPACES_KEY = settingKey('collapsedWorkspaceIds')
const COLLAPSED_VIEW_GROUPS_KEY = settingKey('collapsedViewGroupIds')
const WORKSPACE_ORDER_KEY = settingKey('workspaceOrder')
const STRIP_ISSUE_REFERENCE_KEY = settingKey('stripIssueReference')
const ISSUE_STATUS_SYNC_KEY = settingKey('issueStatusSync')
const LINK_GITHUB_FROM_LINEAR_KEY = settingKey('linkGithubFromLinear')
// Also read by the desktop itself when the window closes (`tray::closes_to_tray`).
const CLOSE_TO_TRAY_KEY = settingKey('closeToTray')
const AUTO_DOWNLOAD_UPDATES_KEY = settingKey('autoDownloadUpdates')
const SHARE_USAGE_KEY = settingKey('shareUsageStats')
const SEND_ERRORS_KEY = settingKey('sendErrorReports')
const SYNC_EXPERT_KEY = settingKey('syncExpertMode')
const SYNC_EXPERT_UNLOCKED_KEY = settingKey('syncExpertUnlocked')
const WORK_GOAL_KEY = settingKey('workGoalId')
const WORK_GOAL_BAR_KEY = settingKey('workGoalBar')
const ADD_SOUND_KEY = settingKey('addSound')
const START_SOUND_KEY = settingKey('startSound')
const DONE_SOUND_KEY = settingKey('doneSound')
const SOUNDS_MUTED_KEY = settingKey('soundsMuted')

const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean'
const DEFAULT_INDICATOR_COLOR = '#2ea043'
const isHexColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)

export type WorkGoalBar = 'catchUp' | 'week'

export const useSettingsStore = defineStore('settings', () => {
  const idleThresholdMinutes = ref(5)
  // Desktop: a Windows message once a timer has run this many hours
  const longTimerNoticeEnabled = ref(true)
  const longTimerNoticeHours = ref(9)
  const dateFormat = ref<DateFormat>('auto') // dates: app language's own, or a fixed format
  const timeFormat = ref<TimeFormat>('auto') // clock times: locale default, 24 h or 12 h
  const durationFormat = ref<DurationFormat>('hm') // totals: "1h 30m", "1:30" or "1.50"
  const numberFormat = ref<NumberFormat>('auto') // separators for amounts and decimal hours
  const weekStart = ref<WeekStart>('monday') // first day of the week everywhere weeks are drawn
  const locale = ref<Locale>(detectLocale())
  const showArchivedClients = ref(false)
  const theme = ref<Theme>('light')
  const accent = ref<Accent>('blue')
  const customAccent = ref('#3257e8')
  const indicatorColor = ref(DEFAULT_INDICATOR_COLOR) // running badge (tray/taskbar, browser tab)
  const sidebarCollapsed = ref(false) // icons-only sidebar
  const sidebarWidth = ref(SIDEBAR_DEFAULT_WIDTH) // the expanded sidebar, dragged
  const rightPanelWidth = ref(380)
  const font = ref<FontChoice>(DEFAULT_FONT)
  const clockStyle = ref<ClockStyle>(DEFAULT_CLOCK_STYLE) // how the live clocks are drawn
  const clientOrder = ref<string[]>([]) // sidebar client order (ids); missing ids sort last
  const coarseDoneGrouping = ref(true) // done tasks grouped into broad ranges vs. granular relative dates
  // "Took a break" among the answers after time away; the account's, not the device's
  const breaksEnabled = ref(false)
  // how every task list is sorted and grouped; the account's, not the device's
  const taskSort = accountSetting('task_sort', isTaskSort, DEFAULT_TASK_SORT)
  const taskGrouping = accountSetting('task_grouping', isTaskGrouping, DEFAULT_TASK_GROUPING)
  // pages a user may not need, hidden without losing their data; the account's too
  const showMyDay = accountSetting('show_my_day', isBoolean, true)
  const showDashboard = accountSetting('show_dashboard', isBoolean, true)
  const collapsedWorkspaceIds = ref<string[]>([]) // sidebar workspace sections collapsed by the user (ids)
  // workspace ids whose saved-view group in the sidebar is folded away. Keyed by
  // workspace, not by group, because a workspace has exactly one such group.
  const collapsedViewGroupIds = ref<string[]>([])
  const workspaceOrder = ref<string[]>([]) // sidebar workspace order (ids); missing ids sort last
  // once an issue is connected, the badge says what the "#ENG-555" in the title said
  const stripIssueReference = ref(true)
  // per tracker: whether linked issues' states are read back for the badges
  const issueStatusSync = ref<Record<IssueSource, boolean>>({ linear: true, github: true })
  // whether the Linear status sync also links the GitHub pull requests and
  // issues Linear has connected to an issue (src/integrations/issues/linearGithubLinks.ts)
  const linkGithubFromLinear = ref(true)
  /** Desktop: the window's X hides it and the app stays in the tray; off, it quits. */
  const closeToTray = ref(true)
  /** Desktop: download a new version as soon as it is found, not on request. */
  const autoDownloadUpdates = ref(false)
  // Opt-in, per device: what src/telemetry/telemetry.ts may send to PostHog.
  const shareUsageStats = ref(false)
  const sendErrorReports = ref(false)
  // The sync details open on the expert view: every raw detail, for developers.
  const syncExpertMode = ref(false)
  // Seven clicks on the app version in the sync details unlock expert mode;
  // until then its switch is not offered.
  const syncExpertUnlocked = ref(false)
  // Which goal of the selected client the work-goal card measures against —
  // the bar in the collapsed card and the month plan in the expanded one.
  // null = "whichever is the next unreached one", which is what an untouched
  // card shows. An id from another client simply never matches, so switching
  // client falls back to that default without clearing the pick.
  const workGoalId = ref<string | null>(null)
  // What the work-goal card's week bar measures against: 'catchUp' is what
  // this week needs for the month to make it, 'week' the month spread evenly
  // over its weeks. A tap on the bar switches.
  const workGoalBar = ref<WorkGoalBar>('catchUp')
  // the sound adding a task, its start and its completion make (src/sound/): none until picked
  const addSound = ref<SoundChoice>(SOUND_OFF)
  const startSound = ref<SoundChoice>(SOUND_OFF)
  const doneSound = ref<SoundChoice>(SOUND_OFF)
  // the status bar's mute switch: silences every sound above without losing the picks.
  // Kept on this device only, never synced.
  const soundsMuted = ref(false)
  /** True once the stored settings are read: before, every value is a default. */
  const isLoaded = ref(false)

  /** Whether the chosen font is on screen; a font not built in is downloaded first. */
  const fontStatus = ref<'ready' | 'loading' | 'failed'>('ready')

  function applyFont() {
    if (typeof document === 'undefined') return
    const f = font.value
    // the fallback in the stack shows until a downloaded font has arrived
    document.documentElement.style.setProperty('--font', fontStack(f))
    if (!isDownloadable(f)) {
      fontStatus.value = 'ready'
      return
    }
    fontStatus.value = 'loading'
    loadFont(f).then(
      () => {
        if (font.value === f) fontStatus.value = 'ready'
      },
      (e: unknown) => {
        log.warn(`could not load the font ${f}: ${String(e)}`)
        if (font.value === f) fontStatus.value = 'failed'
      },
    )
  }

  const prefersDark = () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches

  function applyTheme() {
    if (typeof document === 'undefined') return
    const el = document.documentElement
    const base = isBaseMode(theme.value)
    // base modes resolve 'system' to light/dark; named themes apply their id directly
    el.dataset.theme = base
      ? theme.value === 'system'
        ? prefersDark()
          ? 'dark'
          : 'light'
        : theme.value
      : theme.value
    if (base) {
      // accent: preset via [data-accent], or a free color via inline --primary
      el.dataset.accent = accent.value
      if (accent.value === 'custom') el.style.setProperty('--primary', customAccent.value)
      else el.style.removeProperty('--primary')
    } else {
      // a named theme owns its full palette
      delete el.dataset.accent
      el.style.removeProperty('--primary')
    }
    colorBrowserBars(el.dataset.theme)
    // the next start draws this theme at once (boot-theme.js); not before the
    // stored settings are read, or the defaults would replace the copy
    if (isLoaded.value) {
      saveBootTheme({
        theme: theme.value,
        accent: base ? accent.value : null,
        primary: base && accent.value === 'custom' ? customAccent.value : null,
      })
    }
  }

  // follow the OS when in system mode
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (theme.value === 'system') applyTheme()
    })
  }

  // write-through on change — only after the initial load so defaults don't overwrite stored values
  watch(idleThresholdMinutes, (v) => {
    if (isLoaded.value && Number.isFinite(v) && v > 0) void settingsPersistence.set(IDLE_KEY, v)
  })
  watch(longTimerNoticeEnabled, (v) => {
    if (isLoaded.value) void settingsPersistence.set(LONG_TIMER_NOTICE_KEY, v)
  })
  watch(longTimerNoticeHours, (v) => {
    if (isLoaded.value && isLongTimerHours(v)) void settingsPersistence.set(LONG_TIMER_HOURS_KEY, v)
  })
  watch(dateFormat, (v) => {
    if (isLoaded.value) void settingsPersistence.set(DATE_KEY, v)
  })
  watch(timeFormat, (v) => {
    if (isLoaded.value) void settingsPersistence.set(TIME_FORMAT_KEY, v)
  })
  watch(durationFormat, (v) => {
    if (isLoaded.value) void settingsPersistence.set(DURATION_FORMAT_KEY, v)
  })
  watch(numberFormat, (v) => {
    if (isLoaded.value) void settingsPersistence.set(NUMBER_FORMAT_KEY, v)
  })
  watch(weekStart, (v) => {
    if (isLoaded.value) void settingsPersistence.set(WEEK_START_KEY, v)
  })
  watch(locale, (v) => {
    i18n.global.locale.value = v // keep the active language in sync
    if (isLoaded.value) void settingsPersistence.set(LOCALE_KEY, v)
  })
  watch(showArchivedClients, (v) => {
    if (isLoaded.value) void settingsPersistence.set(ARCHIVED_KEY, v)
  })
  watch(theme, (v) => {
    applyTheme()
    if (isLoaded.value) void settingsPersistence.set(THEME_KEY, v)
  })
  watch(accent, (v) => {
    applyTheme()
    if (isLoaded.value) void settingsPersistence.set(ACCENT_KEY, v)
  })
  watch(customAccent, (v) => {
    if (accent.value === 'custom') applyTheme()
    if (isLoaded.value) void settingsPersistence.set(CUSTOM_ACCENT_KEY, v)
  })
  watch(indicatorColor, (v) => {
    if (isLoaded.value) void settingsPersistence.set(INDICATOR_COLOR_KEY, v)
  })
  watch(sidebarCollapsed, (v) => {
    if (isLoaded.value) void settingsPersistence.set(SIDEBAR_COLLAPSED_KEY, v)
  })
  watch(sidebarWidth, (v) => {
    if (isLoaded.value) void settingsPersistence.set(SIDEBAR_WIDTH_KEY, v)
  })
  watch(rightPanelWidth, (v) => {
    if (isLoaded.value) void settingsPersistence.set(RIGHT_PANEL_WIDTH_KEY, v)
  })
  watch(font, (v) => {
    applyFont()
    if (isLoaded.value) void settingsPersistence.set(FONT_KEY, v)
  })
  watch(clockStyle, (v) => {
    if (isLoaded.value) void settingsPersistence.set(CLOCK_STYLE_KEY, v)
  })
  watch(clientOrder, (v) => {
    if (isLoaded.value) void settingsPersistence.set(CLIENT_ORDER_KEY, v)
  })
  watch(coarseDoneGrouping, (v) => {
    if (isLoaded.value) void settingsPersistence.set(COARSE_DONE_GROUPING_KEY, v)
  })
  // the account's value as last read or written; null until read
  let accountBreaks: boolean | null = null
  watch(breaksEnabled, (v) => {
    if (accountBreaks === null || v === accountBreaks) return
    accountBreaks = v
    void getRepository()
      .then((repo) => repo.setAccountSetting('breaks_enabled', v))
      .catch((e: unknown) => log.error('could not save the breaks setting', e))
  })

  /**
   * Reads the settings that belong to the account. Once the data is open:
   * after sign-in and the first sync, so a new device takes the account's
   * value rather than handing it its own. Breaks were switched on per device
   * before, so a device brings its old switch along when the account has none.
   */
  async function loadAccountSettings(): Promise<void> {
    const repo = await getRepository()
    let breaks = await repo.getAccountSetting('breaks_enabled')
    if (breaks === null) {
      const old = await settingsPersistence.get<boolean>(BREAKS_ENABLED_KEY)
      if (typeof old === 'boolean' && old) {
        await repo.setAccountSetting('breaks_enabled', old)
        breaks = old
      }
    }
    accountBreaks = breaks === true
    breaksEnabled.value = accountBreaks
    await Promise.all(
      [taskSort, taskGrouping, showMyDay, showDashboard].map((setting) => setting.load()),
    )
  }
  watch(collapsedWorkspaceIds, (v) => {
    if (isLoaded.value) void settingsPersistence.set(COLLAPSED_WORKSPACES_KEY, v)
  })
  watch(collapsedViewGroupIds, (v) => {
    if (isLoaded.value) void settingsPersistence.set(COLLAPSED_VIEW_GROUPS_KEY, v)
  })
  watch(workspaceOrder, (v) => {
    if (isLoaded.value) void settingsPersistence.set(WORKSPACE_ORDER_KEY, v)
  })
  watch(stripIssueReference, (v) => {
    if (isLoaded.value) void settingsPersistence.set(STRIP_ISSUE_REFERENCE_KEY, v)
  })
  watch(
    issueStatusSync,
    (v) => {
      if (isLoaded.value) void settingsPersistence.set(ISSUE_STATUS_SYNC_KEY, { ...v })
    },
    { deep: true },
  )
  watch(linkGithubFromLinear, (v) => {
    if (isLoaded.value) void settingsPersistence.set(LINK_GITHUB_FROM_LINEAR_KEY, v)
  })
  watch(closeToTray, (v) => {
    if (isLoaded.value) void settingsPersistence.set(CLOSE_TO_TRAY_KEY, v)
  })
  watch(autoDownloadUpdates, (v) => {
    if (isLoaded.value) void settingsPersistence.set(AUTO_DOWNLOAD_UPDATES_KEY, v)
  })
  watch(shareUsageStats, (v) => {
    if (isLoaded.value) void settingsPersistence.set(SHARE_USAGE_KEY, v)
  })
  watch(sendErrorReports, (v) => {
    if (isLoaded.value) void settingsPersistence.set(SEND_ERRORS_KEY, v)
  })
  watch(syncExpertMode, (v) => {
    if (isLoaded.value) void settingsPersistence.set(SYNC_EXPERT_KEY, v)
  })
  watch(syncExpertUnlocked, (v) => {
    if (isLoaded.value) void settingsPersistence.set(SYNC_EXPERT_UNLOCKED_KEY, v)
  })
  watch(workGoalId, (v) => {
    if (isLoaded.value) void settingsPersistence.set(WORK_GOAL_KEY, v)
  })
  watch(workGoalBar, (v) => {
    if (isLoaded.value) void settingsPersistence.set(WORK_GOAL_BAR_KEY, v)
  })
  watch(addSound, (v) => {
    if (isLoaded.value) void settingsPersistence.set(ADD_SOUND_KEY, v)
  })
  watch(startSound, (v) => {
    if (isLoaded.value) void settingsPersistence.set(START_SOUND_KEY, v)
  })
  watch(doneSound, (v) => {
    if (isLoaded.value) void settingsPersistence.set(DONE_SOUND_KEY, v)
  })
  watch(soundsMuted, (v) => {
    if (isLoaded.value) void settingsPersistence.set(SOUNDS_MUTED_KEY, v)
  })

  /** Load persisted settings (call once on app startup). */
  async function load() {
    if (isLoaded.value) return
    const idle = await settingsPersistence.get<number>(IDLE_KEY)
    if (typeof idle === 'number' && idle > 0) idleThresholdMinutes.value = idle
    const ltn = await settingsPersistence.get<boolean>(LONG_TIMER_NOTICE_KEY)
    if (typeof ltn === 'boolean') longTimerNoticeEnabled.value = ltn
    const lth = await settingsPersistence.get<number>(LONG_TIMER_HOURS_KEY)
    if (isLongTimerHours(lth)) longTimerNoticeHours.value = lth
    const df = await settingsPersistence.get<DateFormat>(DATE_KEY)
    if (df && DATE_FORMATS.includes(df)) dateFormat.value = df
    const tf = await settingsPersistence.get<string>(TIME_FORMAT_KEY)
    if (isTimeFormat(tf)) timeFormat.value = tf
    const dfmt = await settingsPersistence.get<string>(DURATION_FORMAT_KEY)
    if (isDurationFormat(dfmt)) durationFormat.value = dfmt
    const nf = await settingsPersistence.get<string>(NUMBER_FORMAT_KEY)
    if (isNumberFormat(nf)) numberFormat.value = nf
    const ws = await settingsPersistence.get<string>(WEEK_START_KEY)
    if (isWeekStart(ws)) weekStart.value = ws
    const loc = await settingsPersistence.get<Locale>(LOCALE_KEY)
    if (loc === 'en' || loc === 'de') locale.value = loc
    const arch = await settingsPersistence.get<boolean>(ARCHIVED_KEY)
    if (typeof arch === 'boolean') showArchivedClients.value = arch
    const th = await settingsPersistence.get<string>(THEME_KEY)
    if (isTheme(th)) theme.value = th
    const ac = await settingsPersistence.get<string>(ACCENT_KEY)
    if (isAccent(ac)) accent.value = ac
    const custom = await settingsPersistence.get<string>(CUSTOM_ACCENT_KEY)
    if (isHexColor(custom)) customAccent.value = custom
    const indicator = await settingsPersistence.get<string>(INDICATOR_COLOR_KEY)
    if (isHexColor(indicator)) indicatorColor.value = indicator
    const collapsed = await settingsPersistence.get<boolean>(SIDEBAR_COLLAPSED_KEY)
    if (typeof collapsed === 'boolean') sidebarCollapsed.value = collapsed
    const sw = await settingsPersistence.get<number>(SIDEBAR_WIDTH_KEY)
    if (typeof sw === 'number' && sw >= SIDEBAR_MIN_WIDTH && sw <= SIDEBAR_MAX_WIDTH) {
      sidebarWidth.value = sw
    }
    const width = await settingsPersistence.get<number>(RIGHT_PANEL_WIDTH_KEY)
    if (typeof width === 'number' && Number.isFinite(width) && width >= PANEL_MIN_WIDTH) {
      rightPanelWidth.value = width
    }
    const ft = await settingsPersistence.get<string>(FONT_KEY)
    if (isFont(ft)) font.value = ft
    const cs = await settingsPersistence.get<string>(CLOCK_STYLE_KEY)
    if (isClockStyle(cs)) clockStyle.value = cs
    const co = await settingsPersistence.get<unknown>(CLIENT_ORDER_KEY)
    if (Array.isArray(co) && co.every((x) => typeof x === 'string')) {
      clientOrder.value = co as string[]
    }
    const cdg = await settingsPersistence.get<boolean>(COARSE_DONE_GROUPING_KEY)
    if (typeof cdg === 'boolean') coarseDoneGrouping.value = cdg
    const cw = await settingsPersistence.get<unknown>(COLLAPSED_WORKSPACES_KEY)
    if (Array.isArray(cw) && cw.every((x) => typeof x === 'string')) {
      collapsedWorkspaceIds.value = cw as string[]
    }
    const cvg = await settingsPersistence.get<unknown>(COLLAPSED_VIEW_GROUPS_KEY)
    if (Array.isArray(cvg) && cvg.every((x) => typeof x === 'string')) {
      collapsedViewGroupIds.value = cvg as string[]
    }
    const wo = await settingsPersistence.get<unknown>(WORKSPACE_ORDER_KEY)
    if (Array.isArray(wo) && wo.every((x) => typeof x === 'string')) {
      workspaceOrder.value = wo as string[]
    }
    const sir = await settingsPersistence.get<boolean>(STRIP_ISSUE_REFERENCE_KEY)
    if (typeof sir === 'boolean') stripIssueReference.value = sir
    const iss = await settingsPersistence.get<unknown>(ISSUE_STATUS_SYNC_KEY)
    if (iss && typeof iss === 'object') {
      const stored = iss as Record<string, unknown>
      // a tracker the stored value does not name keeps its default: on
      for (const source of ['linear', 'github'] as const) {
        if (typeof stored[source] === 'boolean') issueStatusSync.value[source] = stored[source]
      }
    }
    const lgl = await settingsPersistence.get<boolean>(LINK_GITHUB_FROM_LINEAR_KEY)
    if (typeof lgl === 'boolean') linkGithubFromLinear.value = lgl
    const ctt = await settingsPersistence.get<boolean>(CLOSE_TO_TRAY_KEY)
    if (typeof ctt === 'boolean') closeToTray.value = ctt
    const adu = await settingsPersistence.get<boolean>(AUTO_DOWNLOAD_UPDATES_KEY)
    if (typeof adu === 'boolean') autoDownloadUpdates.value = adu
    const sus = await settingsPersistence.get<boolean>(SHARE_USAGE_KEY)
    if (typeof sus === 'boolean') shareUsageStats.value = sus
    const ser = await settingsPersistence.get<boolean>(SEND_ERRORS_KEY)
    if (typeof ser === 'boolean') sendErrorReports.value = ser
    const sem = await settingsPersistence.get<boolean>(SYNC_EXPERT_KEY)
    if (typeof sem === 'boolean') syncExpertMode.value = sem
    const seu = await settingsPersistence.get<boolean>(SYNC_EXPERT_UNLOCKED_KEY)
    if (typeof seu === 'boolean') syncExpertUnlocked.value = seu
    const wg = await settingsPersistence.get<string>(WORK_GOAL_KEY)
    if (typeof wg === 'string') workGoalId.value = wg
    const wgb = await settingsPersistence.get<string>(WORK_GOAL_BAR_KEY)
    if (wgb === 'week' || wgb === 'catchUp') workGoalBar.value = wgb
    const adds = await settingsPersistence.get<string>(ADD_SOUND_KEY)
    if (isSoundChoice(adds)) addSound.value = adds
    const ss = await settingsPersistence.get<string>(START_SOUND_KEY)
    if (isSoundChoice(ss)) startSound.value = ss
    const ds = await settingsPersistence.get<string>(DONE_SOUND_KEY)
    if (isSoundChoice(ds)) doneSound.value = ds
    const sm = await settingsPersistence.get<boolean>(SOUNDS_MUTED_KEY)
    if (typeof sm === 'boolean') soundsMuted.value = sm
    isLoaded.value = true
    applyTheme() // reflect the loaded values even when they equal the defaults
    applyFont()
  }

  return {
    idleThresholdMinutes,
    longTimerNoticeEnabled,
    longTimerNoticeHours,
    dateFormat,
    timeFormat,
    durationFormat,
    numberFormat,
    weekStart,
    locale,
    showArchivedClients,
    theme,
    accent,
    customAccent,
    indicatorColor,
    sidebarCollapsed,
    sidebarWidth,
    rightPanelWidth,
    font,
    fontStatus,
    retryFont: applyFont,
    clockStyle,
    clientOrder,
    coarseDoneGrouping,
    breaksEnabled,
    taskSort: taskSort.value,
    taskGrouping: taskGrouping.value,
    showMyDay: showMyDay.value,
    showDashboard: showDashboard.value,
    loadAccountSettings,
    collapsedWorkspaceIds,
    collapsedViewGroupIds,
    workspaceOrder,
    stripIssueReference,
    issueStatusSync,
    linkGithubFromLinear,
    closeToTray,
    autoDownloadUpdates,
    shareUsageStats,
    sendErrorReports,
    syncExpertMode,
    syncExpertUnlocked,
    workGoalId,
    workGoalBar,
    addSound,
    startSound,
    doneSound,
    soundsMuted,
    isLoaded,
    load,
  }
})
