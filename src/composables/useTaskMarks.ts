import { useI18n } from 'vue-i18n'
import type { Task } from '@/domain/types'
import { useTasksStore } from '@/stores/tasks'
import { useToastsStore } from '@/stores/toasts'
import { announce } from '@/a11y/announcer'
import { isPlanLimitError } from '@/capabilities/planLimitError'
import { localDay } from '@/utils/dueDate'

// Marking a task important (the star) and picking it for today (My Day), from
// a card, the task's details or the My Day page. Each change is saved like any
// other task edit and told to screen readers, since the icon alone changes.
export function useTaskMarks() {
  const { t } = useI18n()
  const tasks = useTasksStore()
  const toasts = useToastsStore()

  async function save(next: Task, task: Task, said: string): Promise<boolean> {
    try {
      await tasks.update(next, task)
      announce(said)
      return true
    } catch (e) {
      if (!isPlanLimitError(e)) {
        toasts.show({ message: t('myDay.saveFailed', { message: (e as Error).message }) })
      }
      return false
    }
  }

  function setStarred(task: Task, starred: boolean): Promise<boolean> {
    const said = t(starred ? 'myDay.starredSaid' : 'myDay.unstarredSaid', { title: task.title })
    return save({ ...task, starred }, task, said)
  }

  /** On today's My Day, or off it; `today` is the local day the page shows. */
  function setOnMyDay(task: Task, on: boolean, today: string = localDay()): Promise<boolean> {
    const said = t(on ? 'myDay.addedSaid' : 'myDay.removedSaid', { title: task.title })
    return save({ ...task, myDay: on ? today : null }, task, said)
  }

  return { setStarred, setOnMyDay }
}
