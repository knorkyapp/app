<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import {
  createLinearProvider,
  LINEAR_ACCOUNT,
  LINEAR_TOKEN_URL,
  verifyToken as verifyLinear,
} from '@/integrations/issues/linearProvider'
import {
  createGithubProvider,
  GITHUB_ACCOUNT,
  GITHUB_TOKEN_URL,
  verifyToken as verifyGithub,
} from '@/integrations/issues/githubProvider'
import {
  LEXWARE_ACCOUNT,
  LEXWARE_TOKEN_URL,
  lexwareConfiguration,
  verifyToken as verifyLexware,
} from '@/integrations/lexware/client'
import { tokensOnlyInAccount } from '@/integrations/accountKeys'
import { githubVault, linearVault } from '@/integrations/issues/vaults'
import { integrationsRevision } from '@/integrations/revision'
import { SOURCE_LOGOS } from '@/components/icons/sourceLogo'
import LexwareLogo from '@/components/icons/LexwareLogo.vue'
import InvoicingProviderCards from '@/components/settings/InvoicingProviderCards.vue'
import { featureEnabled } from '@/config/features'
import {
  ISSUE_SOURCES,
  SOURCE_NAME,
  type ConfigurationState,
  type IssueSource,
} from '@/integrations/issues/types'
import { useSettingsStore } from '@/stores/settings'
import SettingRow from '@/components/settings/SettingRow.vue'
import ProviderCard from '@/components/settings/ProviderCard.vue'
import ProviderToken from '@/components/settings/ProviderToken.vue'
import GithubRepos from '@/components/settings/GithubRepos.vue'

// The same question the Issues panel asks, asked here: a card that says
// "connected" while the panel says "connect this" would be worse than no status
// at all, and the only way to guarantee they agree is to share the answer.
const providers = { linear: createLinearProvider(), github: createGithubProvider() }

const settings = useSettingsStore()

// In the browser both issue trackers' tokens are kept on the server, for this
// account; the desktop offers that beside its keychain while signed in.
const onServer = tokensOnlyInAccount()
const vaults = { linear: linearVault(), github: githubVault() }

const states = ref<Record<IssueSource, ConfigurationState>>({
  linear: 'noToken',
  github: 'noToken',
})

// Kept separate from `states`, which is keyed by IssueSource. Lexware is not an
// issue provider; it shares the card and the token field, nothing else.
const lexwareState = ref<ConfigurationState>('noToken')

async function refresh(): Promise<void> {
  const [checks, lexware] = await Promise.all([
    Promise.all(ISSUE_SOURCES.map((s) => providers[s].configuration())),
    lexwareConfiguration(),
  ])
  states.value = Object.fromEntries(ISSUE_SOURCES.map((s, i) => [s, checks[i]])) as Record<
    IssueSource,
    ConfigurationState
  >
  lexwareState.value = lexware
}

onMounted(refresh)
// Saving a token or picking a repository happens on this very page, so the
// header has to follow it without a reload.
watch(integrationsRevision, () => void refresh())
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('integrations.title') }}</h2>
    <p class="muted intro">{{ $t('integrations.intro') }}</p>

    <ProviderCard
      source="linear"
      :name="SOURCE_NAME.linear"
      :logo="SOURCE_LOGOS.linear"
      :state="states.linear"
    >
      <ProviderToken
        :account="LINEAR_ACCOUNT"
        :desc-key="onServer ? 'integrations.linearTokenDescWeb' : 'integrations.linearTokenDesc'"
        :token-url="LINEAR_TOKEN_URL"
        :verify="verifyLinear"
        :vault="vaults.linear"
      />
      <SettingRow
        id="linear-status-sync"
        label-key="integrations.statusSync"
        desc-key="integrations.statusSyncDesc"
      >
        <input
          v-model="settings.issueStatusSync.linear"
          data-test="status-sync-linear"
          type="checkbox"
        />
      </SettingRow>
      <!-- read along with the states, so it needs their sync on -->
      <SettingRow
        id="linear-github-links"
        label-key="integrations.linkGithubFromLinear"
        desc-key="integrations.linkGithubFromLinearDesc"
      >
        <input
          v-model="settings.linkGithubFromLinear"
          data-test="link-github-from-linear"
          type="checkbox"
          :disabled="!settings.issueStatusSync.linear"
        />
      </SettingRow>
    </ProviderCard>

    <ProviderCard
      source="github"
      :name="SOURCE_NAME.github"
      :logo="SOURCE_LOGOS.github"
      :state="states.github"
    >
      <ProviderToken
        :account="GITHUB_ACCOUNT"
        :desc-key="onServer ? 'integrations.githubTokenDescWeb' : 'integrations.githubTokenDesc'"
        :token-url="GITHUB_TOKEN_URL"
        :verify="verifyGithub"
        :vault="vaults.github"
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
        <input
          v-model="settings.issueStatusSync.github"
          data-test="status-sync-github"
          type="checkbox"
        />
      </SettingRow>
    </ProviderCard>

    <!-- Desktop only: Lexware is called straight from the app, and the browser
         has no keychain to keep its key in. -->
    <ProviderCard
      v-if="!onServer"
      source="lexware"
      name="Lexware Office"
      :logo="LexwareLogo"
      :state="lexwareState"
    >
      <ProviderToken
        :account="LEXWARE_ACCOUNT"
        desc-key="integrations.lexwareTokenDesc"
        :token-url="LEXWARE_TOKEN_URL"
        :verify="verifyLexware"
      />
    </ProviderCard>
    <InvoicingProviderCards v-if="!onServer && featureEnabled('invoiceTools')" />

    <!-- Below both cards: it is about what connecting an issue does, and that
         is the same act whichever provider answered. -->
    <SettingRow
      id="strip-issue-reference"
      label-key="integrations.stripReference"
      desc-key="integrations.stripReferenceDesc"
    >
      <input
        v-model="settings.stripIssueReference"
        data-test="strip-issue-reference"
        type="checkbox"
      />
    </SettingRow>
  </section>
</template>

<style scoped>
.intro {
  margin: calc(-1 * var(--space-2)) 0 0;
  max-width: 60ch;
  font-size: 0.85rem;
}
.split {
  margin: var(--space-1) 0;
  border: none;
  border-top: 1px solid var(--border);
}
</style>
