import { featureEnabled } from '@/config/features'
// Pure settings search. No Vue imports — the caller supplies the translator and
// the environment flags so this stays trivially testable.

import { SETTING_ENTRIES, type SettingEntry } from './entries'

export interface SettingsSearchEnv {
  desktop: boolean
  dev: boolean
  /** Whether this build offers usage statistics and error reports. */
  telemetry: boolean
  /** Whether the account has the dashboard. */
  dashboard: boolean
}

export interface SettingsSearchResult {
  /** Section ids containing at least one hit — drives tree filtering. */
  sections: Set<string>
  /** Matching setting ids — drives row highlighting. */
  entries: Set<string>
}

/** Lowercase and strip diacritics so "grun" matches "Grün". */
export function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
}

function applies(entry: SettingEntry, env: SettingsSearchEnv): boolean {
  if (entry.desktopOnly && !env.desktop) return false
  if (entry.devOnly && !env.dev) return false
  if (entry.feature && !featureEnabled(entry.feature)) return false
  if (entry.telemetryOnly && !env.telemetry) return false
  if (entry.dashboardOnly && !env.dashboard) return false
  return true
}

function haystack(entry: SettingEntry, t: (key: string) => string): string[] {
  const keys = [entry.labelKey, entry.descKey, ...(entry.keywordKeys ?? [])]
  return [
    ...keys.filter((k): k is string => typeof k === 'string').map(t),
    ...(entry.keywords ?? []),
  ]
}

export function searchSettings(
  query: string,
  t: (key: string) => string,
  env: SettingsSearchEnv,
): SettingsSearchResult {
  const result: SettingsSearchResult = { sections: new Set(), entries: new Set() }
  const q = normalize(query.trim())
  if (!q) return result
  for (const entry of SETTING_ENTRIES) {
    if (!applies(entry, env)) continue
    if (!haystack(entry, t).some((text) => normalize(text).includes(q))) continue
    result.entries.add(entry.id)
    result.sections.add(entry.sectionId)
  }
  return result
}
