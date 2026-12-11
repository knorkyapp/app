<script setup lang="ts">
import {
  createLinearProvider,
  LINEAR_ACCOUNT,
  LINEAR_TOKEN_URL,
  verifyToken,
} from '@/integrations/issues/linearProvider'
import { tokensOnlyInAccount } from '@/integrations/accountKeys'
import { linearVault } from '@/integrations/issues/vaults'
import { SOURCE_LOGOS } from '@/components/icons/sourceLogo'
import { SOURCE_NAME } from '@/integrations/issues/types'
import { useSettingsStore } from '@/stores/settings'
import { useIntegrationState } from '@/composables/useIntegrationState'
import SettingRow from '@/components/settings/SettingRow.vue'
import ProviderCard from '@/components/settings/ProviderCard.vue'
import ProviderToken from '@/components/settings/ProviderToken.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

// The same question the Issues panel asks, asked here: a card that says
// "connected" while the panel says "connect this" would be worse than no
// status at all, and the only way to guarantee they agree is to share it.
const provider = createLinearProvider()
const { state } = useIntegrationState(() => provider.configuration())

const settings = useSettingsStore()
// In the browser the token is kept on the server, for this account; the
// desktop offers that beside its keychain while signed in.
const onServer = tokensOnlyInAccount()
const vault = linearVault()
</script>

<template>
  <ProviderCard
    source="linear"
    :name="SOURCE_NAME.linear"
    :logo="SOURCE_LOGOS.linear"
    :state="state"
  >
    <ProviderToken
      :account="LINEAR_ACCOUNT"
      :desc-key="onServer ? 'integrations.linearTokenDescWeb' : 'integrations.linearTokenDesc'"
      :token-url="LINEAR_TOKEN_URL"
      :verify="verifyToken"
      :vault="vault"
    />
    <SettingRow
      id="linear-status-sync"
      label-key="integrations.statusSync"
      desc-key="integrations.statusSyncDesc"
    >
      <BaseSwitch v-model="settings.issueStatusSync.linear" data-test="status-sync-linear" />
    </SettingRow>
    <!-- read along with the states, so it needs their sync on -->
    <SettingRow
      id="linear-github-links"
      label-key="integrations.linkGithubFromLinear"
      desc-key="integrations.linkGithubFromLinearDesc"
    >
      <BaseSwitch
        v-model="settings.linkGithubFromLinear"
        data-test="link-github-from-linear"
        :disabled="!settings.issueStatusSync.linear"
      />
    </SettingRow>
  </ProviderCard>
</template>
