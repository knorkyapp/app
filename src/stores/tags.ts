import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { NewTag, Tag } from '@/domain/types'

export const useTagsStore = defineStore('tags', () => {
  const items = ref<Tag[]>([]) // active only
  const allItems = ref<Tag[]>([]) // active + archived, active first
  const lookup = ref<Map<string, Tag>>(new Map())
  const loading = ref(false)
  const error = ref<string | null>(null)

  async function load() {
    loading.value = true
    error.value = null
    try {
      const repo = await getRepository()
      items.value = await repo.listTags()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  async function loadAll() {
    try {
      const repo = await getRepository()
      const all = await repo.listAllTags()
      lookup.value = new Map(all.map((t) => [t.id, t]))
      // active first, archived last (stable within each group)
      allItems.value = all.slice().sort((a, b) => Number(a.archived) - Number(b.archived))
    } catch (e) {
      error.value = (e as Error).message
    }
  }

  async function create(input: NewTag) {
    error.value = null
    try {
      const repo = await getRepository()
      const created = await repo.createTag(input)
      await Promise.all([load(), loadAll()])
      return created
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function update(tag: Tag, baseline: Tag) {
    error.value = null
    try {
      const repo = await getRepository()
      const saved = await repo.updateTag(
        tag,
        baseline, // what the caller loaded - never `tag`, or nothing is written
      )
      await Promise.all([load(), loadAll()])
      return saved
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function archive(id: string) {
    error.value = null
    try {
      const repo = await getRepository()
      await repo.archiveTag(id)
      await Promise.all([load(), loadAll()])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function remove(id: string) {
    error.value = null
    try {
      const repo = await getRepository()
      await repo.deleteTag(id)
      await Promise.all([load(), loadAll()])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  return { items, allItems, lookup, loading, error, load, loadAll, create, update, archive, remove }
})
