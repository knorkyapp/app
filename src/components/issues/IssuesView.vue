<script setup lang="ts">
import { computed, inject, onMounted, onUnmounted, ref, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePanelBack } from '@/panels/panelBack'
import { useProjectsStore } from '@/stores/projects'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { integrationsRevision } from '@/integrations/revision'
import { issueErrorMessage } from '@/integrations/issues/errorMessage'
import { useIssueSearch } from '@/integrations/issues/useIssueSearch'
import { createLinearProvider } from '@/integrations/issues/linearProvider'
import { createGithubProvider } from '@/integrations/issues/githubProvider'
import {
  issueProvidersKey,
  ISSUE_SOURCES,
  SOURCE_NAME,
  type IssueApiError,
  type IssueSource,
} from '@/integrations/issues/types'
import { useIssueAdd } from '@/composables/useIssueAdd'
import { useIssueConfiguration } from '@/composables/useIssueConfiguration'
import { useIssuePanelSettings } from '@/composables/useIssuePanelSettings'
import { useIssueDetail } from '@/composables/useIssueDetail'
import {
  DEFAULT_FILTERS,
  useIssueSuggestions,
  type SuggestFilters,
} from '@/composables/useIssueSuggestions'
import IssueRow from './IssueRow.vue'
import IssueDetailPane from './IssueDetailPane.vue'
import LinkRefusalNote from './LinkRefusalNote.vue'
import ProjectSelect from './ProjectSelect.vue'
import SourceSwitch from './SourceSwitch.vue'

const { t } = useI18n()
const projects = useProjectsStore()
const links = useTaskLinksStore()

// injected so tests can supply fakes; falls back to the real providers in the app
const providers = inject(issueProvidersKey, undefined) ?? {
  linear: createLinearProvider(),
  github: createGithubProvider(),
}

// One source at a time. Which one is a preference, not a route: it survives a
// restart, and every other piece of panel state (search, suggestions, detail)
// hangs off it.
const source = ref<IssueSource>('linear')
const provider = computed(() => providers[source.value])
// a getter, so a switch takes effect on the very next request
const { results, loading, pending, error, search } = useIssueSearch(() => provider.value)

const { configured, activeConfigured, refreshConfigured, setupMessage } = useIssueConfiguration(
  providers,
  source,
)
const query = ref('')
const projectId = ref('')
// Set only if setup itself fails (as opposed to a search or Add failure, which
// have their own error states below). The panel mounts this on every route,
// not just /issues, so an unhandled rejection here would become an app-wide
// one and silently leave the panel stuck claiming nothing is configured.
const loadError = ref<string | null>(null)

const filters = ref<SuggestFilters>({ ...DEFAULT_FILTERS })
const settings = useIssuePanelSettings(source, projectId, filters)
const { suggestions, suggestLoading, suggestError, loadSuggestions, ensureSuggestions, forget } =
  useIssueSuggestions(providers, source, filters)
const ensureList = () => ensureSuggestions(activeConfigured.value)

const {
  openIssueId,
  openIssueSource,
  detail,
  detailLoading,
  detailError,
  detailMissing,
  loadDetail,
  clearDetail,
  closeDetail,
} = useIssueDetail(providers)

const { linkedTask, addingId, addNote, add, openTask } = useIssueAdd()

// Guards the watchers below against the assignments onMounted makes while it is
// still working out the initial state — without it, restoring the saved source
// would count as a switch and fire a second round of requests.
let ready = false

onMounted(async () => {
  try {
    // projects.load() fills `items` (the picker); loadAll() only fills `lookup`
    await Promise.all([projects.load(), links.loadAll()])
    await refreshConfigured()
    await settings.restore(configured.value, projects.items)
  } catch (err) {
    loadError.value = t('issues.loadFailed', { message: (err as Error).message })
    return
  }
  // opened straight onto an issue (a badge click, or a reloaded URL): the issue
  // names its own source, and the panel follows it rather than the saved one
  if (openIssueId.value) source.value = openIssueSource.value
  ready = true
  // Deliberately outside the try: a failed fetch here is an ordinary, retryable
  // state shown in the list — not the panel-wide "could not load" error, which
  // would hide the search box the user could still have used.
  if (openIssueId.value && configured.value[openIssueSource.value]) {
    void loadDetail(openIssueId.value)
  }
  ensureList()
})

// A token or repository list saved in Settings, while this is already on screen
// beside it. Mount is not the only time the configuration can be learnt.
watch(integrationsRevision, async () => {
  if (!ready) return
  try {
    await refreshConfigured()
  } catch (err) {
    // the same failure mount reports, and it means the same thing: the panel
    // cannot work out what it is allowed to talk to
    loadError.value = t('issues.loadFailed', { message: (err as Error).message })
    return
  }
  // Whatever was on screen was fetched under the previous configuration: a changed
  // repository scope makes it stale even when the source itself has not moved.
  forget()
  // Connecting the *other* provider is the usual reason to be here, and staying
  // on "connect Linear" after connecting GitHub would hide the thing just set up.
  if (!activeConfigured.value) {
    const usable = ISSUE_SOURCES.find((s) => configured.value[s])
    if (usable) {
      source.value = usable // its watcher clears the search and loads the list
      return
    }
  }
  if (openIssueId.value) {
    if (configured.value[openIssueSource.value]) void loadDetail(openIssueId.value)
    return // the list reloads when the detail closes; fetching it now is waste
  }
  ensureList()
})

watch(query, (q) => search(q))

// A switch is a clean slate: the two providers share no ids, so nothing on
// screen means anything under the other one.
watch(source, (s) => {
  if (!ready) return
  settings.saveSource(s)
  query.value = ''
  forget()
  // Not while a detail is open — that fetch would be thrown away unread; the
  // watcher on `openIssueId` picks the list back up when it closes.
  if (!openIssueId.value) ensureList()
})

// Only the provider-side filters cost a request. `hideTracked` is applied to
// what is already in hand, so re-asking the provider for it would be pure waste.
watch(
  () => [filters.value.assignedToMe, filters.value.openOnly],
  () => {
    if (ready) void loadSuggestions()
  },
)

// Not immediate: `configured` is only known once onMounted has asked, and there
// is nothing to fetch with before then. Mount handles the first load.
watch(openIssueId, (id) => {
  // cleared first, so a slow fetch never shows the previous issue under a new id
  clearDetail()
  if (!id) {
    // back to a list that may belong to the source we were switched away from
    ensureList()
    return
  }
  // The issue names its source, so opening one from a badge for the other
  // provider moves the whole panel there — otherwise Back would land on a list
  // that has nothing to do with what was just being read.
  source.value = openIssueSource.value
  void loadDetail(id)
})

const detailMessage = computed(() =>
  describe(detailError.value, SOURCE_NAME[openIssueSource.value]),
)

// The way back out of a single issue is drawn by whatever frames this view —
// the panel header, or the full-screen page's — so it sits at the top with the
// title rather than taking a row of its own above the issue.
const panelBack = usePanelBack()
watchEffect(() => {
  panelBack.value = openIssueId.value ? { label: t('issues.backToList'), go: closeDetail } : null
})
onUnmounted(() => {
  panelBack.value = null
})

const hasProjects = computed(() => projects.items.length > 0)

// Shared by the search and suggestion lists so both report a rejected token or
// a rate limit in the same words — `name` is the provider that said it, since
// "rejected the token" is useless when two of them could have. The mapping
// itself lives beside the error type, because Settings reports the same
// failures from its repository picker.
function describe(e: IssueApiError | null, name: string): string | null {
  if (!e) return null
  const { key, params } = issueErrorMessage(e, name)
  return t(key, params)
}

const sourceName = computed(() => SOURCE_NAME[source.value])
const message = computed(() => describe(error.value, sourceName.value))
const suggestMessage = computed(() => describe(suggestError.value, sourceName.value))

// An empty box means "show me what I could pick up"; typing switches to search.
const browsing = computed(() => query.value.trim() === '')

// "not in the list of my tracked tasks" — recomputed from the link store, so an
// issue drops off the moment its task exists, with no refetch.
const visibleSuggestions = computed(() =>
  filters.value.hideTracked ? suggestions.value.filter((i) => !linkedTask(i)) : suggestions.value,
)
</script>

<template>
  <p v-if="loadError" class="card error" data-test="issues-load-error">
    {{ loadError }}
  </p>

  <template v-else>
    <!-- one issue, opened from its badge on a task or a row in the list. No
         switcher here: the issue already decided which source we are in. -->
    <div v-if="openIssueId" class="card stack">
      <IssueDetailPane
        v-model:project-id="projectId"
        :detail="detail"
        :error-message="detailMessage"
        :loading="detailLoading"
        :missing="detailMissing"
        :projects="projects.items"
        :linked-task-id="detail ? linkedTask(detail) : null"
        :adding="addingId === detail?.externalId"
        :add-note="addNote"
        @retry="loadDetail(openIssueId)"
        @add="detail && add(detail, projectId)"
        @open="detail && openTask(detail)"
      />
    </div>

    <div v-else class="card stack">
      <SourceSwitch v-model="source" :configured="configured" />

      <p v-if="!activeConfigured" class="muted" data-test="issues-unconfigured">
        {{ setupMessage }}
        <RouterLink to="/settings/integrations">{{ $t('issues.configure') }}</RouterLink>
      </p>

      <p v-else-if="!hasProjects" class="muted" data-test="issues-no-projects">
        {{ $t('issues.noProjects') }}
      </p>

      <template v-else>
        <ProjectSelect v-model="projectId" :projects="projects.items" />

        <input
          v-model="query"
          type="search"
          data-test="issue-search"
          :placeholder="$t('issues.searchPlaceholder', { name: sourceName })"
          :aria-label="$t('issues.searchPlaceholder', { name: sourceName })"
        />

        <!-- nothing typed: the filtered default list -->
        <template v-if="browsing">
          <p class="lbl" data-test="issue-suggested-label">{{ $t('issues.suggested') }}</p>

          <div class="filters" role="group" :aria-label="$t('issues.filters')">
            <label class="filter">
              <input v-model="filters.assignedToMe" type="checkbox" data-test="filter-assigned" />
              {{ $t('issues.filterAssigned') }}
            </label>
            <label class="filter">
              <input v-model="filters.openOnly" type="checkbox" data-test="filter-open" />
              {{ $t('issues.filterOpen') }}
            </label>
            <label class="filter">
              <input v-model="filters.hideTracked" type="checkbox" data-test="filter-untracked" />
              {{ $t('issues.filterUntracked') }}
            </label>
          </div>

          <p v-if="suggestMessage" class="error" data-test="issue-suggest-error">
            {{ suggestMessage }}
            <button
              type="button"
              class="ghost"
              data-test="issue-suggest-retry"
              @click="loadSuggestions()"
            >
              {{ $t('issues.retry') }}
            </button>
          </p>
          <p v-else-if="suggestLoading" class="muted" data-test="issue-suggest-loading">…</p>
          <p
            v-else-if="visibleSuggestions.length === 0"
            class="muted"
            data-test="issue-suggest-empty"
          >
            {{ $t('issues.noSuggestions') }}
          </p>

          <ul v-else class="results" data-test="issue-suggestions">
            <IssueRow
              v-for="issue in visibleSuggestions"
              :key="issue.externalId"
              :issue="issue"
              :linked-task-id="linkedTask(issue)"
              :adding="addingId === issue.externalId"
              @add="add(issue, projectId)"
              @open="openTask(issue)"
            />
          </ul>
        </template>

        <!-- something typed: search results -->
        <template v-else>
          <p v-if="message" class="error" data-test="issue-error">
            {{ message }}
            <button type="button" class="ghost" data-test="issue-retry" @click="search(query)">
              {{ $t('issues.retry') }}
            </button>
          </p>
          <p v-else-if="loading" class="muted" data-test="issue-loading">…</p>
          <p v-else-if="!pending && results.length === 0" class="muted" data-test="issue-empty">
            {{ $t('issues.noResults') }}
          </p>

          <ul v-if="results.length" class="results" data-test="issue-results">
            <IssueRow
              v-for="issue in results"
              :key="issue.externalId"
              :issue="issue"
              :linked-task-id="linkedTask(issue)"
              :adding="addingId === issue.externalId"
              @add="add(issue, projectId)"
              @open="openTask(issue)"
            />
          </ul>
        </template>

        <LinkRefusalNote
          v-if="addNote"
          :message="addNote.message"
          :task-id="addNote.taskId"
          :warning="addNote.warning"
          :data-test="addNote.warning ? 'issue-add-warning' : 'issue-add-error'"
        />
      </template>
    </div>
  </template>
</template>

<style scoped>
/* the picker owns its own .field styling; this is the "Suggested" heading */
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.results {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  overflow: hidden;
}
.ghost {
  background: transparent;
  border-color: var(--border);
  color: var(--text-muted);
}
/* wraps: the panel is usable down to 280px, where three filters never fit on one row */
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  margin-top: calc(-1 * var(--space-2));
}
.filter {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-size: 0.78rem;
  color: var(--text-muted);
  cursor: pointer;
  user-select: none;
}
.filter:hover {
  color: var(--text);
}
.filter input {
  /* the shared input rule pads for a text box; a checkbox needs none of it */
  margin: 0;
  padding: 0;
  accent-color: var(--primary);
  cursor: pointer;
}
.error {
  margin: 0;
  color: var(--danger);
}
</style>
