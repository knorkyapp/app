import { useI18n } from 'vue-i18n'
import type { IssueSource, IssueStatus } from '@/storage/Repository'
import { isGithubState } from '@/integrations/issues/issueStatus'

/**
 * An issue's state in words. Linear's states are named by the workspace and
 * shown as they are; GitHub's are machine values, translated here. Without a
 * name, the category's own word. Null when nothing is known.
 */
export function useIssueStateLabel() {
  const { t } = useI18n()
  return function stateLabel(
    source: IssueSource,
    stateName: string | null,
    status: IssueStatus | null,
  ): string | null {
    if (source === 'github' && isGithubState(stateName)) return t(`issues.githubState.${stateName}`)
    if (source === 'linear' && stateName) return stateName
    return status ? t(`issues.status.${status}`) : null
  }
}
