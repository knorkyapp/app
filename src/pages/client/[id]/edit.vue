<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Check } from '@lucide/vue'
import { useClientsStore } from '@/stores/clients'
import { useToastsStore } from '@/stores/toasts'
import { useViewStore } from '@/stores/view'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { useLeaveGuard } from '@/composables/useLeaveGuard'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ClientForm, { type ClientFormPayload } from '@/components/ClientForm.vue'
import type { Client } from '@/domain/types'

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
    // like a saved one.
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
    <header class="editor-head">
      <h1>{{ $t('client.edit') }}</h1>
      <div v-if="client" class="head-actions">
        <Transition name="fade">
          <span v-if="justSaved && !canSave" class="saved" data-test="saved-flag">
            <Check :size="15" />
            {{ $t('common.saved') }}
          </span>
        </Transition>
        <button
          type="button"
          class="cta"
          data-test="client-save"
          :disabled="!canSave"
          @click="form?.submit()"
        >
          {{ $t('common.save') }}
        </button>
      </div>
    </header>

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

      <div class="card danger-zone">
        <h2>{{ $t('settings.dangerZone') }}</h2>
        <div class="danger-row">
          <div class="danger-text">
            <strong>{{ isArchived ? $t('common.delete') : $t('common.archive') }}</strong>
            <p class="muted small">
              {{ isArchived ? $t('client.deleteHint') : $t('client.archiveHint') }}
            </p>
          </div>
          <button
            v-if="!isArchived"
            type="button"
            class="danger-btn"
            data-test="client-archive"
            @click="archive"
          >
            {{ $t('common.archive') }}
          </button>
          <button v-else type="button" class="danger-btn" data-test="client-delete" @click="remove">
            {{ $t('common.delete') }}
          </button>
        </div>
      </div>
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
