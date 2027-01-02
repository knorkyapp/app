import { useI18n } from 'vue-i18n'
import { clientOfDefaultProject, isDefaultProjectId } from '@/domain/defaultProject'
import { useProjectsStore } from '@/stores/projects'

/**
 * A task "without a project" goes to its client's no-project project, which
 * the first such task makes (domain/defaultProject.ts). Call it before the
 * create; for any other project it does nothing.
 */
export function useEnsureProject() {
  const { t } = useI18n()
  const projects = useProjectsStore()

  return async function ensureProject(projectId: string): Promise<void> {
    if (!isDefaultProjectId(projectId) || projects.items.some((p) => p.id === projectId)) return
    await projects.ensureDefault({
      clientId: clientOfDefaultProject(projectId),
      name: t('task.noProject'),
    })
  }
}
