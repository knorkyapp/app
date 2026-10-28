import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTagsStore } from '@/stores/tags'
import { TAG_COLOR_PRESETS } from '@/utils/colors'
import type { Tag } from '@/domain/types'

/**
 * The new-tag form's state and its one way to save: the settings page and the
 * task side's TagCreateForm both make tags through this, so both refuse the
 * same names and both write through the tags store (which reloads both lists).
 *
 * `submit` resolves to the created tag, or `null` when it said why not in
 * `error`. On success the form starts over: an empty name, the first colour.
 */
export function useTagCreate(workspaceId: () => string) {
  const { t } = useI18n()
  const tags = useTagsStore()

  const name = ref('')
  const color = ref<string>(TAG_COLOR_PRESETS[0])
  const error = ref('')
  const saving = ref(false)

  async function submit(): Promise<Tag | null> {
    if (saving.value) return null
    error.value = ''
    const trimmed = name.value.trim()
    if (!trimmed) {
      error.value = t('tags.nameRequired')
      return null
    }
    // archived tags count, otherwise "create" would quietly make a second
    // Urgent that only differs by the one you can't see
    const duplicate = tags.allItems.some(
      (tag) =>
        tag.workspaceId === workspaceId() &&
        tag.name.trim().toLowerCase() === trimmed.toLowerCase(),
    )
    if (duplicate) {
      error.value = t('tags.duplicate', { name: trimmed })
      return null
    }
    saving.value = true
    try {
      const created = await tags.create({
        workspaceId: workspaceId(),
        name: trimmed,
        color: color.value,
      })
      name.value = ''
      color.value = TAG_COLOR_PRESETS[0]
      return created
    } catch (e) {
      error.value = t('tags.createFailed', { error: (e as Error).message })
      return null
    } finally {
      saving.value = false
    }
  }

  return { name, color, error, saving, submit }
}
