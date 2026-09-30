<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Check } from '@lucide/vue'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import ProjectForm, { type ProjectFormPayload } from '@/components/ProjectForm.vue'
import type { Project } from '@/domain/types'

const route = useRoute('/project/[id]/edit')
const router = useRouter()
const { t } = useI18n()
const projects = useProjectsStore()
const view = useViewStore()

const id = computed(() => route.params.id)
// `items` holds the active projects, `lookup` also the archived ones. An
// archived project is still reachable by URL, so both are consulted.
const project = computed(
  () => projects.lookup.get(id.value) ?? projects.items.find((p) => p.id === id.value) ?? null,
)
const isArchived = computed(() => !!project.value?.archived)

onMounted(() => Promise.all([projects.load(), projects.loadAll()]))

// The row this page loaded, frozen the first time it resolves and reset
// whenever `id` changes. See the matching comment in `client/[id]/edit.vue`
// for why `save()` diffs against this rather than the live `project.value`,
// and why a route param change (RouterView reuses this page) needs a reset.
const baseline = ref<Project | null>(null)
let baselineForId: string | null = null
watch(
  project,
  (p) => {
    if (baselineForId !== id.value) {
      baseline.value = null
      baselineForId = id.value
    }
    if (p && !baseline.value) baseline.value = p
  },
  { immediate: true },
)

// True once this page has definitely seen the row it was opened for exist,
// and it is now gone, as opposed to a bad id that never resolved at all.
const wasDeleted = computed(() => !project.value && baseline.value !== null)

const form = ref<InstanceType<typeof ProjectForm> | null>(null)
const canSave = ref(false)
const justSaved = ref(false)

// Track dirtiness from the form; editing again clears the "Saved" confirmation.
function onCanSave(v: boolean) {
  canSave.value = v
  if (v) justSaved.value = false
}

const crumbs = computed(() => [
  { label: t('nav.tasks'), to: '/' },
  { label: project.value?.name ?? '…', to: '/' },
  { label: t('common.edit') },
])

useBreadcrumbs(crumbs)

async function save(payload: ProjectFormPayload) {
  if (!baseline.value) return
  const next = { ...baseline.value, ...payload }
  await projects.update(next, baseline.value)
  await projects.loadAll() // keep the archived-inclusive lookup in step
  // Re-arm from what the form holds (`payload`), not the persisted row alone;
  // see `save()` in `client/[id]/edit.vue` for why.
  const persisted = projects.lookup.get(id.value)
  baseline.value = persisted ? { ...persisted, ...payload } : next
  justSaved.value = true // stay on the page; confirm inline
}
async function archive() {
  const target = project.value
  if (!target) return
  await projects.archive(target.id)
  await projects.loadAll()
  // an archived project must not stay selected, or the sidebar would keep a
  // highlighted row for something it no longer lists
  if (view.selectedLooseProjectId === target.id) view.selectLooseProject(null)
  if (view.selectedProjectId === target.id) view.selectProject('all')
  router.push('/')
}
</script>

<template>
  <section class="page stack">
    <header class="editor-head">
      <h1>{{ $t('project.edit') }}</h1>
      <div v-if="project" class="head-actions">
        <Transition name="fade">
          <span v-if="justSaved && !canSave" class="saved" data-test="saved-flag">
            <Check :size="15" />
            {{ $t('common.saved') }}
          </span>
        </Transition>
        <button
          type="button"
          class="cta"
          data-test="project-save"
          :disabled="!canSave"
          @click="form?.submit()"
        >
          {{ $t('common.save') }}
        </button>
      </div>
    </header>

    <p v-if="wasDeleted" class="card muted" data-test="project-deleted">
      {{ $t('project.wasDeleted') }}
    </p>
    <p v-else-if="!project" class="card muted" data-test="project-missing">
      {{ $t('project.notFound') }}
    </p>

    <template v-else>
      <div class="card form-card">
        <ProjectForm
          :key="id"
          ref="form"
          :initial="baseline"
          @submit="save"
          @cancel="router.push('/')"
          @can-save="onCanSave"
        />
      </div>

      <div class="card danger-zone">
        <h2>{{ $t('settings.dangerZone') }}</h2>
        <div class="danger-row">
          <div class="danger-text">
            <strong>{{ $t('common.archive') }}</strong>
            <p class="muted small">
              {{ isArchived ? $t('project.archivedHint') : $t('project.archiveHint') }}
            </p>
          </div>
          <button
            v-if="!isArchived"
            type="button"
            class="danger-btn"
            data-test="project-archive"
            @click="archive"
          >
            {{ $t('common.archive') }}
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
