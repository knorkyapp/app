import { watch, type Ref } from 'vue'
import { settingsPersistence } from '@/utils/settingsPersistence'
import { isIssueSource, ISSUE_SOURCES, type IssueSource } from '@/integrations/issues/types'
import type { Project } from '@/domain/types'
import { DEFAULT_FILTERS, type SuggestFilters } from './useIssueSuggestions'

const LAST_PROJECT_KEY = 'issues.lastProjectId'
const FILTERS_KEY = 'issues.suggestFilters'
const SOURCE_KEY = 'issues.source'

/** What the Issues panel remembers between runs: source, project and filters. */
export function useIssuePanelSettings(
  source: Ref<IssueSource>,
  projectId: Ref<string>,
  filters: Ref<SuggestFilters>,
) {
  /** Put back what was saved. `configured` picks the source when none was. */
  async function restore(
    configured: Record<IssueSource, boolean>,
    projects: Project[],
  ): Promise<void> {
    const savedSource = await settingsPersistence.get<string>(SOURCE_KEY)
    source.value = isIssueSource(savedSource)
      ? savedSource
      : // nothing saved yet: open on something that actually works, so a
        // GitHub-only setup doesn't greet the user with "connect Linear"
        (ISSUE_SOURCES.find((s) => configured[s]) ?? 'linear')
    const last = await settingsPersistence.get<string>(LAST_PROJECT_KEY)
    const known = last !== null && projects.some((p) => p.id === last)
    projectId.value = known ? (last as string) : (projects[0]?.id ?? '')
    // Spread over the defaults rather than trusting the stored object wholesale:
    // a value written by an older build can be missing keys this one reads.
    const saved = await settingsPersistence.get<Partial<SuggestFilters>>(FILTERS_KEY)
    if (saved) filters.value = { ...DEFAULT_FILTERS, ...saved }
  }

  /** The source is saved by the panel itself: only a switch the user made counts. */
  function saveSource(s: IssueSource): void {
    void settingsPersistence.set(SOURCE_KEY, s)
  }

  watch(projectId, (id) => {
    if (id) void settingsPersistence.set(LAST_PROJECT_KEY, id)
  })
  watch(filters, (f) => void settingsPersistence.set(FILTERS_KEY, { ...f }), { deep: true })

  return { restore, saveSource }
}
