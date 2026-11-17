<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useAccountStore } from '@/stores/account'
import AccountDialogs from '@/components/settings/AccountDialogs.vue'
import AccountOwnServer from '@/components/settings/AccountOwnServer.vue'
import AccountSignedIn from '@/components/settings/AccountSignedIn.vue'
import LegalLinks from '@/components/settings/LegalLinks.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { X } from '@lucide/vue'

// Settings → Account: who is signed in, signing in and out, and the dialogs
// those can raise. Sync, AI assistants and API keys are pages of their own under this one.
const account = useAccountStore()
const ownServer = ref<InstanceType<typeof AccountOwnServer> | null>(null)

onMounted(() => account.load())

/** Opens the own-server disclosure from the shortcut above it. */
function openAdvanced() {
  ownServer.value?.open()
}
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.account') }}</h2>
    <!-- why an account at all: only a question while there is none -->
    <p v-if="!account.signedIn" class="muted intro">{{ $t('settings.accountIntro') }}</p>

    <p class="status" :class="{ who: account.signedIn }" data-test="account-status">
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
        <BaseButton
          variant="primary"
          data-test="account-switched-ack"
          @click="account.acknowledgeSwitch()"
        >
          {{ $t('settings.accountSwitchedAck') }}
        </BaseButton>
      </p>
    </div>

    <p v-if="account.error" class="error" data-test="account-error">
      {{ account.error }}
      <BaseButton
        variant="ghost"
        size="sm"
        icon
        :aria-label="$t('common.close')"
        :title="$t('common.close')"
        data-test="account-error-dismiss"
        @click="account.dismissError()"
      >
        <X :size="14" />
      </BaseButton>
    </p>

    <!-- Signed out: sign in, or create an account (the login server opens on
         its registration page), and nothing to fill in. -->
    <template v-if="!account.signedIn">
      <p class="primary-action">
        <BaseButton
          variant="primary"
          data-test="sync-sign-in"
          :disabled="!account.configured || account.busy"
          @click="account.signIn()"
        >
          {{ account.busy ? $t('settings.accountSigningIn') : $t('settings.accountSignIn') }}
        </BaseButton>
        <BaseButton
          v-if="!account.busy"
          data-test="sync-register"
          :disabled="!account.configured"
          @click="account.signIn('register')"
        >
          {{ $t('settings.accountRegister') }}
        </BaseButton>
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
        <BaseButton
          variant="ghost"
          class="inline"
          data-test="sync-open-advanced"
          @click="openAdvanced()"
        >
          {{ $t('settings.accountOwnServer') }}
        </BaseButton>
      </p>
    </template>

    <!-- Signed in: the profile, checking the account, signing out. -->
    <AccountSignedIn v-else />

    <!-- Everything below here exists for people running their own server.
           Always starts collapsed, including for an install that already uses
           one: the section is a place to go when something needs changing, not
           something to scroll past every visit. The hint under the button
           points anyone who still needs to fill it in. -->
    <AccountOwnServer v-if="!account.signedIn" ref="ownServer" />

    <LegalLinks />

    <AccountDialogs />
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
/* signed in, the line heads the rows under it, set off as they are */
.status.who {
  padding-bottom: var(--space-3);
  border-bottom: 1px solid var(--border);
}
.primary-action {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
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
</style>
