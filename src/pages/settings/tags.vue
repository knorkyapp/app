<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check } from '@lucide/vue'
import { useTagsStore } from '@/stores/tags'
import { useViewStore } from '@/stores/view'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useToastsStore } from '@/stores/toasts'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { TAG_COLOR_PRESETS as PRESETS } from '@/utils/colors'
import type { Tag } from '@/domain/types'

const { t } = useI18n()
const tags = useTagsStore()
const view = useViewStore()
const workspaces = useWorkspacesStore()
const toasts = useToastsStore()

onMounted(() => void Promise.all([tags.loadAll(), workspaces.load(), workspaces.loadAll()]))

const newName = ref('')
const newColor = ref<string>(PRESETS[0])
const formError = ref('')

// This page isn't scoped to a single workspace by a prop (settings has no
// workspace picker of its own) — fall back to whatever the app already has
// selected, then the first known workspace, same as SavedViewMenu.
function currentWorkspaceId(): string {
  return view.selectedWorkspaceId ?? workspaces.allItems[0]?.id ?? ''
}

const workspaceTags = computed(() =>
  tags.allItems.filter((tg) => tg.workspaceId === currentWorkspaceId()),
)

function reportFailure(key: string, e: unknown) {
  toasts.show({ message: t(key, { error: (e as Error).message }) })
}

async function createTag() {
  formError.value = ''
  const name = newName.value.trim()
  if (!name) {
    formError.value = t('tags.nameRequired')
    return
  }
  const duplicate = workspaceTags.value.some(
    (tg) => tg.name.trim().toLowerCase() === name.toLowerCase(),
  )
  if (duplicate) {
    formError.value = t('tags.duplicate', { name })
    return
  }
  const workspaceId = currentWorkspaceId()
  try {
    await tags.create({ workspaceId, name, color: newColor.value })
    newName.value = ''
    newColor.value = PRESETS[0]
  } catch (e) {
    formError.value = t('tags.createFailed', { error: (e as Error).message })
  }
}

async function toggleArchive(tag: Tag) {
  try {
    if (tag.archived) await tags.update({ ...tag, archived: false }, tag)
    else await tags.archive(tag.id)
  } catch (e) {
    reportFailure('tags.updateFailed', e)
  }
}

// ---- delete: behind the shared confirm dialog — a hard delete that also
// drops the tag from every task that carried it, so it needs a stop first ----

const pendingDelete = ref<Tag | null>(null)
function askDelete(tag: Tag) {
  pendingDelete.value = tag
}
function cancelDelete() {
  pendingDelete.value = null
}
async function confirmDelete() {
  const tag = pendingDelete.value
  pendingDelete.value = null
  if (!tag) return
  try {
    await tags.remove(tag.id)
  } catch (e) {
    reportFailure('tags.deleteFailed', e)
  }
}
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('tags.title') }}</h2>

    <div class="create-row">
      <div class="swatches">
        <button
          v-for="c in PRESETS"
          :key="c"
          type="button"
          class="swatch-btn"
          :class="{ sel: newColor === c }"
          :style="{ background: c }"
          :data-test="`tag-color-${c}`"
          :aria-label="t('tags.colorLabel', { color: c })"
          :aria-pressed="newColor === c"
          @click="newColor = c"
        >
          <Check v-if="newColor === c" :size="13" :stroke-width="3" class="swatch-check" />
        </button>
      </div>
      <input
        v-model="newName"
        type="text"
        data-test="tag-name"
        :placeholder="$t('tags.namePlaceholder')"
        @keyup.enter="createTag"
      />
      <button type="button" data-test="tag-create" @click="createTag">
        {{ $t('tags.add') }}
      </button>
    </div>
    <p v-if="formError" class="error" data-test="tag-error">{{ formError }}</p>

    <ul v-if="workspaceTags.length" class="tag-list">
      <li
        v-for="tag in workspaceTags"
        :key="tag.id"
        class="tag-row"
        :class="{ archived: tag.archived }"
      >
        <span class="dot" :style="{ background: tag.color }" />
        <span class="tag-name">{{ tag.name }}</span>
        <button
          type="button"
          class="secondary"
          :data-test="tag.archived ? `tag-unarchive-${tag.id}` : `tag-archive-${tag.id}`"
          @click="toggleArchive(tag)"
        >
          {{ tag.archived ? $t('tags.unarchive') : $t('tags.archive') }}
        </button>
        <button
          type="button"
          class="ghost danger-text-btn"
          :data-test="`tag-delete-${tag.id}`"
          @click="askDelete(tag)"
        >
          {{ $t('tags.delete') }}
        </button>
      </li>
    </ul>
    <p v-else class="muted" data-test="tags-empty">{{ $t('tags.empty') }}</p>

    <ConfirmDialog
      v-if="pendingDelete"
      :title="$t('tags.deleteConfirm', { name: pendingDelete.name })"
      :message="$t('tags.inUse')"
      :confirm-label="$t('tags.delete')"
      @confirm="confirmDelete"
      @cancel="cancelDelete"
    />
  </section>
</template>

<style scoped>
.create-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
}
.swatches {
  display: flex;
  gap: var(--space-2);
}
.swatch-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  color: #fff;
  box-shadow: 0 0 0 1px var(--border);
}
.swatch-btn.sel {
  box-shadow:
    0 0 0 2px var(--surface),
    0 0 0 4px var(--text);
}
.swatch-check {
  filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.35));
}
.error {
  margin: 0;
  color: var(--danger);
  font-size: 0.85rem;
}
.tag-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}
.tag-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border-radius: var(--radius-sm);
}
.tag-row:hover {
  background: var(--surface-hover);
}
.tag-row.archived {
  opacity: 0.65;
}
.dot {
  width: 10px;
  height: 10px;
  flex: none;
  border-radius: 50%;
}
.tag-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.danger-text-btn {
  color: var(--danger);
}
</style>
