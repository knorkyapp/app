<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import { getSecret } from '@/integrations/secrets'
import { integrationsRevision } from '@/integrations/revision'
import {
  canAccessRepo,
  GITHUB_ACCOUNT,
  listRepos,
  type GithubRepoSummary,
} from '@/integrations/issues/githubProvider'
import { loadRepos, saveRepos } from '@/integrations/issues/githubRepos'
import { issueErrorMessage } from '@/integrations/issues/errorMessage'
import { IssueApiError, SOURCE_NAME } from '@/integrations/issues/types'
import SettingRow from '@/components/settings/SettingRow.vue'
import RepoPickerModal from '@/components/settings/RepoPickerModal.vue'

// GitHub's search needs a scope — without one it would answer from all of
// GitHub, which is a different feature than "my repositories". Rather than ask
// the user to type names correctly, the token fetches what it can reach and a
// click is the whole interaction. Every click writes: a scope that is picked but
// unsaved is exactly the state that leaves the Issues panel saying "no
// repositories are configured" over a list that looks configured.

const { t } = useI18n()

const selected = ref<string[]>([])
const repos = ref<GithubRepoSummary[]>([])
const loading = ref(false)
const error = ref<IssueApiError | null>(null)
const saveError = ref<string | null>(null)
// Why a hand-typed repository was refused, and whether one is being checked.
const addError = ref<string | null>(null)
const checking = ref(false)
// The list comes from GitHub, so there is nothing to show before a token does.
const hasToken = ref(false)
const picking = ref(false)

async function fetchRepos(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    repos.value = await listRepos()
  } catch (err) {
    error.value =
      err instanceof IssueApiError ? err : new IssueApiError('api', (err as Error).message)
  } finally {
    loading.value = false
  }
}

/**
 * Follow the token: the usual order is "save the token, then pick repositories",
 * and both live on this one page, so the list has to be ready without a reload.
 *
 * Only a change in whether a token exists refetches. Selecting a repository
 * announces itself through the same signal, and re-listing on every click would
 * empty the list under the pointer that is clicking it.
 */
async function syncToken(): Promise<void> {
  // A missing credential store throws here. ProviderToken, directly above this
  // on the page, already reports that in full — a second copy of the same
  // message would be noise, so this only needs to know it has no token.
  const present = await getSecret(GITHUB_ACCOUNT)
    .then((token) => token !== null)
    .catch(() => false)
  if (present === hasToken.value) return
  hasToken.value = present
  if (present) await fetchRepos()
  else {
    repos.value = []
    error.value = null
    picking.value = false
  }
}

onMounted(async () => {
  selected.value = await loadRepos()
  await syncToken()
})

watch(integrationsRevision, () => void syncToken())

/** A refusal belongs to the attempt that caused it, not to the next visit. */
function close(): void {
  picking.value = false
  addError.value = null
}

const message = computed(() => {
  if (error.value === null) return null
  const { key, params } = issueErrorMessage(error.value, SOURCE_NAME.github)
  return t(key, params)
})

/** Write, then show — but show at once and put it back if the write fails,
 *  rather than leave a repository looking picked over a scope that is not stored. */
async function persist(next: string[]): Promise<void> {
  const previous = selected.value
  selected.value = next
  saveError.value = null
  try {
    await saveRepos(next)
  } catch (err) {
    selected.value = previous
    saveError.value = t('integrations.repositoriesSaveFailed', { message: (err as Error).message })
  }
}

async function toggle(fullName: string): Promise<void> {
  await persist(
    selected.value.includes(fullName)
      ? selected.value.filter((r) => r !== fullName)
      : [...selected.value, fullName],
  )
}

/**
 * A repository typed in by hand, which by definition is one the list did not
 * offer. Asked about directly before it is stored: the most common reason it is
 * absent is a token that cannot reach that owner at all, and storing it anyway
 * would move the failure to the Issues panel, where it would look like the
 * search is broken rather than the scope.
 */
async function add(fullName: string): Promise<void> {
  checking.value = true
  addError.value = null
  try {
    if (await canAccessRepo(fullName)) {
      await persist([...selected.value, fullName])
      return
    }
    addError.value = t('integrations.repositoriesUnreachable', { repo: fullName })
  } catch (err) {
    // "cannot tell" is not "no": a rejected token or a rate limit says nothing
    // about this repository, so it is reported as itself rather than as a
    // verdict on what was typed.
    const failure =
      err instanceof IssueApiError ? err : new IssueApiError('api', (err as Error).message)
    const { key, params } = issueErrorMessage(failure, SOURCE_NAME.github)
    addError.value = t(key, params)
  } finally {
    checking.value = false
  }
}
</script>

<template>
  <SettingRow
    id="github-repos"
    label-key="integrations.repositories"
    desc-key="integrations.repositoriesDesc"
    as="div"
    layout="stacked"
  >
    <button
      type="button"
      class="secondary"
      data-test="github-repos-open"
      :disabled="!hasToken"
      @click="picking = true"
    >
      {{ $t('integrations.repositoriesChoose') }}
    </button>
  </SettingRow>

  <div class="scope">
    <!-- Kept out here rather than only in the dialog: what is being searched is
         worth seeing without opening anything, and a repository picked under a
         token that has since been replaced stays removable even though the
         current token cannot list it. -->
    <ul v-if="selected.length" class="chips" data-test="github-repos-selected">
      <li v-for="repo in selected" :key="repo" class="chip" data-test="github-repo-chip">
        {{ repo }}
        <button
          type="button"
          class="chip-remove"
          data-test="github-repo-remove"
          :title="$t('integrations.repositoriesRemove', { repo })"
          :aria-label="$t('integrations.repositoriesRemove', { repo })"
          @click="toggle(repo)"
        >
          <X :size="12" />
        </button>
      </li>
    </ul>

    <p v-if="!hasToken" class="muted" data-test="github-repos-notoken">
      {{ $t('integrations.repositoriesNoToken') }}
    </p>
    <p v-else-if="!selected.length" class="muted" data-test="github-repos-none">
      {{ $t('integrations.repositoriesEmpty') }}
    </p>

    <p v-if="saveError" class="error" data-test="github-repos-save-error">{{ saveError }}</p>
  </div>

  <RepoPickerModal
    v-if="picking"
    :repos="repos"
    :selected="selected"
    :loading="loading"
    :error-message="message"
    :add-error="addError"
    :checking="checking"
    @toggle="toggle"
    @add="add"
    @retry="fetchRepos"
    @close="close"
  />
</template>

<style scoped>
/* flush with the stacked field above rather than inset from it, so the whole
   block reads as one left edge */
.scope {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  max-width: 620px;
}
.chips {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}
.chip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}
.chip-remove {
  display: inline-flex;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.chip-remove:hover {
  filter: none;
  color: var(--danger);
}
.error {
  margin: 0;
  color: var(--danger);
}
</style>
