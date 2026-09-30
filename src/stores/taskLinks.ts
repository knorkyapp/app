import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { IssueSource, NewTaskLink, TaskLink } from '@/storage/Repository'
import type { NewTask, Task } from '@/domain/types'

export const useTaskLinksStore = defineStore('taskLinks', () => {
  const byTask = ref<Map<string, TaskLink>>(new Map())
  const error = ref<string | null>(null)

  function index(links: TaskLink[]): void {
    byTask.value = new Map(links.map((l) => [l.taskId, l]))
  }

  async function loadAll(): Promise<void> {
    try {
      const repo = await getRepository()
      index(await repo.listTaskLinks())
    } catch (e) {
      error.value = (e as Error).message
    }
  }

  /** Create the task and its link in one repository call, then re-index. */
  async function createFromIssue(input: NewTask, link: NewTaskLink): Promise<Task> {
    error.value = null
    try {
      const repo = await getRepository()
      const task = await repo.createTaskFromIssue(input, link)
      await loadAll()
      return task
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /** Attach an issue to a task that already exists — the other half of
   *  `createFromIssue`, for a task typed by hand that names its issue in the
   *  title. Only the one entry changes, so the index is patched rather than
   *  refetched in full. */
  async function link(taskId: string, input: NewTaskLink): Promise<TaskLink> {
    error.value = null
    try {
      const repo = await getRepository()
      const created = await repo.linkTask(taskId, input)
      byTask.value = new Map(byTask.value).set(taskId, created)
      return created
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  const linkFor = (taskId: string): TaskLink | null => byTask.value.get(taskId) ?? null

  /** The task already holding this issue, or null — drives the "Added" state. */
  function taskForIssue(source: IssueSource, externalId: string): string | null {
    for (const l of byTask.value.values()) {
      if (l.source === source && l.externalId === externalId) return l.taskId
    }
    return null
  }

  return { byTask, error, loadAll, createFromIssue, link, linkFor, taskForIssue }
})
