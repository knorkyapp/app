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
    <header class="editor-head">
      <div class="head-text">
        <h1>{{ $t('client.new') }}</h1>
        <p class="muted">{{ $t('client.newSubtitle') }}</p>
      </div>
      <button
        type="button"
        class="cta"
        data-test="client-create"
        :disabled="!canSave"
        @click="form?.submit()"
      >
        {{ $t('client.add') }}
      </button>
    </header>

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
