<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import WorkspaceForm, { type WorkspaceFormPayload } from '@/components/WorkspaceForm.vue'
import EditorHeader from '@/components/editor/EditorHeader.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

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
    <EditorHeader :title="$t('workspace.new')" :subtitle="$t('workspace.newSubtitle')">
      <BaseButton
        variant="primary"
        class="cta"
        data-test="workspace-create"
        :disabled="!canSave"
        @click="form?.submit()"
      >
        {{ $t('workspace.add') }}
      </BaseButton>
    </EditorHeader>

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
.form-card {
  padding: var(--space-6);
}
</style>
