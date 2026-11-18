<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useClientsStore } from '@/stores/clients'
import { useViewStore } from '@/stores/view'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { useLeaveGuard } from '@/composables/useLeaveGuard'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ClientForm, { type ClientFormPayload } from '@/components/ClientForm.vue'
import EditorHeader from '@/components/editor/EditorHeader.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const router = useRouter()
const { t } = useI18n()
const clients = useClientsStore()
const view = useViewStore()
const ws = useWorkspacesStore()

const form = ref<InstanceType<typeof ClientForm> | null>(null)
const canSave = ref(false)
const dirty = ref(false)
const leaveGuard = useLeaveGuard(dirty)

const crumbs = computed(() => [
  { label: t('nav.clients'), to: '/clients' },
  { label: t('client.new') },
])

useBreadcrumbs(crumbs)

async function save(payload: ClientFormPayload) {
  // The selected workspace may have been archived/deleted elsewhere since it
  // was picked (stale selection). Fall back to the default workspace rather
  // than attaching the client to a dangling id that renders under no section.
  const selected = view.selectedWorkspaceId
  const workspaceId = selected && ws.lookup.get(selected) ? selected : (await ws.ensureDefault()).id
  const created = await clients.create({ ...payload, workspaceId })
  if (created) view.selectClient(created.id)
  leaveGuard.release() // saved: leaving loses nothing
  router.push('/')
}
</script>

<template>
  <section class="page stack">
    <EditorHeader :title="$t('client.new')" :subtitle="$t('client.newSubtitle')">
      <BaseButton
        variant="primary"
        class="cta"
        data-test="client-create"
        :disabled="!canSave"
        @click="form?.submit()"
      >
        {{ $t('client.add') }}
      </BaseButton>
    </EditorHeader>

    <div class="card form-card">
      <ClientForm
        ref="form"
        @submit="save"
        @cancel="router.push('/clients')"
        @can-save="canSave = $event"
        @dirty="dirty = $event"
      />
    </div>

    <ConfirmDialog
      v-if="leaveGuard.asking.value"
      :title="$t('client.leaveTitle')"
      :message="$t('client.leaveMessage')"
      :confirm-label="$t('client.leaveConfirm')"
      :cancel-label="$t('client.leaveCancel')"
      @confirm="leaveGuard.leave"
      @cancel="leaveGuard.stay"
    />
  </section>
</template>

<style scoped>
.form-card {
  padding: var(--space-6);
}
</style>
