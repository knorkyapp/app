<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useClientsStore } from '@/stores/clients'
import { useToastsStore } from '@/stores/toasts'
import { useViewStore } from '@/stores/view'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { useLeaveGuard } from '@/composables/useLeaveGuard'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ClientForm, { type ClientFormPayload } from '@/components/ClientForm.vue'
import ClientShareCard from '@/components/client/ClientShareCard.vue'
import WorkspaceFieldsCard from '@/components/workspace/WorkspaceFieldsCard.vue'
import type { Client } from '@/domain/types'
import EditorHeader from '@/components/editor/EditorHeader.vue'
import DangerZone from '@/components/danger/DangerZone.vue'
import DangerRow from '@/components/danger/DangerRow.vue'
import { isPlanLimitError } from '@/capabilities/planLimitError'
import BaseButton from '@/components/ui/BaseButton.vue'

const route = useRoute('/client/[id]/edit')
const router = useRouter()
const { t } = useI18n()
const clients = useClientsStore()
const toasts = useToastsStore()
const view = useViewStore()

const id = computed(() => route.params.id)
const client = computed(
  () => clients.lookup.get(id.value) ?? clients.items.find((c) => c.id === id.value) ?? null,
)
const isArchived = computed(() => !!client.value?.archived)

onMounted(() => Promise.all([clients.load(), clients.loadAll()]))

// The row this page loaded, frozen the first time it resolves. A sync reload
// can replace `client.value` with another device's change while the page is
// open; diffing against that live row would make the form's stale value for
// an untouched field look "changed", and `save()` would write it back over
// the other device's edit. Mirrors `history.vue`'s `editingBaseline`.
// `save()` re-arms it after each successful save (see there for how).
//
// Reset whenever `id` changes: `RouterView` reuses this page instance across
// a param-only navigation (`/client/a/edit` -> `/client/b/edit`), and a
// leftover snapshot would make a save on the new row diff against the old
// one. A single watcher does both the reset and the capture, so their order
// is fixed.
const baseline = ref<Client | null>(null)
let baselineForId: string | null = null
watch(
  client,
  (c) => {
    if (baselineForId !== id.value) {
      baseline.value = null
      baselineForId = id.value
    }
    if (c && !baseline.value) baseline.value = c
  },
  { immediate: true },
)

// True once this page has definitely seen the row it was opened for exist,
// and it is now gone, as opposed to a bad id that never resolved at all.
// Distinguishes "was deleted" from "not found" in the template below.
const wasDeleted = computed(() => !client.value && baseline.value !== null)

const form = ref<InstanceType<typeof ClientForm> | null>(null)
const canSave = ref(false)
const justSaved = ref(false)
const dirty = ref(false)
// A client deleted elsewhere takes the form with it; there is nothing left to lose.
const leaveGuard = useLeaveGuard(() => dirty.value && !!client.value)

// Track dirtiness from the form; editing again clears the "Saved" confirmation.
function onCanSave(v: boolean) {
  canSave.value = v
  if (v) justSaved.value = false
}

const crumbs = computed(() => [
  { label: t('nav.clients'), to: '/clients' },
  { label: client.value?.name ?? '…', to: '/' },
  { label: t('common.edit') },
])

useBreadcrumbs(crumbs)

async function save(payload: ClientFormPayload) {
  if (!baseline.value) return
  try {
    const next = { ...baseline.value, ...payload }
    await clients.update(next, baseline.value)
    // The new baseline takes every field this page can write from `payload`,
    // what the form holds, not from the persisted row. The form never
    // re-syncs from props after mount, so if a field drifted remotely between
    // two saves, a baseline taken from the persisted row would make the
    // form's unchanged value look "changed" next time, and the save would
    // write it back over the remote edit. `update()` has already reloaded the
    // store, so `persisted` is fresh.
    const persisted = clients.lookup.get(id.value)
    // Goals follow the same rule: the form's list (`payload.goals`), never
    // `persisted.goals` wholesale. A remote goal the form never learned about
    // would otherwise enter the baseline, light up Save with no user edit,
    // and be tombstoned by the next save. Ids come from the persisted row,
    // matched by id or else by minutes, the same key ClientForm adopts ids
    // by (a new goal only gets its id there).
    const claimed = new Set<string>()
    const previous = baseline.value
    const goals = !persisted
      ? previous.goals
      : payload.goals.flatMap((g) => {
          const match =
            persisted.goals.find((p) => p.id === g.id && !claimed.has(p.id)) ??
            persisted.goals.find((p) => p.minutes === g.minutes && !claimed.has(p.id))
          if (!match) return []
          claimed.add(match.id)
          return [{ ...match, label: g.label, minutes: g.minutes }]
        })
    baseline.value = { ...(persisted ?? previous), ...payload, goals }
    justSaved.value = true // stay on the page; confirm inline
  } catch (e) {
    // `clients.update` rethrows. Surface it, or a refused save looks exactly
    // like a saved one. The plan's upgrade window says why on its own.
    if (isPlanLimitError(e)) return
    toasts.show({ message: t('client.saveFailed', { error: (e as Error).message }) })
  }
}
async function archive() {
  if (!client.value) return
  await clients.archive(client.value.id)
  view.selectClient(clients.items[0]?.id ?? null)
  router.push('/')
}
async function remove() {
  if (!client.value) return
  await clients.remove(client.value.id)
  leaveGuard.release() // the client is gone, and its unsaved edits with it
  view.selectClient(clients.items[0]?.id ?? null)
  router.push('/')
}
</script>

<template>
  <section class="page stack">
    <EditorHeader :title="$t('client.edit')" :saved="justSaved && !canSave">
      <BaseButton
        v-if="client"
        variant="primary"
        class="cta"
        data-test="client-save"
        :disabled="!canSave"
        @click="form?.submit()"
      >
        {{ $t('common.save') }}
      </BaseButton>
    </EditorHeader>

    <p v-if="wasDeleted" class="card muted" data-test="client-deleted">
      {{ $t('client.wasDeleted') }}
    </p>
    <p v-else-if="!client" class="card muted" data-test="client-missing">
      {{ $t('client.notFound') }}
    </p>

    <template v-else>
      <div class="card form-card">
        <ClientForm
          :key="id"
          ref="form"
          :initial="baseline"
          @submit="save"
          @cancel="router.push('/')"
          @can-save="onCanSave"
          @dirty="dirty = $event"
        />
      </div>

      <WorkspaceFieldsCard
        :key="`fields-${id}`"
        :workspace-id="client.workspaceId"
        :client-id="id"
      />

      <ClientShareCard :key="`share-${id}`" :client-id="id" />

      <DangerZone>
        <DangerRow
          :title="isArchived ? $t('common.delete') : $t('common.archive')"
          :hint="isArchived ? $t('client.deleteHint') : $t('client.archiveHint')"
        >
          <BaseButton
            v-if="!isArchived"
            variant="danger"
            data-test="client-archive"
            @click="archive"
          >
            {{ $t('common.archive') }}
          </BaseButton>
          <BaseButton v-else variant="danger" data-test="client-delete" @click="remove">
            {{ $t('common.delete') }}
          </BaseButton>
        </DangerRow>
      </DangerZone>
    </template>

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
