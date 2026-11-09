import { defineStore } from 'pinia'
import { usePlanStore } from '@/stores/plan'
import { onlyTidies } from '@/capabilities/tidyOnly'
import { defaultProjectId } from '@/domain/defaultProject'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import type { Project, NewProject } from '@/domain/types'

export const useProjectsStore = defineStore('projects', () => {
  const items = ref<Project[]>([])
  const lookup = ref<Map<string, Project>>(new Map())
  /** Set once `lookup` has been read: before that, a project missing from it says nothing. */
  const allLoaded = ref(false)
  const loading = ref(false)
  /** Set once the first load has finished: before that, an empty list means
   *  "not read yet", not "there are none". */
  const loaded = ref(false)
  const error = ref<string | null>(null)

  async function load() {
    loading.value = true
    error.value = null
    try {
      const repo = await getRepository()
      items.value = await repo.listProjects()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
      loaded.value = true
    }
  }

  async function loadAll() {
    try {
      const repo = await getRepository()
      const all = await repo.listAllProjects()
      lookup.value = new Map(all.map((p) => [p.id, p]))
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      allLoaded.value = true
    }
  }

  async function create(input: NewProject): Promise<Project> {
    usePlanStore().guardCreate('project', {
      workspaceId: input.workspaceId,
      clientId: input.clientId ?? null,
    })
    error.value = null
    try {
      const repo = await getRepository()
      const created = await repo.createProject(input)
      await Promise.all([load(), loadAll()])
      return created
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /** The client's no-project project, made when missing (Repository.ensureDefaultProject). */
  async function ensureDefault(input: { clientId: string; name: string }): Promise<Project> {
    usePlanStore().guardProject(defaultProjectId(input.clientId))
    error.value = null
    try {
      const repo = await getRepository()
      const project = await repo.ensureDefaultProject(input)
      await Promise.all([load(), loadAll()])
      return project
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function update(project: Project, baseline: Project) {
    if (!onlyTidies(project, baseline)) usePlanStore().guardProject(project.id)
    error.value = null
    try {
      const repo = await getRepository()
      await repo.updateProject(
        project,
        baseline, // what the caller loaded - never `project`, or nothing is written
      )
      await Promise.all([load(), loadAll()])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /** Archive a project: as archiving a client does, for one project. */
  async function archive(id: string) {
    error.value = null
    try {
      const repo = await getRepository()
      await useTimerStore().stopInProjects(new Set([id]))
      await repo.archiveProject(id)
      // the lookup too: it is what tells the player the project is archived
      await Promise.all([load(), loadAll()])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  return {
    items,
    lookup,
    allLoaded,
    loading,
    loaded,
    error,
    load,
    loadAll,
    create,
    ensureDefault,
    update,
    archive,
  }
})
