import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Task } from '@/domain/types'
import { pairId } from '@/storage/sql/common'
import { useProjectsStore } from '@/stores/projects'
import { useTaskFieldsStore } from '@/stores/taskFields'

/**
 * What the task's change history needs to show its field values: each field
 * the task shows (its workspace's, client's and project's), its value row, its name, and how a stored value
 * reads (a selection's option by its label, the id when the option is gone).
 * A removed field is not listed: its values are no longer shown anywhere.
 */
export function useFieldValueHistory(task: () => Task) {
  const { t } = useI18n()
  const projects = useProjectsStore()
  const taskFields = useTaskFieldsStore()

  return computed(() => {
    const current = task()
    const project = projects.lookup.get(current.projectId)
    const fields = project ? taskFields.forProject(project) : []
    return fields.map((field) => ({
      rowId: pairId(current.id, field.id),
      name: field.label,
      show: (value: string | null) =>
        value === null
          ? t('changeHistory.empty')
          : (field.config.options.find((o) => o.id === value)?.label ?? value),
    }))
  })
}
