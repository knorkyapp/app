import type { Feature } from '@/config/features'
// The search index: one entry per individual setting. Adding a setting means
// adding an entry here — registry.test.ts fails if a section has no entry or
// an i18n key does not resolve, so the index cannot silently drift.

import { NAMED_THEMES, THEME_LABELS, ACCENTS } from '@/styles/themes'
import { FONT_LABELS } from '@/styles/fonts'
import { CLOCK_STYLES } from '@/styles/clock'
import { SOUNDS } from '@/sound/catalog'

const SOUND_KEYWORDS = [...SOUNDS, 'custom'].map((s) => `settings.sounds.${s}`)

export interface SettingEntry {
  /** Matches the `id` prop on the setting's SettingRow. */
  id: string
  /** Must be a node id in SETTINGS_TREE. */
  sectionId: string
  labelKey: string
  descKey?: string
  /** Extra searchable i18n keys (translated before matching). */
  keywordKeys?: string[]
  /** Extra searchable literals — proper nouns that are never translated. */
  keywords?: string[]
  /** Rendered only under Tauri; excluded from search elsewhere. */
  desktopOnly?: boolean
  /** Rendered only in dev builds; excluded from search elsewhere. */
  devOnly?: boolean
  /** Only while this feature is switched on (src/config/features.ts). */
  feature?: Feature
  /** Rendered only where the build has somewhere to send them (`telemetry.offered`). */
  telemetryOnly?: boolean
  /** Rendered only for an account whose plan has the dashboard. */
  dashboardOnly?: boolean
}

export const SETTING_ENTRIES: SettingEntry[] = [
  {
    id: 'theme',
    sectionId: 'appearance',
    labelKey: 'settings.themeMode',
    keywordKeys: ['settings.light', 'settings.dark', 'settings.system'],
    keywords: NAMED_THEMES.map((t) => THEME_LABELS[t]),
  },
  {
    id: 'accent',
    sectionId: 'appearance',
    labelKey: 'settings.accent',
    keywordKeys: [...ACCENTS.map((a) => `settings.accents.${a}`), 'settings.accents.custom'],
  },
  {
    id: 'font',
    sectionId: 'appearance',
    labelKey: 'settings.font',
    keywords: Object.values(FONT_LABELS),
    keywordKeys: ['settings.fontSystemSans', 'settings.fontSystemMono', 'settings.fontInstalled'],
  },
  {
    id: 'indicator-color',
    sectionId: 'appearance',
    labelKey: 'settings.indicatorColor',
    descKey: 'settings.indicatorColorDesc',
  },
  {
    id: 'clock-style',
    sectionId: 'appearance',
    labelKey: 'settings.clockStyle',
    descKey: 'settings.clockStyleDesc',
    keywordKeys: CLOCK_STYLES.map((c) => `settings.clockStyles.${c}`),
  },
  {
    id: 'show-my-day',
    sectionId: 'appearance',
    labelKey: 'settings.showMyDay',
    descKey: 'settings.showMyDayDesc',
  },
  {
    id: 'show-dashboard',
    sectionId: 'appearance',
    labelKey: 'settings.showDashboard',
    descKey: 'settings.showDashboardDesc',
    dashboardOnly: true,
  },
  {
    id: 'sound-add',
    sectionId: 'sounds',
    labelKey: 'settings.addSound',
    descKey: 'settings.addSoundDesc',
    keywordKeys: ['settings.nav.sounds', ...SOUND_KEYWORDS],
  },
  {
    id: 'sound-start',
    sectionId: 'sounds',
    labelKey: 'settings.startSound',
    descKey: 'settings.startSoundDesc',
    keywordKeys: ['settings.nav.sounds', ...SOUND_KEYWORDS],
  },
  {
    id: 'sound-done',
    sectionId: 'sounds',
    labelKey: 'settings.doneSound',
    descKey: 'settings.doneSoundDesc',
    keywordKeys: ['settings.nav.sounds', ...SOUND_KEYWORDS],
  },
  {
    id: 'locale',
    sectionId: 'general',
    labelKey: 'settings.language',
    descKey: 'settings.languageDesc',
    keywordKeys: ['settings.english', 'settings.german'],
  },
  {
    id: 'app-update',
    sectionId: 'general',
    labelKey: 'update.label',
    descKey: 'update.desc',
    keywords: ['version'],
    keywordKeys: ['update.check'],
    desktopOnly: true,
  },
  {
    id: 'autostart',
    sectionId: 'general',
    labelKey: 'settings.autostart',
    descKey: 'settings.autostartDesc',
    desktopOnly: true,
  },
  {
    id: 'close-to-tray',
    sectionId: 'general',
    labelKey: 'settings.closeToTray',
    descKey: 'settings.closeToTrayDesc',
    keywordKeys: ['cmd.app.quit'],
    desktopOnly: true,
  },
  {
    id: 'update-auto-download',
    sectionId: 'general',
    labelKey: 'update.autoDownload',
    descKey: 'update.autoDownloadDesc',
    desktopOnly: true,
  },
  {
    id: 'share-usage',
    sectionId: 'general',
    labelKey: 'privacy.usage',
    descKey: 'privacy.usageDesc',
    keywords: ['PostHog', 'analytics', 'telemetry', 'privacy'],
    telemetryOnly: true,
  },
  {
    id: 'send-errors',
    sectionId: 'general',
    labelKey: 'privacy.errors',
    descKey: 'privacy.errorsDesc',
    keywords: ['PostHog', 'crash', 'bug', 'privacy'],
    telemetryOnly: true,
  },
  {
    id: 'date-format',
    sectionId: 'datetime',
    labelKey: 'settings.showDatesAs',
    descKey: 'settings.dateFormatDesc',
    keywordKeys: ['settings.dateAuto', 'settings.dateEu'],
    keywords: ['ISO 8601', 'US'],
  },
  {
    id: 'time-format',
    sectionId: 'datetime',
    labelKey: 'settings.showTimesAs',
    descKey: 'settings.timeFormatDesc',
    keywordKeys: ['settings.hour24', 'settings.hour12'],
    keywords: ['12h', '24h', 'AM', 'PM'],
  },
  {
    id: 'week-start',
    sectionId: 'datetime',
    labelKey: 'settings.weekStartsOn',
    descKey: 'settings.weekStartDesc',
    keywordKeys: ['settings.monday', 'settings.sunday'],
  },
  {
    id: 'duration-format',
    sectionId: 'datetime',
    labelKey: 'settings.showDurationsAs',
    descKey: 'settings.durationFormatDesc',
    keywords: ['1h 30m', '1:30', '1.50', 'decimal'],
  },
  {
    id: 'number-format',
    sectionId: 'datetime',
    labelKey: 'settings.numbersAndCurrency',
    descKey: 'settings.numberFormatDesc',
    keywords: ['1,234.56', '1.234,56', '€', '$', 'currency'],
  },
  {
    id: 'idle-threshold',
    sectionId: 'tracking',
    labelKey: 'settings.remindAfter',
    descKey: 'settings.idleDesc',
    desktopOnly: true,
  },
  {
    id: 'long-timer-notice',
    sectionId: 'tracking',
    labelKey: 'settings.longTimerNotice',
    descKey: 'settings.longTimerNoticeDesc',
    keywords: ['notification', 'Benachrichtigung', 'Windows'],
    desktopOnly: true,
  },
  {
    id: 'long-timer-hours',
    sectionId: 'tracking',
    labelKey: 'settings.longTimerHours',
    keywords: ['notification', 'Benachrichtigung', 'Windows'],
    desktopOnly: true,
  },
  {
    id: 'breaks-enabled',
    sectionId: 'tracking',
    labelKey: 'settings.breaksEnabled',
    descKey: 'settings.breaksEnabledDesc',
  },
  {
    id: 'coarse-done-grouping',
    sectionId: 'tracking',
    labelKey: 'settings.coarseDoneGrouping',
    descKey: 'settings.coarseDoneGroupingDesc',
  },
  {
    id: 'workspaces',
    sectionId: 'workspaces',
    labelKey: 'nav.workspaces',
    keywordKeys: ['workspace.new', 'workspace.settings'],
  },
  {
    id: 'show-archived',
    sectionId: 'tracking',
    labelKey: 'settings.showArchived',
  },
  {
    id: 'tags',
    sectionId: 'tags',
    labelKey: 'tags.title',
  },
  {
    id: 'linear-token',
    sectionId: 'linear',
    labelKey: 'integrations.token',
    descKey: 'integrations.linearTokenDesc',
    keywordKeys: ['integrations.linear'],
  },
  {
    id: 'github-token',
    sectionId: 'github',
    labelKey: 'integrations.token',
    descKey: 'integrations.githubTokenDesc',
    keywordKeys: ['integrations.github'],
  },
  {
    id: 'github-repos',
    sectionId: 'github',
    labelKey: 'integrations.repositories',
    descKey: 'integrations.repositoriesDesc',
    keywordKeys: ['integrations.github'],
  },
  {
    id: 'linear-status-sync',
    sectionId: 'linear',
    labelKey: 'integrations.statusSync',
    descKey: 'integrations.statusSyncDesc',
    keywordKeys: ['integrations.linear'],
  },
  {
    id: 'linear-github-links',
    sectionId: 'linear',
    labelKey: 'integrations.linkGithubFromLinear',
    descKey: 'integrations.linkGithubFromLinearDesc',
    keywordKeys: ['integrations.linear', 'integrations.github'],
  },
  {
    id: 'github-status-sync',
    sectionId: 'github',
    labelKey: 'integrations.statusSync',
    descKey: 'integrations.statusSyncDesc',
    keywordKeys: ['integrations.github'],
  },
  {
    id: 'lexware-token',
    sectionId: 'lexware',
    labelKey: 'integrations.token',
    descKey: 'integrations.lexwareTokenDesc',
    keywords: ['Lexware', 'Lexware Office', 'lexoffice', 'Rechnung', 'Invoice'],
    desktopOnly: true,
  },
  {
    id: 'sevdesk-token',
    sectionId: 'sevdesk',
    labelKey: 'integrations.token',
    descKey: 'integrations.sevdeskTokenDesc',
    keywords: ['sevDesk', 'Rechnung', 'Invoice'],
    desktopOnly: true,
    feature: 'invoiceTools',
  },
  {
    id: 'easybill-token',
    sectionId: 'easybill',
    labelKey: 'integrations.token',
    descKey: 'integrations.easybillTokenDesc',
    keywords: ['easybill', 'Rechnung', 'Invoice'],
    desktopOnly: true,
    feature: 'invoiceTools',
  },
  {
    id: 'strip-issue-reference',
    sectionId: 'integrations',
    labelKey: 'integrations.stripReference',
    descKey: 'integrations.stripReferenceDesc',
    keywordKeys: ['integrations.linear', 'integrations.github'],
  },
  {
    id: 'keymap',
    sectionId: 'keymap',
    labelKey: 'keymap.title',
  },
  {
    id: 'data-location',
    sectionId: 'data',
    labelKey: 'settings.dataLocation',
    descKey: 'settings.dataLocationDesc',
    desktopOnly: true,
  },
  {
    id: 'sp-import',
    sectionId: 'import',
    labelKey: 'settings.importSuperProductivity',
    descKey: 'settings.importDesc',
  },
  {
    id: 'backup-enabled',
    sectionId: 'backup',
    labelKey: 'settings.backupEnabled',
    descKey: 'settings.backupEnabledDesc',
    desktopOnly: true,
  },
  {
    id: 'backup-folder',
    sectionId: 'backup',
    labelKey: 'settings.backupFolder',
    descKey: 'settings.backupFolderDesc',
    desktopOnly: true,
  },
  {
    id: 'backup-interval',
    sectionId: 'backup',
    labelKey: 'settings.backupInterval',
    descKey: 'settings.backupIntervalDesc',
    desktopOnly: true,
  },
  {
    id: 'backup-now',
    sectionId: 'backup',
    labelKey: 'settings.backupNow',
    descKey: 'settings.backupNowDesc',
    desktopOnly: true,
  },
  {
    id: 'backup-format',
    sectionId: 'backup',
    labelKey: 'settings.backupFormat',
    descKey: 'settings.backupFormatDesc',
    desktopOnly: true,
  },
  {
    id: 'backup-restore',
    sectionId: 'backup',
    labelKey: 'settings.restore',
    descKey: 'settings.restoreDesc',
    desktopOnly: true,
  },
  {
    id: 'backup-export-csv',
    sectionId: 'backup',
    labelKey: 'settings.exportCsv',
    descKey: 'settings.exportCsvDesc',
    desktopOnly: true,
  },
  {
    id: 'drop-all-data',
    sectionId: 'danger',
    labelKey: 'settings.dropAllData',
    descKey: 'settings.dropAllDataDesc',
  },
  {
    id: 'rebuild-db',
    sectionId: 'danger',
    labelKey: 'settings.rebuildDb',
    descKey: 'settings.rebuildDbDesc',
    devOnly: true,
  },
  // Sign in and out are what anybody searches for; the four server fields are
  // there for the handful of people running their own backend.
  {
    id: 'sync-sign-in',
    sectionId: 'account',
    labelKey: 'settings.accountSignIn',
    descKey: 'settings.accountSignInDesc',
    keywords: ['Login', 'Anmelden', 'Sync', 'Register', 'Registrieren', 'Konto'],
  },
  {
    id: 'account-profile',
    sectionId: 'account',
    labelKey: 'settings.accountLogin',
    descKey: 'settings.accountLoginDesc',
    keywords: ['Passwort', 'Password', 'E-Mail', 'Email', 'Name', 'Profil', 'Profile'],
  },
  {
    id: 'sync-sign-out',
    sectionId: 'account',
    labelKey: 'settings.accountSignOut',
    descKey: 'settings.accountSignOutDesc',
    keywords: ['Logout', 'Abmelden'],
  },
  {
    id: 'sync-turn-on',
    sectionId: 'sync',
    labelKey: 'sync.turnOn',
    descKey: 'sync.turnOnDesc',
    keywords: ['Sync', 'Synchronisierung', 'Geräte', 'Devices'],
  },
  {
    id: 'sync-resync',
    sectionId: 'sync',
    labelKey: 'sync.resyncFromServer',
    descKey: 'sync.resyncFromServerDesc',
    keywords: ['Resync', 'Sync', 'Neu synchronisieren', 'Synchronisierung'],
  },
  {
    id: 'ai-assistant',
    sectionId: 'mcp',
    labelKey: 'settings.aiAssistant',
    descKey: 'settings.aiAssistantIntro',
    keywords: ['MCP', 'Claude', 'ChatGPT', 'KI', 'AI', 'Client ID', 'Client-ID', 'Bot'],
  },
  {
    id: 'ai-chat-enabled',
    sectionId: 'ai-chat',
    labelKey: 'aiChat.settings.enabled',
    descKey: 'aiChat.settings.enabledDesc',
    keywords: ['Claude', 'ChatGPT', 'Gemini', 'KI', 'AI', 'Chat', 'Dashboard'],
  },
  {
    id: 'ai-chat-provider',
    sectionId: 'ai-chat',
    labelKey: 'aiChat.settings.provider',
    keywords: ['Claude', 'ChatGPT', 'Gemini', 'OpenAI', 'Anthropic', 'Google'],
  },
  {
    id: 'ai-chat-model',
    sectionId: 'ai-chat',
    labelKey: 'aiChat.settings.model',
    descKey: 'aiChat.settings.modelDesc',
  },
  ...(['anthropic', 'openai', 'google'] as const).map((id): SettingEntry => ({
    id: `ai-chat-${id}-token`,
    sectionId: 'ai-chat',
    labelKey: 'integrations.token',
    descKey: 'aiChat.settings.keyDesc',
    keywords: ['API key', 'API-Schlüssel', 'Claude', 'ChatGPT', 'Gemini'],
  })),
  {
    id: 'api-keys',
    sectionId: 'api',
    labelKey: 'settings.apiKeys.title',
    descKey: 'settings.apiKeys.intro',
    keywords: ['REST', 'API', 'Token', 'Schlüssel', 'Key'],
  },
  {
    id: 'sync-mode',
    sectionId: 'account',
    labelKey: 'settings.accountUseOwnServer',
    descKey: 'settings.accountUseOwnServerDesc',
    keywords: ['Self-hosted', 'Selfhosting', 'Eigener Server', 'Docker'],
  },
  {
    id: 'sync-login-url',
    sectionId: 'account',
    labelKey: 'settings.accountLoginServer',
    descKey: 'settings.accountLoginServerDesc',
    keywords: ['Logto', 'OIDC', 'Self-hosted'],
  },
  {
    id: 'sync-api-url',
    sectionId: 'account',
    labelKey: 'settings.accountDataServer',
    descKey: 'settings.accountDataServerDesc',
    keywords: ['API', 'Self-hosted'],
  },
  {
    id: 'sync-client-id',
    sectionId: 'account',
    labelKey: 'settings.accountAppId',
    descKey: 'settings.accountAppIdDesc',
    keywords: ['Logto', 'Client ID'],
  },
  {
    id: 'sync-save',
    sectionId: 'account',
    labelKey: 'settings.accountSave',
  },
]
