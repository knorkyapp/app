<script setup lang="ts">
import {
  createGithubProvider,
  GITHUB_ACCOUNT,
  GITHUB_TOKEN_URL,
  verifyToken,
} from '@/integrations/issues/githubProvider'
import { tokensOnlyInAccount } from '@/integrations/accountKeys'
import { githubVault } from '@/integrations/issues/vaults'
import { SOURCE_LOGOS } from '@/components/icons/sourceLogo'
import { SOURCE_NAME } from '@/integrations/issues/types'
import { useSettingsStore } from '@/stores/settings'
import { useIntegrationState } from '@/composables/useIntegrationState'
import SettingRow from '@/components/settings/SettingRow.vue'
import ProviderCard from '@/components/settings/ProviderCard.vue'
import ProviderToken from '@/components/settings/ProviderToken.vue'
import GithubRepos from '@/components/settings/GithubRepos.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

// The Issues panel's own answer, so the card and the panel always agree.
const provider = createGithubProvider()
const { state } = useIntegrationState(() => provider.configuration())

const settings = useSettingsStore()
const onServer = tokensOnlyInAccount()
const vault = githubVault()
</script>

<template>
  <ProviderCard
    source="github"
    :name="SOURCE_NAME.github"
    :logo="SOURCE_LOGOS.github"
    :state="state"
  >
    <ProviderToken
      :account="GITHUB_ACCOUNT"
      :desc-key="onServer ? 'integrations.githubTokenDescWeb' : 'integrations.githubTokenDesc'"
      :token-url="GITHUB_TOKEN_URL"
      :verify="verifyToken"
      :vault="vault"
    />
    <!-- Both halves live in one card because neither works alone: a token
         with no repositories searches nothing, which is exactly the state the
         header calls out. -->
    <hr class="split" />
    <GithubRepos />
    <SettingRow
      id="github-status-sync"
      label-key="integrations.statusSync"
      desc-key="integrations.statusSyncDesc"
    >
      <BaseSwitch v-model="settings.issueStatusSync.github" data-test="status-sync-github" />
    </SettingRow>
  </ProviderCard>
</template>

<style scoped>
.split {
  margin: var(--space-1) 0;
  border: none;
  border-top: 1px solid var(--border);
}
</style>
