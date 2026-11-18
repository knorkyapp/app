<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import ProjectForm, { type ProjectFormPayload } from '@/components/ProjectForm.vue'
import type { Project } from '@/domain/types'
import EditorHeader from '@/components/editor/EditorHeader.vue'
import DangerZone from '@/components/danger/DangerZone.vue'
import DangerRow from '@/components/danger/DangerRow.vue'
import WorkspaceFieldsCard from '@/components/workspace/WorkspaceFieldsCard.vue'
import ProjectShareCard from '@/components/project/ProjectShareCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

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
  { label: project.value?.name ?? '…' },
  { label: t('common.edit') },
])

useBreadcrumbs(crumbs)

async function save(payload: ProjectFormPayload) {
  if (!baseline.value) return
  const next = { ...baseline.value, ...payload }
  await projects.update(next, baseline.value)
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
  // an archived project must not stay selected, or the sidebar would keep a
  // highlighted row for something it no longer lists
  if (view.selectedLooseProjectId === target.id) view.selectLooseProject(null)
  if (view.selectedProjectId === target.id) view.selectProject('all')
  router.push('/')
}
</script>

<template>
  <section class="page stack">
    <EditorHeader :title="$t('project.edit')" :saved="justSaved && !canSave">
      <BaseButton
        v-if="project"
        variant="primary"
        class="cta"
        data-test="project-save"
        :disabled="!canSave"
        @click="form?.submit()"
      >
        {{ $t('common.save') }}
      </BaseButton>
    </EditorHeader>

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

      <WorkspaceFieldsCard
        :key="`fields-${id}`"
        :workspace-id="project.workspaceId"
        :project-id="id"
      />
      <ProjectShareCard :key="`share-${id}`" :project-id="id" />

      <DangerZone>
        <DangerRow
          :title="$t('common.archive')"
          :hint="isArchived ? $t('project.archivedHint') : $t('project.archiveHint')"
        >
          <BaseButton
            v-if="!isArchived"
            variant="danger"
            data-test="project-archive"
            @click="archive"
          >
            {{ $t('common.archive') }}
          </BaseButton>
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
