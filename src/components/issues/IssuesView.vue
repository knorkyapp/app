<script setup lang="ts">
import { computed, inject, onMounted, onUnmounted, ref, watch, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Check, Plus } from '@lucide/vue'
import { usePanelBack } from '@/panels/panelBack'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { settingsPersistence } from '@/utils/settingsPersistence'
import { integrationsRevision } from '@/integrations/revision'
import { issueErrorMessage } from '@/integrations/issues/errorMessage'
import { useIssueSearch } from '@/integrations/issues/useIssueSearch'
import { createLinearProvider } from '@/integrations/issues/linearProvider'
import { createGithubProvider } from '@/integrations/issues/githubProvider'
import {
  issueProvidersKey,
  isIssueSource,
  IssueApiError,
  ISSUE_SOURCES,
  SOURCE_NAME,
  toTaskLink,
  type ConfigurationState,
  type ExternalIssue,
  type IssueDetail,
  type IssueSource,
  type SuggestOptions,
} from '@/integrations/issues/types'
import IssueRow from './IssueRow.vue'
import IssueDetailView from './IssueDetail.vue'
import ProjectSelect from './ProjectSelect.vue'
import SourceSwitch from './SourceSwitch.vue'

const LAST_PROJECT_KEY = 'issues.lastProjectId'
const FILTERS_KEY = 'issues.suggestFilters'
const SOURCE_KEY = 'issues.source'

interface SuggestFilters extends SuggestOptions {
  /** Applied locally, not by the provider — it alone knows the tracked tasks. */
  hideTracked: boolean
}

const DEFAULT_FILTERS: SuggestFilters = {
  assignedToMe: true,
  openOnly: true,
  hideTracked: true,
}

const router = useRouter()
const route = useRoute()
const { t } = useI18n()
const projects = useProjectsStore()
const tasks = useTasksStore()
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

// What each provider says about itself, kept whole rather than reduced to a
// boolean: "connected but nothing to search" is a different instruction to the
// user than "connect this", and only the state tells them apart.
const states = ref<Record<IssueSource, ConfigurationState>>({
  linear: 'noToken',
  github: 'noToken',
})
const configured = computed(
  () =>
    Object.fromEntries(ISSUE_SOURCES.map((s) => [s, states.value[s] === 'ready'])) as Record<
      IssueSource,
      boolean
    >,
)
const activeConfigured = computed(() => configured.value[source.value])
const query = ref('')
const projectId = ref('')
// Set only if setup itself fails (as opposed to a search or Add failure, which
// have their own error states below). The panel mounts this on every route,
// not just /issues, so an unhandled rejection here would become an app-wide
// one and silently leave the panel stuck claiming nothing is configured.
const loadError = ref<string | null>(null)

// The default list, shown before anything is typed. Fetched on mount and on
// every filter or source change — not on every keystroke; it changes on the
// provider's timescale, not the user's.
const suggestions = ref<ExternalIssue[]>([])
const suggestLoading = ref(false)
const suggestError = ref<IssueApiError | null>(null)
const filters = ref<SuggestFilters>({ ...DEFAULT_FILTERS })
// Which source the list in `suggestions` came from, so a switch back to a source
// already fetched does not re-ask, and a switch away never renders one
// provider's issues under the other's name.
let suggestedFor: IssueSource | null = null

// Toggling twice in quick succession must not leave the slower first response
// overwriting the second — the same guard useIssueSearch uses for typing.
let inFlight: AbortController | null = null

async function loadSuggestions(): Promise<void> {
  inFlight?.abort()
  const controller = new AbortController()
  inFlight = controller
  // Captured, not read again after the await: the user may switch source while
  // this is in flight, and the answer belongs to the source that asked.
  const forSource = source.value
  suggestLoading.value = true
  suggestError.value = null
  try {
    const { assignedToMe, openOnly } = filters.value
    const found = await providers[forSource].suggest({ assignedToMe, openOnly }, controller.signal)
    if (!controller.signal.aborted) {
      suggestions.value = found
      suggestedFor = forSource
    }
  } catch (err) {
    // a superseded request's rejection is not this request's failure
    if (controller.signal.aborted || inFlight !== controller) return
    suggestError.value =
      err instanceof IssueApiError ? err : new IssueApiError('api', (err as Error).message)
  } finally {
    if (inFlight === controller) suggestLoading.value = false
  }
}

/** Fetch only if what is on screen isn't already this source's list. */
function ensureSuggestions(): void {
  if (activeConfigured.value && suggestedFor !== source.value) void loadSuggestions()
}

/** Ask every provider whether it can be used. Not a one-off: a token saved in
 *  Settings changes the answer while this component is still mounted. */
async function refreshConfigured(): Promise<void> {
  const checks = await Promise.all(ISSUE_SOURCES.map((s) => providers[s].configuration()))
  states.value = Object.fromEntries(ISSUE_SOURCES.map((s, i) => [s, checks[i]])) as Record<
    IssueSource,
    ConfigurationState
  >
}

// "Connect GitHub" over a token that is already stored describes a problem the
// user does not have — the missing half is the repository list, and the message
// has to say so or Settings looks broken.
const setupMessage = computed(() =>
  states.value[source.value] === 'noScope'
    ? t('issues.unscoped', { name: sourceName.value })
    : t('issues.unconfigured', { name: sourceName.value }),
)

// Guards the watchers below against the assignments onMounted makes while it is
// still working out the initial state — without it, restoring the saved source
// would count as a switch and fire a second round of requests.
let ready = false

onMounted(async () => {
  try {
    // projects.load() fills `items` (the picker); loadAll() only fills `lookup`
    await Promise.all([projects.load(), links.loadAll()])
    await refreshConfigured()
    const savedSource = await settingsPersistence.get<string>(SOURCE_KEY)
    source.value = isIssueSource(savedSource)
      ? savedSource
      : // nothing saved yet: open on something that actually works, so a
        // GitHub-only setup doesn't greet the user with "connect Linear"
        (ISSUE_SOURCES.find((s) => configured.value[s]) ?? 'linear')
    const last = await settingsPersistence.get<string>(LAST_PROJECT_KEY)
    const known = last !== null && projects.items.some((p) => p.id === last)
    projectId.value = known ? (last as string) : (projects.items[0]?.id ?? '')
    // Spread over the defaults rather than trusting the stored object wholesale:
    // a value written by an older build can be missing keys this one reads.
    const saved = await settingsPersistence.get<Partial<SuggestFilters>>(FILTERS_KEY)
    if (saved) filters.value = { ...DEFAULT_FILTERS, ...saved }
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
  ensureSuggestions()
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
  suggestions.value = []
  suggestedFor = null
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
  ensureSuggestions()
})

watch(query, (q) => search(q))
watch(projectId, (id) => {
  if (id) void settingsPersistence.set(LAST_PROJECT_KEY, id)
})

// A switch is a clean slate: the two providers share no ids, so nothing on
// screen means anything under the other one.
watch(source, (s) => {
  if (!ready) return
  void settingsPersistence.set(SOURCE_KEY, s)
  query.value = ''
  suggestions.value = []
  suggestError.value = null
  suggestedFor = null
  // Not while a detail is open — that fetch would be thrown away unread; the
  // watcher on `openIssueId` picks the list back up when it closes.
  if (!openIssueId.value) ensureSuggestions()
})

// Only the provider-side filters cost a request. `hideTracked` is applied to
// what is already in hand, so re-asking the provider for it would be pure waste.
watch(
  () => [filters.value.assignedToMe, filters.value.openOnly],
  () => {
    if (ready) void loadSuggestions()
  },
)
watch(filters, (f) => void settingsPersistence.set(FILTERS_KEY, { ...f }), { deep: true })

// Which issue the panel is showing, straight off the URL — the same place the
// panel's own visibility lives, so opening one is a normal navigation that back
// and forward already understand.
const openIssueId = computed(() => {
  const id = route.query.issue
  return typeof id === 'string' && id !== '' ? id : null
})

// An externalId only means something to the provider that issued it, so the
// source travels with it. Links made before GitHub existed carry no source at
// all — those are Linear's, which is the only thing they could have been.
const openIssueSource = computed<IssueSource>(() =>
  isIssueSource(route.query.issueSource) ? route.query.issueSource : 'linear',
)

const detail = ref<IssueDetail | null>(null)
const detailLoading = ref(false)
const detailError = ref<IssueApiError | null>(null)
const detailMissing = ref(false)
let detailInFlight: AbortController | null = null

async function loadDetail(id: string): Promise<void> {
  detailInFlight?.abort()
  const controller = new AbortController()
  detailInFlight = controller
  detailLoading.value = true
  detailError.value = null
  detailMissing.value = false
  try {
    const found = await providers[openIssueSource.value].get(id, controller.signal)
    if (controller.signal.aborted) return
    detail.value = found
    detailMissing.value = found === null
  } catch (err) {
    if (controller.signal.aborted || detailInFlight !== controller) return
    detailError.value =
      err instanceof IssueApiError ? err : new IssueApiError('api', (err as Error).message)
  } finally {
    if (detailInFlight === controller) detailLoading.value = false
  }
}

// Not immediate: `configured` is only known once onMounted has asked, and there
// is nothing to fetch with before then. Mount handles the first load.
watch(openIssueId, (id) => {
  if (!id) {
    detailInFlight?.abort()
    detail.value = null
    detailError.value = null
    detailMissing.value = false
    // back to a list that may belong to the source we were switched away from
    ensureSuggestions()
    return
  }
  // The issue names its source, so opening one from a badge for the other
  // provider moves the whole panel there — otherwise Back would land on a list
  // that has nothing to do with what was just being read.
  source.value = openIssueSource.value
  // clear first, so a slow fetch never shows the previous issue under a new id
  detail.value = null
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

function closeDetail(): void {
  void router.replace({ query: { ...route.query, issue: undefined } })
}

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

const linkedTask = (issue: ExternalIssue) => links.taskForIssue(issue.source, issue.externalId)

// An empty box means "show me what I could pick up"; typing switches to search.
const browsing = computed(() => query.value.trim() === '')

// "not in the list of my tracked tasks" — recomputed from the link store, so an
// issue drops off the moment its task exists, with no refetch.
const visibleSuggestions = computed(() =>
  filters.value.hideTracked ? suggestions.value.filter((i) => !linkedTask(i)) : suggestions.value,
)

// Tracks which issue's Add is currently in flight, so its button can disable
// itself — best-effort re-entry protection, not the full defense: the store's
// createFromIssue still throws on a duplicate link, and that rejection is
// caught below rather than left to become an unhandled rejection.
const addingId = ref<string | null>(null)
// Deliberately separate from `message` (the search error): an Add failure and
// a search failure are unrelated causes and must never overwrite each other.
const addError = ref<string | null>(null)

async function add(issue: ExternalIssue): Promise<void> {
  if (!projectId.value || linkedTask(issue)) return
  addingId.value = issue.externalId
  addError.value = null
  try {
    await links.createFromIssue(
      { projectId: projectId.value, title: issue.title },
      toTaskLink(issue),
    )
    // The panel outlives the page it sits next to, so a task list rendered
    // before this click is holding stale data. `lookup` is what the task list
    // renders; `reload` keeps `items` consistent for the store's own project.
    // Both swallow their errors internally, so neither can mask an Add failure.
    await Promise.all([tasks.loadAll(), tasks.reload()])
  } catch (err) {
    addError.value = t('issues.addFailed', { message: (err as Error).message })
  } finally {
    addingId.value = null
  }
}

function openTask(issue: ExternalIssue): void {
  const id = linkedTask(issue)
  if (id) void router.push(`/task/${id}/edit`)
}
</script>

<template>
  <p v-if="loadError" class="card error" data-test="issues-load-error">
    {{ loadError }}
  </p>

  <template v-else>
    <!-- one issue, opened from its badge on a task or a row in the list. No
         switcher here: the issue already decided which source we are in. -->
    <div v-if="openIssueId" class="card stack">
      <p v-if="detailMessage" class="error" data-test="issue-detail-error">
        {{ detailMessage }}
        <button
          type="button"
          class="ghost"
          data-test="issue-detail-retry"
          @click="loadDetail(openIssueId)"
        >
          {{ $t('issues.retry') }}
        </button>
      </p>
      <p v-else-if="detailLoading" class="muted" data-test="issue-detail-loading">…</p>
      <p v-else-if="detailMissing" class="muted" data-test="issue-detail-missing">
        {{ $t('issues.detailMissing') }}
      </p>
      <template v-else-if="detail">
        <!-- Everything you can do with the issue, before the issue itself: the
             destination and the Add sit on one row, so the choice and the act
             read as one thing, and neither is below a description that can run
             for screens. -->
        <div class="detail-actions">
          <!-- only when an Add is actually on offer: an already-tracked issue
               has nowhere to put a second copy -->
          <template v-if="!linkedTask(detail)">
            <ProjectSelect v-model="projectId" :projects="projects.items" />
            <button
              type="button"
              class="add-btn"
              data-test="detail-add"
              :disabled="addingId === detail.externalId || projectId === ''"
              :title="projectId === '' ? $t('issues.noProjects') : undefined"
              @click="add(detail)"
            >
              <Plus :size="15" />
              {{ $t('issues.addToTasks') }}
            </button>
          </template>

          <!-- already tracked: say so, and offer the task rather than a second copy -->
          <div v-else class="tracked" data-test="detail-already-added">
            <span class="tracked-note">
              <Check :size="14" />
              {{ $t('issues.alreadyAdded') }}
            </span>
            <button
              type="button"
              class="secondary"
              data-test="detail-open-task"
              @click="openTask(detail)"
            >
              {{ $t('issues.openTask') }}
            </button>
          </div>
        </div>

        <p v-if="addError" class="error" data-test="issue-add-error">{{ addError }}</p>

        <IssueDetailView :detail="detail" />
      </template>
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
              @add="add(issue)"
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
              @add="add(issue)"
              @open="openTask(issue)"
            />
          </ul>
        </template>

        <p v-if="addError" class="error" data-test="issue-add-error">
          {{ addError }}
        </p>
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
/* Destination and Add — one row, above the issue. Aligned to the bottom so the
   button lines up with the select rather than with the label stacked over it;
   wraps rather than squeezing at the panel's 280px minimum. */
.detail-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-2) var(--space-3);
}
.tracked {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.tracked-note {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-size: 0.85rem;
  color: var(--success);
}
.add-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  font-size: 0.85rem;
}
.add-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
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
