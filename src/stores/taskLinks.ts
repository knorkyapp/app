import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { getRepository } from '@/storage'
import type { IssueSource, NewTaskLink, TaskLink } from '@/storage/Repository'
import type { NewTask, Task } from '@/domain/types'
import { playSoundEffect } from '@/sound/soundEffects'
import { usePlanStore } from './plan'
import { useTasksStore } from './tasks'

export const useTaskLinksStore = defineStore('taskLinks', () => {
  // A task holds any number of issues and pull requests, in either tracker,
  // in the order they were linked.
  const byTask = ref<Map<string, readonly TaskLink[]>>(new Map())
  const error = ref<string | null>(null)

  function index(links: TaskLink[]): void {
    const next = new Map<string, TaskLink[]>()
    for (const l of links) next.set(l.taskId, [...(next.get(l.taskId) ?? []), l])
    byTask.value = next
  }

  /** How many links there are in all — what a status sync has to cover. */
  const linkCount = computed(() => {
    let n = 0
    for (const list of byTask.value.values()) n += list.length
    return n
  })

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
    usePlanStore().guardCreate('task', { projectId: input.projectId })
    error.value = null
    try {
      const repo = await getRepository()
      const task = await repo.createTaskFromIssue(input, link)
      playSoundEffect('add')
      // the tasks too: the plan counts them, and the next create must see this one
      await Promise.all([loadAll(), useTasksStore().show([task])])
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
    usePlanStore().guardTask(taskId)
    error.value = null
    try {
      const repo = await getRepository()
      const created = await repo.linkTask(taskId, input)
      byTask.value = new Map(byTask.value).set(taskId, [...linksFor(taskId), created])
      return created
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  const NONE: readonly TaskLink[] = []

  /** Every issue the task is linked to; none is an empty list. */
  const linksFor = (taskId: string): readonly TaskLink[] => byTask.value.get(taskId) ?? NONE

  /** The task's first link, for a place with room for one: a card, a search hit. */
  const linkFor = (taskId: string): TaskLink | null => linksFor(taskId)[0] ?? null

  /** Every task linked to this issue; several may share one. */
  function tasksForIssue(source: IssueSource, externalId: string): string[] {
    const found: string[] = []
    for (const list of byTask.value.values()) {
      if (list.some((l) => l.source === source && l.externalId === externalId)) {
        found.push(list[0].taskId)
      }
    }
    return found
  }

  /** The first task linked to this issue, or null — drives the "Added" state. */
  const taskForIssue = (source: IssueSource, externalId: string): string | null =>
    tasksForIssue(source, externalId)[0] ?? null

  return {
    byTask,
    error,
    linkCount,
    loadAll,
    createFromIssue,
    link,
    linksFor,
    linkFor,
    taskForIssue,
    tasksForIssue,
  }
})
