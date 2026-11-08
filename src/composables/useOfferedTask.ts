import { tracksTime } from '@/domain/taskTypes'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'

/**
 * Whether the player may offer a task to start or resume: it is known here,
 * not done, holds time (a to-do never does), and neither its project nor its client is archived.
 *
 * Archiving stops a client's timers but leaves its tasks as they are, so an
 * unarchive brings them back unchanged. Hiding them is the player's job.
 */
export function useOfferedTask(): (taskId: string) => boolean {
  const tasks = useTasksStore()
  const projects = useProjectsStore()
  const clients = useClientsStore()
  return (taskId) => {
    const task = tasks.lookup.get(taskId)
    if (!task || task.done || !tracksTime(task.taskType)) return false
    const project = projects.lookup.get(task.projectId)
    if (project?.archived) return false
    const client = project?.clientId ? clients.lookup.get(project.clientId) : undefined
    return !client?.archived
  }
}
