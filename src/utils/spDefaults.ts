// Super Productivity's own defaults, transcribed as plain data so an exported
// backup carries a config block SP recognises rather than an empty object.
//
// Source: src/app/features/config/default-global-config.const.ts and the
// per-entity DEFAULT_* consts in SP's project/tag/task models. None of it has an
// equivalent here and none of these values are user-visible, so this file
// exists purely to make the export loadable by SP.
//
// It is a snapshot, not a live mirror. SP runs `dataRepair` + typia auto-fix on
// import, which fills in fields added after this was captured, so drift
// degrades to "SP repairs a few keys", not "the import fails".

const MINUTE = 60 * 1000

/** SP's cross-model version at the time this format was captured. */
export const SP_CROSS_MODEL_VERSION = 4.5

/** Matches SP's INBOX_PROJECT.id — its fallback project for unassigned tasks. */
export const SP_INBOX_PROJECT_ID = 'INBOX_PROJECT'

/** SP's built-in "Today" tag. Always present in a real SP install. */
export const SP_TODAY_TAG_ID = 'TODAY'

const WORKLOG_EXPORT_SETTINGS = {
  cols: ['DATE', 'START', 'END', 'TIME_CLOCK', 'TITLES_INCLUDING_SUB'],
  roundWorkTimeTo: null,
  roundStartTimeTo: null,
  roundEndTimeTo: null,
  separateTasksBy: ' | ',
  groupBy: 'TASK',
} as const

export const SP_DEFAULT_ADVANCED_CFG = {
  worklogExportSettings: WORKLOG_EXPORT_SETTINGS,
} as const

/** SP theme block for a project/tag; only `primary` carries our own colour. */
export function spTheme(primary: string): Record<string, unknown> {
  return {
    isAutoContrast: true,
    isDisableBackgroundGradient: false,
    primary,
    huePrimary: '500',
    accent: '#ff4081',
    hueAccent: '500',
    warn: '#e11826',
    hueWarn: '500',
    backgroundImageDark: null,
    backgroundImageLight: null,
  }
}

/** SP's DEFAULT_GLOBAL_CONFIG, with `lng` left for the caller to fill in. */
export function spDefaultGlobalConfig(lng: string): Record<string, unknown> {
  return {
    appFeatures: {
      isTimeTrackingEnabled: true,
      isFocusModeEnabled: true,
      isSchedulerEnabled: true,
      isPlannerEnabled: true,
      isBoardsEnabled: true,
      isScheduleDayPanelEnabled: true,
      isIssuesPanelEnabled: true,
      isProjectNotesEnabled: true,
      isSyncIconEnabled: true,
      isSearchEnabled: true,
      isDonatePageEnabled: true,
      isEnableUserProfiles: false,
      isHabitsEnabled: true,
      isFinishDayEnabled: true,
    },
    localization: { lng },
    tasks: {
      isConfirmBeforeDelete: true,
      isAutoAddWorkedOnToToday: true,
      isAutoMarkParentAsDone: false,
      isTrayShowCurrent: true,
      defaultProjectId: SP_INBOX_PROJECT_ID,
      isMarkdownFormattingInNotesEnabled: true,
      notesTemplate: '',
    },
    misc: {
      isConfirmBeforeExit: false,
      isConfirmBeforeExitWithoutFinishDay: true,
      isMinimizeToTray: false,
      isLocalRestApiEnabled: false,
      isCheckForUpdates: true,
      isTrayShowCurrentCountdown: true,
      startOfNextDay: 0,
      startOfNextDayTime: '00:00',
      isDisableAnimations: false,
      isVerticalActionBar: false,
      isDisableCelebration: false,
      isShowProductivityTipLonger: false,
      customTheme: 'default',
      defaultStartPage: 0,
      backgroundImageDark: null,
      backgroundImageLight: null,
    },
    shortSyntax: {
      isEnableProject: true,
      isEnableDue: true,
      isEnableDeadline: false,
      isEnableTag: true,
      urlBehavior: 'keep',
    },
    evaluation: { isHideEvaluationSheet: false },
    idle: {
      isOnlyOpenIdleWhenCurrentTask: false,
      isSuppressIdleDuringFocusMode: false,
      isEnableIdleTimeTracking: true,
      minIdleTime: 5 * MINUTE,
    },
    takeABreak: {
      isTakeABreakEnabled: true,
      isLockScreen: false,
      isTimedFullScreenBlocker: false,
      timedFullScreenBlockerDuration: 8000,
      isFocusWindow: false,
      takeABreakMessage:
        'You have been working for ${duration} without one. Go away from the computer! Take a short walk! Makes you more productive in the long run!',
      takeABreakMinWorkingTime: 60 * MINUTE,
      takeABreakSnoozeTime: 15 * MINUTE,
      motivationalImgs: [],
    },
    dominaMode: {
      isEnabled: false,
      interval: 5 * MINUTE,
      volume: 75,
      text: 'Your current task is: ${currentTaskTitle}',
      voice: '',
    },
    focusMode: {
      isSkipPreparation: false,
      isShowPreparation: false,
      isPlayTick: false,
      focusModeSound: 'off',
      isPauseTrackingDuringBreak: true,
      autoStartFocusOnPlay: false,
      isManualBreakStart: false,
    },
    flowtime: { isBreakEnabled: false, breakMode: 'ratio', breakPercentage: 20, breakRules: [] },
    clipboardImages: { imagePath: null },
    pomodoro: {
      duration: 25 * MINUTE,
      breakDuration: 5 * MINUTE,
      longerBreakDuration: 15 * MINUTE,
      cyclesBeforeLongerBreak: 4,
    },
    // SP re-seeds any missing shortcut from its own defaults on load, so an
    // empty map is safer than transcribing 50 bindings that drift every release.
    keyboard: {},
    localBackup: { isEnabled: true, maxBackupFiles: 51 },
    sound: {
      volume: 75,
      isIncreaseDoneSoundPitch: true,
      doneSound: 'ding-small-bell.mp3',
      breakReminderSound: null,
      trackTimeSound: null,
    },
    timeTracking: {
      defaultEstimate: 0,
      defaultEstimateSubTasks: 0,
      isNotifyWhenTimeEstimateExceeded: true,
      isAutoStartNextTask: false,
      isTrackingReminderEnabled: false,
      isTrackingReminderShowOnMobile: false,
      trackingReminderMinTime: 5 * MINUTE,
      isTrackingReminderNotify: false,
      isTrackingReminderFocusWindow: false,
    },
    reminder: {
      isCountdownBannerEnabled: true,
      countdownDuration: 10 * MINUTE,
      defaultTaskRemindOption: 'AtStart',
      isFocusWindow: false,
      useAlarmStyleReminders: false,
      notifyOnDueDate: true,
      dueDateNotificationHour: 9,
    },
    schedule: {
      isWorkStartEndEnabled: true,
      workStart: '9:00',
      workEnd: '17:00',
      isLunchBreakEnabled: false,
      lunchBreakStart: '13:00',
      lunchBreakEnd: '14:00',
    },
    sync: {
      isEnabled: false,
      isCompressionEnabled: false,
      isEncryptionEnabled: false,
      isUseSplitSyncFiles: false,
      encryptKey: null,
      syncProvider: null,
      syncInterval: MINUTE,
      isManualSyncOnly: false,
      webDav: {
        baseUrl: null,
        userName: null,
        password: null,
        syncFolderPath: 'super-productivity',
      },
      localFileSync: { syncFolderPath: '' },
      nextcloud: {
        serverUrl: null,
        loginName: null,
        userName: null,
        password: null,
        syncFolderPath: 'super-productivity',
      },
    },
  }
}

/** SP's built-in Today tag, which every install has and its UI assumes. */
export function spTodayTag(createdMs: number): Record<string, unknown> {
  return {
    id: SP_TODAY_TAG_ID,
    title: 'Today',
    icon: 'wb_sunny',
    color: null,
    created: createdMs,
    taskIds: [],
    advancedCfg: SP_DEFAULT_ADVANCED_CFG,
    theme: spTheme('#6495ED'),
  }
}
