<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import WorkspaceForm, { type WorkspaceFormPayload } from '@/components/WorkspaceForm.vue'

const router = useRouter()
const { t } = useI18n()
const ws = useWorkspacesStore()
const view = useViewStore()

const form = ref<InstanceType<typeof WorkspaceForm> | null>(null)
const canSave = ref(false)

const crumbs = computed(() => [
  { label: t('nav.workspaces'), to: '/settings/workspaces' },
  { label: t('workspace.new') },
])

useBreadcrumbs(crumbs)

async function save(payload: WorkspaceFormPayload) {
  const created = await ws.create(payload)
  if (created) view.selectWorkspace(created.id)
  router.push('/')
}
</script>

<template>
  <section class="page stack">
    <header class="editor-head">
      <div class="head-text">
        <h1>{{ $t('workspace.new') }}</h1>
        <p class="muted">{{ $t('workspace.newSubtitle') }}</p>
      </div>
      <button
        type="button"
        class="cta"
        data-test="workspace-create"
        :disabled="!canSave"
        @click="form?.submit()"
      >
        {{ $t('workspace.add') }}
      </button>
    </header>

    <div class="card form-card">
      <WorkspaceForm
        ref="form"
        @submit="save"
        @cancel="router.push('/settings/workspaces')"
        @can-save="canSave = $event"
      />
    </div>
  </section>
</template>

<style scoped>
.editor-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
}
.head-text h1 {
  margin: 0 0 var(--space-1);
}
.head-text p {
  margin: 0;
  font-size: 0.9rem;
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
</style>
