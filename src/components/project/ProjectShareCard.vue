<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useProjectShareLinks } from '@/composables/useProjectShareLinks'
import {
  MAX_GUEST_NAME,
  MAX_LINKS_PER_PROJECT,
  type ProjectShareLink,
} from '@/integrations/projectShareLinks'
import { ApiError } from '@/sync/apiClient'
import ProjectShareLinkItem from './ProjectShareLinkItem.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// A project's page in the app: links for guests, each with the guest's name.
// A guest sees the project's to-dos, adds new ones and ticks them done,
// without an account; their name goes into the project's "Author" field.
// Signed out there is nothing here: only a synced account's data is on the
// server.
const props = defineProps<{ projectId: string }>()
const { t } = useI18n()
const share = useProjectShareLinks(() => props.projectId)
const { state, links, busy } = share

const guestName = ref('')
const revoking = ref<ProjectShareLink | null>(null)
const problem = ref<string | null>(null)

const full = computed(() => links.value.length >= MAX_LINKS_PER_PROJECT)
const canCreate = computed(() => guestName.value.trim() !== '' && !busy.value)

async function create(): Promise<void> {
  if (!canCreate.value) return
  problem.value = null
  try {
    await share.create(guestName.value.trim(), t('project.share.fieldLabel'))
    guestName.value = ''
  } catch (err) {
    problem.value =
      err instanceof ApiError && err.status === 409
        ? t('project.share.full', { max: MAX_LINKS_PER_PROJECT })
        : t('client.share.saveFailed')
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
  <div v-if="state !== 'signed-out'" class="card share" data-test="project-share">
    <h2>{{ $t('project.share.title') }}</h2>
    <p class="muted hint">{{ $t('project.share.intro') }}</p>

    <p v-if="state === 'loading'" class="muted hint">{{ $t('common.loading') }}</p>
    <p v-else-if="state === 'paid-plan'" class="muted hint" data-test="project-share-paid-plan">
      {{ $t('client.share.paidPlan') }}
    </p>
    <p v-else-if="state === 'unavailable'" class="muted hint">
      {{ $t('client.share.unavailable') }}
    </p>
    <p v-else-if="state === 'error'" class="hint" data-test="project-share-error">
      {{ $t('project.share.error') }}
      <BaseButton data-test="project-share-retry" @click="share.load">
        {{ $t('client.share.retry') }}
      </BaseButton>
    </p>

    <template v-else>
      <p v-if="!links.length" class="muted hint" data-test="project-share-empty">
        {{ $t('client.share.empty') }}
      </p>
      <ul v-else class="links">
        <ProjectShareLinkItem
          v-for="link in links"
          :key="link.id"
          :link="link"
          :busy="busy"
          @revoke="revoking = link"
        />
      </ul>

      <p v-if="full" class="muted hint" data-test="project-share-full">
        {{ $t('project.share.full', { max: MAX_LINKS_PER_PROJECT }) }}
      </p>
      <form v-else class="add" @submit.prevent="create">
        <label for="guest-name">{{ $t('project.share.guestName') }}</label>
        <div class="row">
          <input
            id="guest-name"
            v-model="guestName"
            name="guest-name"
            autocomplete="off"
            :maxlength="MAX_GUEST_NAME"
            :placeholder="$t('project.share.guestNamePlaceholder')"
            data-test="project-share-guest"
          />
          <BaseButton
            variant="primary"
            type="submit"
            class="cta"
            :disabled="!canCreate"
            data-test="project-share-create"
          >
            {{ $t('project.share.create') }}
          </BaseButton>
        </div>
        <span class="muted hint">{{ $t('project.share.guestNameHint') }}</span>
      </form>

      <p class="muted hint">{{ $t('project.share.private') }}</p>
      <p v-if="problem" class="error hint" role="alert" data-test="project-share-problem">
        {{ problem }}
      </p>
    </template>

    <ConfirmDialog
      v-if="revoking"
      danger
      :title="$t('client.share.revokeTitle')"
      :message="$t('project.share.revokeMessage', { name: revoking.guestName })"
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
.add {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  width: 100%;
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.row input {
  flex: 1 1 12rem;
  min-width: 0;
}
.error {
  color: var(--danger);
}
</style>
