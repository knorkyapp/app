<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Check } from '@lucide/vue'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import WorkspaceForm, { type WorkspaceFormPayload } from '@/components/WorkspaceForm.vue'
import type { Workspace } from '@/domain/types'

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
  { label: workspace.value?.name ?? '…', to: '/settings/workspaces' },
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
    <header class="editor-head">
      <h1>{{ $t('workspace.edit') }}</h1>
      <div v-if="workspace" class="head-actions">
        <Transition name="fade">
          <span v-if="justSaved && !canSave" class="saved" data-test="saved-flag">
            <Check :size="15" />
            {{ $t('common.saved') }}
          </span>
        </Transition>
        <button
          type="button"
          class="cta"
          data-test="workspace-save"
          :disabled="!canSave"
          @click="form?.submit()"
        >
          {{ $t('common.save') }}
        </button>
      </div>
    </header>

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

      <div class="card danger-zone">
        <h2>{{ $t('settings.dangerZone') }}</h2>
        <div class="danger-row">
          <div class="danger-text">
            <strong>{{ isArchived ? $t('common.delete') : $t('common.archive') }}</strong>
            <p class="muted small">
              {{ isArchived ? $t('workspace.deleteHint') : $t('workspace.archiveHint') }}
            </p>
          </div>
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
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}
.editor-head h1 {
  margin: 0;
}
.head-actions {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.saved {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--success);
  font-size: 0.85rem;
  font-weight: 600;
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
.form-card {
  padding: var(--space-6);
}
.cta {
  flex: 0 0 auto;
  padding: var(--space-3) var(--space-6);
  font-size: 0.9rem;
  white-space: nowrap;
  transition:
    transform 0.1s ease,
    filter 0.12s ease;
}
.cta:active:not(:disabled) {
  transform: scale(0.97);
}
.cta:disabled {
  opacity: 0.45;
  cursor: default;
  filter: none;
}
@media (prefers-reduced-motion: reduce) {
  .cta {
    transition: filter 0.12s ease;
  }
  .cta:active:not(:disabled) {
    transform: none;
  }
}

/* danger zone — mirrors the Settings destructive section */
.danger-zone {
  border-color: color-mix(in srgb, var(--danger) 45%, var(--border));
}
.danger-zone h2 {
  color: var(--danger);
  margin: 0 0 var(--space-3);
}
.danger-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
}
.danger-text {
  min-width: 0;
}
.danger-text strong {
  display: block;
}
.small {
  font-size: 0.85rem;
  margin: var(--space-1) 0 0;
}
.danger-btn {
  flex: 0 0 auto;
  background: var(--danger);
  color: #fff;
  border: 1px solid var(--danger);
  border-radius: var(--radius-sm);
  padding: var(--space-2) var(--space-4);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  transition: filter 0.12s ease;
}
.danger-btn:hover {
  filter: brightness(1.08);
}
</style>
