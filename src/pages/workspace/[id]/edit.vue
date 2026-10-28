<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import WorkspaceForm, { type WorkspaceFormPayload } from '@/components/WorkspaceForm.vue'
import type { Workspace } from '@/domain/types'
import EditorHeader from '@/components/editor/EditorHeader.vue'
import DangerZone from '@/components/danger/DangerZone.vue'
import DangerRow from '@/components/danger/DangerRow.vue'
import WorkspaceFieldsCard from '@/components/workspace/WorkspaceFieldsCard.vue'

const route = useRoute('/workspace/[id]/edit')
const router = useRouter()
const { t } = useI18n()
const ws = useWorkspacesStore()
const view = useViewStore()

const id = computed(() => route.params.id)
const workspace = computed(
  () => ws.lookup.get(id.value) ?? ws.items.find((w) => w.id === id.value) ?? null,
)
const isArchived = computed(() => !!workspace.value?.archived)

onMounted(() => Promise.all([ws.load(), ws.loadAll()]))

// The row this page loaded, frozen the first time it resolves and reset
// whenever `id` changes. See the matching comment in `client/[id]/edit.vue`
// for why `save()` diffs against this rather than the live `workspace.value`,
// and why a route param change (RouterView reuses this page) needs a reset.
const baseline = ref<Workspace | null>(null)
let baselineForId: string | null = null
watch(
  workspace,
  (w) => {
    if (baselineForId !== id.value) {
      baseline.value = null
      baselineForId = id.value
    }
    if (w && !baseline.value) baseline.value = w
  },
  { immediate: true },
)

// True once this page has definitely seen the row it was opened for exist,
// and it is now gone, as opposed to a bad id that never resolved at all.
const wasDeleted = computed(() => !workspace.value && baseline.value !== null)

const form = ref<InstanceType<typeof WorkspaceForm> | null>(null)
const canSave = ref(false)
const justSaved = ref(false)

// Track dirtiness from the form; editing again clears the "Saved" confirmation.
function onCanSave(v: boolean) {
  canSave.value = v
  if (v) justSaved.value = false
}

const crumbs = computed(() => [
  { label: t('nav.workspaces'), to: '/settings/workspaces' },
  { label: workspace.value?.name ?? '…' },
  { label: t('common.edit') },
])

useBreadcrumbs(crumbs)

async function save(payload: WorkspaceFormPayload) {
  if (!baseline.value) return
  const next = { ...baseline.value, ...payload }
  await ws.update(next, baseline.value)
  // Re-arm from what the form holds (`payload`), not the persisted row alone;
  // see `save()` in `client/[id]/edit.vue` for why. `update()` has already
  // reloaded the store.
  const persisted = ws.lookup.get(id.value)
  baseline.value = persisted ? { ...persisted, ...payload } : next
  justSaved.value = true // stay on the page; confirm inline
}
async function archive() {
  if (!workspace.value) return
  const id = workspace.value.id
  await ws.archive(id)
  // an archived workspace must not stay the active selection, or the next
  // "add client" would attach to a workspace hidden from the sidebar
  if (view.selectedWorkspaceId === id) view.selectWorkspace(null)
  router.push('/settings/workspaces')
}
async function remove() {
  if (!workspace.value) return
  const id = workspace.value.id
  await ws.remove(id)
  // same guard as archive(). The id is captured before the await because
  // workspace.value is gone from the store after a hard delete.
  if (view.selectedWorkspaceId === id) view.selectWorkspace(null)
  router.push('/settings/workspaces')
}
</script>

<template>
  <section class="page stack">
    <EditorHeader :title="$t('workspace.edit')" :saved="justSaved && !canSave">
      <button
        v-if="workspace"
        type="button"
        class="cta"
        data-test="workspace-save"
        :disabled="!canSave"
        @click="form?.submit()"
      >
        {{ $t('common.save') }}
      </button>
    </EditorHeader>

    <p v-if="wasDeleted" class="card muted" data-test="workspace-deleted">
      {{ $t('workspace.wasDeleted') }}
    </p>
    <p v-else-if="!workspace" class="card muted" data-test="workspace-missing">
      {{ $t('workspace.notFound') }}
    </p>

    <template v-else>
      <div class="card form-card">
        <WorkspaceForm
          :key="id"
          ref="form"
          :initial="baseline"
          @submit="save"
          @cancel="router.push('/settings/workspaces')"
          @can-save="onCanSave"
        />
      </div>

      <WorkspaceFieldsCard :workspace-id="id" />

      <DangerZone>
        <DangerRow
          :title="isArchived ? $t('common.delete') : $t('common.archive')"
          :hint="isArchived ? $t('workspace.deleteHint') : $t('workspace.archiveHint')"
        >
          <button
            v-if="!isArchived"
            type="button"
            class="danger-btn"
            data-test="workspace-archive"
            @click="archive"
          >
            {{ $t('common.archive') }}
          </button>
          <button
            v-else
            type="button"
            class="danger-btn"
            data-test="workspace-delete"
            @click="remove"
          >
            {{ $t('common.delete') }}
          </button>
        </DangerRow>
      </DangerZone>
    </template>
  </section>
</template>

<style scoped>
.form-card {
  padding: var(--space-6);
}
</style>
