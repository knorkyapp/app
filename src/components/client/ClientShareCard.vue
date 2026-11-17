<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useClientShareLinks } from '@/composables/useClientShareLinks'
import { MAX_LINKS_PER_CLIENT, type ShareChoices, type ShareLink } from '@/integrations/shareLinks'
import { ApiError } from '@/sync/apiClient'
import ShareLinkForm from './ShareLinkForm.vue'
import ShareLinkItem from './ShareLinkItem.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// A client's page in the app: the links that show them parts of their work
// without an account, each with its own name and sections. Signed out there
// is nothing here: only a synced account's data is on the server.
const props = defineProps<{ clientId: string }>()
const { t } = useI18n()
const share = useClientShareLinks(() => props.clientId)
const { state, links, busy } = share

const adding = ref(false)
const editing = ref<string | null>(null)
const revoking = ref<ShareLink | null>(null)
const problem = ref<string | null>(null)

const full = computed(() => links.value.length >= MAX_LINKS_PER_CLIENT)

function startAdding(): void {
  editing.value = null
  problem.value = null
  adding.value = true
}

function startEditing(id: string): void {
  adding.value = false
  problem.value = null
  editing.value = id
}

/** Closes the add or edit form, and the problem a save left with it. */
function closeForm(): void {
  adding.value = false
  editing.value = null
  problem.value = null
}

function saveFailed(err: unknown): string {
  return err instanceof ApiError && err.status === 409
    ? t('client.share.full', { max: MAX_LINKS_PER_CLIENT })
    : t('client.share.saveFailed')
}

async function create(choices: ShareChoices): Promise<void> {
  problem.value = null
  try {
    await share.create(choices)
    adding.value = false
  } catch (err) {
    problem.value = saveFailed(err)
  }
}

async function update(id: string, choices: ShareChoices): Promise<void> {
  problem.value = null
  try {
    await share.update(id, choices)
    editing.value = null
  } catch (err) {
    problem.value = saveFailed(err)
  }
}

async function revoke(): Promise<void> {
  const link = revoking.value
  revoking.value = null
  if (!link) return
  problem.value = null
  try {
    await share.revoke(link.id)
  } catch {
    problem.value = t('client.share.revokeFailed')
  }
}

onMounted(share.load)
</script>

<template>
  <div v-if="state !== 'signed-out'" class="card share" data-test="client-share">
    <h2>{{ $t('client.share.title') }}</h2>
    <p class="muted hint">{{ $t('client.share.intro') }}</p>

    <p v-if="state === 'loading'" class="muted hint">{{ $t('common.loading') }}</p>
    <p v-else-if="state === 'paid-plan'" class="muted hint" data-test="client-share-paid-plan">
      {{ $t('client.share.paidPlan') }}
    </p>
    <p v-else-if="state === 'unavailable'" class="muted hint" data-test="client-share-unavailable">
      {{ $t('client.share.unavailable') }}
    </p>
    <p v-else-if="state === 'error'" class="hint" data-test="client-share-error">
      {{ $t('client.share.error') }}
      <BaseButton data-test="client-share-retry" @click="share.load">
        {{ $t('client.share.retry') }}
      </BaseButton>
    </p>

    <template v-else>
      <p v-if="!links.length && !adding" class="muted hint" data-test="client-share-empty">
        {{ $t('client.share.empty') }}
      </p>
      <ul v-if="links.length" class="links">
        <ShareLinkItem
          v-for="link in links"
          :key="link.id"
          :link="link"
          :busy="busy"
          :editing="editing === link.id"
          @edit="startEditing(link.id)"
          @cancel="closeForm"
          @update="update(link.id, $event)"
          @revoke="revoking = link"
        />
      </ul>

      <ShareLinkForm
        v-if="adding"
        :busy="busy"
        :submit-label="$t('client.share.create')"
        @save="create"
        @cancel="closeForm"
      />
      <p v-else-if="full" class="muted hint" data-test="client-share-full">
        {{ $t('client.share.full', { max: MAX_LINKS_PER_CLIENT }) }}
      </p>
      <BaseButton
        v-else
        variant="primary"
        class="cta"
        data-test="client-share-new"
        :disabled="busy"
        @click="startAdding"
      >
        {{ $t('client.share.newLink') }}
      </BaseButton>

      <p class="muted hint">{{ $t('client.share.private') }}</p>
      <p v-if="problem" class="error hint" role="alert" data-test="client-share-problem">
        {{ problem }}
      </p>
    </template>

    <ConfirmDialog
      v-if="revoking"
      danger
      :title="$t('client.share.revokeTitle')"
      :message="$t('client.share.revokeMessage', { name: revoking.label })"
      :confirm-label="$t('client.share.revoke')"
      @confirm="revoke"
      @cancel="revoking = null"
    />
  </div>
</template>

<style scoped>
.share {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-6);
}
h2 {
  margin: 0;
  font-size: 1rem;
}
.hint {
  margin: 0;
  font-size: 0.85rem;
}
.links {
  width: 100%;
  margin: 0;
  padding: 0;
  list-style: none;
}
.error {
  color: var(--danger);
}
</style>
