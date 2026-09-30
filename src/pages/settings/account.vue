<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useAccountStore, type SelfHostedConfig } from '@/stores/account'
import { useSyncStore } from '@/stores/sync'
import { useSyncStatusLabel } from '@/composables/useSyncStatusLabel'
import { needsResync } from '@/utils/syncErrors'
import SettingRow from '@/components/settings/SettingRow.vue'
import SyncFirstRunDialog from '@/components/SyncFirstRunDialog.vue'
import SyncPendingDialog from '@/components/SyncPendingDialog.vue'
import SyncRejections from '@/components/SyncRejections.vue'
import SyncStatusDot from '@/components/SyncStatusDot.vue'

const account = useAccountStore()
const sync = useSyncStore()
const syncLabel = useSyncStatusLabel()
/** Sync is on for this device (a status arrived and it is not `off`). */
const syncOn = computed(() => syncLabel.value !== null && !syncLabel.value.off)

/** What the status line adds under the label: a translated reason when only
 *  a resync can help, otherwise Rust's own message for a state that needs
 *  the user (it names the actual error). */
const syncDetail = computed(() => {
  const message = sync.status?.message ?? null
  if (message === null) return null
  if (needsResync(message)) return { translated: true, text: 'sync.resyncNeeded' }
  return syncLabel.value?.tone === 'alert' ? { translated: false, text: message } : null
})

// A local copy, so typing in the fields does not rewrite the stored
// configuration on every keystroke and the Save button means something.
const draft = ref<SelfHostedConfig>({ loginUrl: '', clientId: '', apiUrl: '' })
const saved = ref(false)
const advanced = ref<HTMLDetailsElement | null>(null)

onMounted(async () => {
  await account.load()
  draft.value = { ...account.self }
})

/** Opens the disclosure from the shortcut above it, and scrolls it into view. */
function openAdvanced() {
  const el = advanced.value
  if (!el) return
  el.open = true
  // Opening it is the point; scrolling is the nicety. Not every environment
  // provides scrollIntoView, and failing to scroll must not swallow the open.
  el.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
}

// The store is the source of truth: a load that finishes after mount, or a
// save, must be reflected here rather than overwritten by a stale draft.
watch(
  () => account.self,
  (next) => {
    draft.value = { ...next }
  },
  { deep: true },
)

async function save() {
  await account.saveSelfHosted(draft.value)
  await account.setMode('self')
  saved.value = true
  setTimeout(() => (saved.value = false), 2000)
}
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.account') }}</h2>
    <p class="muted intro">{{ $t('settings.accountIntro') }}</p>

    <p v-if="!account.available" class="muted" data-test="account-desktop-only">
      {{ $t('settings.accountDesktopOnly') }}
    </p>

    <template v-else>
      <p class="status" data-test="account-status">
        <template v-if="account.signedIn">
          {{ $t('settings.accountSignedInAs', { who: account.label }) }}
        </template>
        <template v-else>{{ $t('settings.accountSignedOut') }}</template>
      </p>

      <!-- Louder than an error, because nothing has gone wrong yet and that is
           exactly why it is worth reading. -->
      <div v-if="account.switchedAccount" class="switched" data-test="account-switched">
        <strong>{{ $t('settings.accountSwitched') }}</strong>
        <p>
          {{ $t('settings.accountSwitchedDesc', { previous: account.switchedAccount.previous }) }}
        </p>
        <p class="actions">
          <RouterLink to="/settings/danger" data-test="account-switched-delete">
            {{ $t('settings.accountSwitchedDelete') }}
          </RouterLink>
          <button
            type="button"
            data-test="account-switched-ack"
            @click="account.acknowledgeSwitch()"
          >
            {{ $t('settings.accountSwitchedAck') }}
          </button>
        </p>
      </div>

      <p v-if="account.error" class="error" data-test="account-error">
        {{ account.error }}
        <button type="button" class="link" @click="account.dismissError()">×</button>
      </p>

      <!-- Signed out: one button, and nothing to fill in. -->
      <template v-if="!account.signedIn">
        <p class="primary-action">
          <button
            type="button"
            class="primary"
            data-test="sync-sign-in"
            :disabled="!account.configured || account.busy"
            @click="account.signIn()"
          >
            {{ account.busy ? $t('settings.accountSigningIn') : $t('settings.accountSignIn') }}
          </button>
        </p>
        <p class="muted hint" data-test="sync-hint">
          <template v-if="account.busy">{{ $t('settings.accountSigningInDesc') }}</template>
          <template v-else-if="account.mode === 'hosted'">
            {{ $t('settings.accountSignInDesc') }}
          </template>
          <template v-else-if="account.configured">
            {{ $t('settings.accountSignInOwnDesc', { server: account.effective.loginUrl }) }}
          </template>
          <!-- This build has no service address, so the only way to sign in is
               the section below. The explanation sits here, next to the
               disabled button, rather than inside a disclosure nobody has a
               reason to open. -->
          <template v-else-if="!account.hostedAvailable">
            {{ $t('settings.accountNoHosted') }}
          </template>
          <template v-else>{{ $t('settings.accountNotConfigured') }}</template>
        </p>
        <p v-if="!account.configured && !account.busy" class="muted hint">
          <button
            type="button"
            class="ghost inline"
            data-test="sync-open-advanced"
            @click="openAdvanced()"
          >
            {{ $t('settings.accountOwnServer') }}
          </button>
        </p>
      </template>

      <!-- Signed in: the everyday controls, and which server it was. -->
      <template v-else>
        <p class="muted hint" data-test="sync-server">
          {{ $t('settings.accountVia', { server: account.effective.loginUrl }) }}
        </p>
        <div class="sync-status" data-test="sync-status-line">
          <template v-if="syncOn && syncLabel">
            <p class="sync-label" :class="syncLabel.tone">
              <SyncStatusDot :tone="syncLabel.tone" />{{ syncLabel.text }}
            </p>
            <p v-if="syncDetail" class="muted hint">
              {{ syncDetail.translated ? $t(syncDetail.text) : syncDetail.text }}
            </p>
          </template>
          <template v-else>
            <p class="sync-label">{{ $t('sync.off') }}</p>
            <p class="muted hint">{{ $t('sync.turnOnDesc') }}</p>
            <p class="primary-action">
              <button
                type="button"
                data-test="sync-turn-on"
                :disabled="account.busy"
                @click="account.turnOnSync()"
              >
                {{ $t('sync.turnOn') }}
              </button>
            </p>
          </template>
        </div>
        <SettingRow
          v-if="syncOn"
          id="sync-resync"
          label-key="sync.resyncFromServer"
          desc-key="sync.resyncFromServerDesc"
          as="div"
        >
          <button
            type="button"
            class="secondary"
            data-test="sync-resync"
            :disabled="sync.resyncBusy"
            @click="sync.resync()"
          >
            {{ $t('sync.resyncFromServer') }}
          </button>
        </SettingRow>
        <p v-if="sync.resyncError" class="error" data-test="sync-resync-error">
          {{ sync.resyncError }}
        </p>
        <SyncRejections />
        <SettingRow id="sync-check" label-key="settings.accountCheck" as="div">
          <button
            type="button"
            data-test="sync-check"
            :disabled="account.busy"
            @click="account.refresh()"
          >
            {{ $t('settings.accountCheck') }}
          </button>
        </SettingRow>
        <SettingRow
          id="sync-sign-out"
          label-key="settings.accountSignOut"
          desc-key="settings.accountSignOutDesc"
          as="div"
        >
          <button
            type="button"
            data-test="sync-sign-out"
            :disabled="account.busy"
            @click="account.signOut()"
          >
            {{ $t('settings.accountSignOut') }}
          </button>
        </SettingRow>
      </template>

      <!-- Everything below here exists for people running their own server.
           Always starts collapsed, including for an install that already uses
           one: the section is a place to go when something needs changing, not
           something to scroll past every visit. The hint under the button
           points anyone who still needs to fill it in. -->
      <details v-if="!account.signedIn" ref="advanced" class="advanced" data-test="sync-advanced">
        <summary data-test="sync-advanced-toggle">{{ $t('settings.accountOwnServer') }}</summary>

        <p class="muted hint">{{ $t('settings.accountOwnServerDesc') }}</p>

        <p v-if="!account.hostedAvailable" class="muted hint" data-test="sync-no-hosted">
          {{ $t('settings.accountNoHosted') }}
        </p>
        <SettingRow
          v-else
          id="sync-mode"
          label-key="settings.accountUseOwnServer"
          desc-key="settings.accountUseOwnServerDesc"
        >
          <input
            type="checkbox"
            data-test="sync-mode"
            :checked="account.mode === 'self'"
            @change="account.setMode(account.mode === 'self' ? 'hosted' : 'self')"
          />
        </SettingRow>

        <template v-if="account.mode === 'self'">
          <SettingRow
            id="sync-login-url"
            label-key="settings.accountLoginServer"
            desc-key="settings.accountLoginServerDesc"
            layout="stacked"
          >
            <input
              v-model="draft.loginUrl"
              data-test="sync-login-url"
              type="url"
              inputmode="url"
              placeholder="http://localhost:3001/oidc"
            />
          </SettingRow>

          <SettingRow
            id="sync-client-id"
            label-key="settings.accountAppId"
            desc-key="settings.accountAppIdDesc"
            layout="stacked"
          >
            <input v-model="draft.clientId" data-test="sync-client-id" />
          </SettingRow>

          <SettingRow
            id="sync-api-url"
            label-key="settings.accountDataServer"
            desc-key="settings.accountDataServerDesc"
            layout="stacked"
          >
            <input
              v-model="draft.apiUrl"
              data-test="sync-api-url"
              type="url"
              inputmode="url"
              placeholder="http://localhost:8080"
            />
          </SettingRow>

          <SettingRow id="sync-save" label-key="settings.accountSave" as="div">
            <button type="button" data-test="sync-save" @click="save()">
              {{ saved ? $t('settings.accountSaved') : $t('settings.accountSave') }}
            </button>
          </SettingRow>
        </template>
      </details>
    </template>

    <SyncFirstRunDialog
      v-if="account.firstRun"
      :switched-from="account.firstRun.switchedFrom"
      :busy="account.busy"
      @choose="account.answerFirstRun($event)"
    />
    <SyncPendingDialog
      v-if="account.signOutPending !== null"
      action="signOut"
      :pending="account.signOutPending"
      :busy="account.busy"
      @proceed="account.signOut()"
      @force="account.signOut(true)"
      @cancel="account.cancelSignOut()"
    />
  </section>
</template>

<style scoped>
.intro {
  max-width: 620px;
  margin: 0;
}
.status {
  margin: 0;
  font-weight: 500;
}
.primary-action {
  margin: var(--space-2) 0 0;
}
.hint {
  max-width: 620px;
  margin: 0;
  font-size: 0.85rem;
}
.error {
  margin: 0;
  max-width: 620px;
  color: var(--danger, crimson);
}
.switched {
  max-width: 620px;
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  border: 1px solid var(--danger, crimson);
  background: color-mix(in srgb, var(--danger, crimson) 8%, transparent);
}
.switched p {
  margin: var(--space-2) 0 0;
}
.switched .actions {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.sync-status p {
  margin: 0;
}
.sync-status .primary-action {
  margin-top: var(--space-2);
}
.sync-label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-weight: 500;
}
.sync-label.alert {
  color: var(--danger);
}
.advanced {
  max-width: 620px;
  margin-top: var(--space-4);
  border-top: 1px solid var(--border);
  padding-top: var(--space-3);
}
.advanced summary {
  cursor: pointer;
  color: var(--text-muted);
  font-size: 0.9rem;
}
/* Reads as the link it behaves like, rather than as a second button competing
   with the primary action above it. */
button.inline {
  padding: 0;
  font-weight: inherit;
  font-size: inherit;
  text-decoration: underline;
  color: var(--text-muted);
}
button.inline:hover {
  color: var(--text);
}
.advanced > .hint {
  margin-top: var(--space-2);
}
.link {
  background: none;
  border: 0;
  cursor: pointer;
  color: inherit;
  padding: 0 var(--space-1);
}
</style>
