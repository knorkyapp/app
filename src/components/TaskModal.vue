<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import type { Client, Project, Workspace } from '@/domain/types'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'
import { pickPresetColor } from '@/utils/colors'
import { isCommitEnter } from '@/utils/textarea'
import { SOURCE_LOGOS } from '@/components/icons/sourceLogo'
import { issueErrorMessage } from '@/integrations/issues/errorMessage'
import { stripIssueReference } from '@/integrations/issues/issueReference'
import { createLinearProvider } from '@/integrations/issues/linearProvider'
import { createGithubProvider } from '@/integrations/issues/githubProvider'
import { issueProvidersKey, toTaskLink, type ExternalIssue } from '@/integrations/issues/types'
import { useIssueLookup } from '@/integrations/issues/useIssueLookup'
import type { NewTaskPayload } from '@/composables/useCreateTask'
import type { TaskLink } from '@/storage/Repository'
import IssueBadge from './IssueBadge.vue'
import SelectPill, { type PillOption } from './SelectPill.vue'

const props = defineProps<{
  clients: Client[]
  projects: Project[]
  workspaces: Workspace[]
  presetWorkspaceId?: string
  presetClientId?: string
  presetProjectId?: string
}>()
const emit = defineEmits<{ create: [NewTaskPayload]; close: [] }>()
const { t } = useI18n()
const clientsStore = useClientsStore()
const projectsStore = useProjectsStore()
const settings = useSettingsStore()

// pseudo-id for the "no client" bucket, which hosts client-less (loose) projects
const NO_CLIENT_ID = '__none__'
// sentinel option-ids intercepted below to flip a pill into an inline "new name" input
const NEW_CLIENT = '__new_client__'
const NEW_PROJECT = '__new_project__'

const workspaceOptions = computed<PillOption[]>(() =>
  props.workspaces.map((w) => ({ id: w.id, label: w.name, color: w.color })),
)

const initialWorkspace = (() => {
  const presetClient = props.clients.find((c) => c.id === props.presetClientId)
  if (presetClient) return presetClient.workspaceId
  const presetProject = props.projects.find((p) => p.id === props.presetProjectId)
  if (presetProject) return presetProject.workspaceId
  if (props.presetWorkspaceId) return props.presetWorkspaceId
  return props.workspaces[0]?.id ?? ''
})()
const workspaceId = ref(initialWorkspace)

function projectsOf(bucketId: string): Project[] {
  if (bucketId === NO_CLIENT_ID) {
    return props.projects.filter((p) => p.clientId == null && p.workspaceId === workspaceId.value)
  }
  return props.projects.filter((p) => p.clientId === bucketId)
}

// every client in the workspace can host a new task (inline-create can always
// add a project to it); "no client" hosts loose projects and always appears,
// followed by the "＋ new client" action
const clientOptions = computed<PillOption[]>(() => {
  const opts: PillOption[] = props.clients
    .filter((c) => c.workspaceId === workspaceId.value)
    .map((c) => ({ id: c.id, label: c.name, color: c.color }))
  opts.push({ id: NO_CLIENT_ID, label: t('task.noClient') })
  opts.push({ id: NEW_CLIENT, label: t('task.newClient') })
  return opts
})

const initialClient = (() => {
  // any real client in the selected workspace is a valid preset, even one
  // with zero projects yet (its first project can be inline-created)
  if (
    props.presetClientId &&
    props.clients.some((c) => c.id === props.presetClientId && c.workspaceId === workspaceId.value)
  ) {
    return props.presetClientId
  }
  // a preset client-less project preselects the "no client" bucket
  const presetProject = props.projects.find((p) => p.id === props.presetProjectId)
  if (presetProject && presetProject.clientId == null) return NO_CLIENT_ID
  return clientOptions.value[0]?.id ?? ''
})()
const clientId = ref(initialClient)

// switching workspace jumps to that workspace's first client (which cascades
// to a project via the watch below)
watch(workspaceId, () => {
  clientId.value = clientOptions.value[0]?.id ?? ''
})

// the bucket's real projects, plus the "＋ new project" action
const projectOptions = computed<PillOption[]>(() => {
  const opts: PillOption[] = projectsOf(clientId.value).map((p) => ({
    id: p.id,
    label: p.name,
    color: p.color,
  }))
  opts.push({ id: NEW_PROJECT, label: t('task.newProject') })
  return opts
})

const initialProject = (() => {
  const opts = projectsOf(initialClient)
  if (props.presetProjectId && opts.some((p) => p.id === props.presetProjectId)) {
    return props.presetProjectId
  }
  return opts[0]?.id ?? ''
})()
const projectId = ref(initialProject)

// switching client jumps to that client's first REAL project (never the
// trailing "＋ new project" action, which projectOptions always appends)
watch(clientId, () => {
  projectId.value = projectsOf(clientId.value)[0]?.id ?? ''
})

function onClientPick(id: string) {
  if (id === NEW_CLIENT) {
    startCreatingClient()
    return
  }
  clientId.value = id
}

function onProjectPick(id: string) {
  if (id === NEW_PROJECT) {
    startCreatingProject()
    return
  }
  projectId.value = id
}

// inline "＋ new client" / "＋ new project" — flips the pill into a name-only
// text input; confirming calls the store, cancelling reverts to the pill.
// Exclusive by construction: only one of the two pills can ever render its
// input at a time, so the shared `newName`/`newNameEl` never gets clobbered
// by the other flow.
const creating = ref<'client' | 'project' | null>(null)
const newName = ref('')
const newNameEl = ref<HTMLInputElement | null>(null)

function focusNewName() {
  nextTick(() => newNameEl.value?.focus())
}
function startCreatingClient() {
  creating.value = 'client'
  newName.value = ''
  focusNewName()
}
function startCreatingProject() {
  creating.value = 'project'
  newName.value = ''
  focusNewName()
}
function cancelCreateClient() {
  creating.value = null
  newName.value = ''
}
function cancelCreateProject() {
  creating.value = null
  newName.value = ''
}

async function confirmCreateClient() {
  const name = newName.value.trim()
  if (!name) return
  try {
    const ws = props.workspaces.find((w) => w.id === workspaceId.value)
    const created = await clientsStore.create({
      name,
      color: pickPresetColor(props.clients.length),
      workspaceId: workspaceId.value,
      currency: ws?.currency ?? 'EUR',
    })
    if (created) clientId.value = created.id
    // a brand-new client has no projects yet — hand off straight into
    // project-create instead of leaving the user to click "＋ New project"
    startCreatingProject()
  } catch {
    // store already captured `error`; ToastHost surfaces it — just exit input mode
    creating.value = null
    newName.value = ''
  }
}

async function confirmCreateProject() {
  const name = newName.value.trim()
  if (!name) return
  try {
    const created = await projectsStore.create({
      name,
      color: pickPresetColor(props.projects.length),
      clientId: clientId.value === NO_CLIENT_ID ? null : clientId.value,
      workspaceId: workspaceId.value,
    })
    creating.value = null
    newName.value = ''
    if (created) {
      projectId.value = created.id
      await nextTick()
      titleEl.value?.focus()
    }
  } catch {
    creating.value = null
    newName.value = ''
  }
}

const title = ref('')
const canCreate = computed(() => title.value.trim() !== '' && projectId.value !== '')

// ---- the issue the title names ----
// "#ENG-555" or "#2343" in the title is looked up while typing, so the task can
// be created already linked — the same offer the task drawer makes afterwards
// (IssueConnect), brought forward to where the title is written. The match is
// shown as the badge the card will carry; while the title is nothing but the
// reference, the issue's title is also ghosted in behind it, the way a search
// box completes a query, and Tab takes it.
// injected so tests can supply fakes; falls back to the real providers in the app
const providers = inject(issueProvidersKey, undefined) ?? {
  linear: createLinearProvider(),
  github: createGithubProvider(),
}
const {
  state: lookup,
  issue: matchedIssue,
  reference,
  sourceName,
  accept: acceptIssueTitle,
  choose: chooseIssue,
  dismiss: dismissIssue,
  stop: stopLookup,
} = useIssueLookup(title, providers)
onUnmounted(stopLookup)

/** True while the title is the reference and nothing else. */
const onlyReference = computed(
  () => reference.value !== null && title.value.trim() === `#${reference.value.text}`,
)
/** The greyed completion after the typed text: the issue's title, once known. */
const ghost = computed(() => {
  const issue = matchedIssue.value
  if (!issue || !onlyReference.value) return ''
  const gap = /\s$/.test(title.value) ? '' : ' '
  return `${gap}${issue.title}`
})

/** The badge the created task will carry, in the shape IssueBadge reads. */
const badgeLink = computed<TaskLink | null>(() =>
  matchedIssue.value ? { taskId: '', linkedAt: '', ...toTaskLink(matchedIssue.value) } : null,
)

// Tab takes the ghosted title; Enter creates, Shift+Enter breaks the line;
// Escape closes
async function onTitleKeydown(e: KeyboardEvent) {
  if (e.key === 'Tab' && ghost.value) {
    e.preventDefault()
    acceptIssueTitle()
    await nextTick()
    autosize()
    return
  }
  if (isCommitEnter(e)) {
    e.preventDefault()
    submit()
  } else if (e.key === 'Escape') {
    emit('close')
  }
}

// a click on the issue itself is the whole answer: pick it and create
function createWith(candidate: ExternalIssue) {
  chooseIssue(candidate)
  submit()
}

const lookupLogo = computed(() =>
  'source' in lookup.value ? SOURCE_LOGOS[lookup.value.source] : null,
)
/** What a lookup that found nothing to link has to say. */
const lookupNote = computed(() => {
  const s = lookup.value
  const name = sourceName.value ?? ''
  switch (s.kind) {
    case 'notFound':
      return t('taskInfo.connectNotFound', { name, reference: `#${s.reference}` })
    case 'unconfigured':
      return t(s.configuration === 'noScope' ? 'issues.unscoped' : 'issues.unconfigured', { name })
    case 'error': {
      const { key, params } = issueErrorMessage(s.error, name)
      return t(key, params)
    }
    default:
      return null
  }
})

// What the task is called once linked: the typed title less the reference when
// the setting says so — and a title that was nothing but the reference takes
// the issue's own (stripIssueReference leaves such a title alone, so the check
// is made here, where there is a better name to hand).
const finalTitle = computed(() => {
  const typed = title.value.trim()
  const issue = matchedIssue.value
  if (!issue) return typed
  if (onlyReference.value) return issue.title.trim() || typed
  return settings.stripIssueReference ? stripIssueReference(typed) : typed
})

// autosizing title textarea
const titleEl = ref<HTMLTextAreaElement | null>(null)
function autosize() {
  const el = titleEl.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}
onMounted(async () => {
  await nextTick()
  titleEl.value?.focus()
  autosize()
})

function submit() {
  if (!canCreate.value) return
  emit('create', {
    projectId: projectId.value,
    title: finalTitle.value,
    issue: matchedIssue.value ?? undefined,
  })
}
</script>

<template>
  <div class="overlay" @click.self="emit('close')">
    <div class="dialog" role="dialog" aria-modal="true" :aria-label="$t('task.new')">
      <div class="head">
        <div class="meta">
          <SelectPill
            v-model="workspaceId"
            :options="workspaceOptions"
            :placeholder="$t('task.workspace')"
            testid="task-workspace"
          />
          <SelectPill
            v-if="creating !== 'client'"
            :model-value="clientId"
            :options="clientOptions"
            :placeholder="$t('task.client')"
            testid="task-client"
            @update:model-value="onClientPick"
          />
          <input
            v-if="creating === 'client'"
            ref="newNameEl"
            v-model="newName"
            class="new-name-input"
            data-test="task-new-name"
            :placeholder="$t('task.newNamePlaceholder')"
            @keydown.enter.prevent="confirmCreateClient"
            @keyup.escape="cancelCreateClient"
            @blur="newName.trim() === '' && cancelCreateClient()"
          />
          <SelectPill
            v-if="creating !== 'project'"
            :model-value="projectId"
            :options="projectOptions"
            :placeholder="$t('task.project')"
            testid="task-project"
            @update:model-value="onProjectPick"
          />
          <input
            v-if="creating === 'project'"
            ref="newNameEl"
            v-model="newName"
            class="new-name-input"
            data-test="task-new-name"
            :placeholder="$t('task.newNamePlaceholder')"
            @keydown.enter.prevent="confirmCreateProject"
            @keyup.escape="cancelCreateProject"
            @blur="newName.trim() === '' && cancelCreateProject()"
          />
        </div>
        <button
          type="button"
          class="close"
          data-test="task-close"
          :title="$t('common.close')"
          @click="emit('close')"
        >
          <X :size="16" />
        </button>
      </div>

      <!-- The ghost sits in a mirror behind the textarea: the typed text drawn
           invisibly so the completion lands exactly where the caret stopped. -->
      <div class="title-field">
        <div v-if="ghost" class="title-ghost" aria-hidden="true" data-test="task-title-ghost">
          <span class="ghost-typed">{{ title }}</span
          ><span class="ghost-hint">{{ ghost }}</span>
        </div>
        <textarea
          ref="titleEl"
          v-model="title"
          class="title-input"
          data-test="task-title-input"
          rows="1"
          :placeholder="$t('task.namePlaceholder')"
          @input="autosize"
          @keydown="onTitleKeydown"
        />
      </div>

      <!-- the issue the title names, as the lookup sees it -->
      <div v-if="lookup.kind !== 'idle'" class="issue-lookup" data-test="task-issue-lookup">
        <div
          v-if="lookup.kind === 'searching'"
          class="issue-line muted"
          data-test="task-issue-searching"
        >
          <component :is="lookupLogo" class="issue-logo" />
          <span class="issue-text">{{ $t('taskInfo.connecting', { name: sourceName }) }}</span>
        </div>

        <!-- the badge the card will carry; clicking it creates the task now -->
        <div v-else-if="lookup.kind === 'found' && badgeLink" class="issue-line">
          <button
            type="button"
            class="badge-btn"
            data-test="task-issue-match"
            :title="$t('task.createLinked', { reference: badgeLink.identifier })"
            @click="createWith(lookup.issue)"
          >
            <IssueBadge :link="badgeLink" static />
          </button>
          <span v-if="ghost" class="issue-hint muted">{{ $t('task.tabToTakeTitle') }}</span>
          <button
            type="button"
            class="issue-dismiss"
            data-test="task-issue-dismiss"
            :title="$t('task.dontLink', { reference: `#${reference?.text ?? ''}` })"
            @click="dismissIssue"
          >
            <X :size="14" />
          </button>
        </div>

        <!-- one number, several repositories: the choice is the user's, and
             the choice creates the task right away -->
        <div
          v-else-if="lookup.kind === 'choose'"
          class="issue-choices"
          data-test="task-issue-choices"
        >
          <span class="issue-pick">{{ $t('taskInfo.connectPick') }}</span>
          <button
            v-for="candidate in lookup.candidates"
            :key="candidate.externalId"
            type="button"
            class="issue-line choice"
            data-test="task-issue-choice"
            @click="createWith(candidate)"
          >
            <component :is="lookupLogo" class="issue-logo" />
            <span class="issue-ident">{{ candidate.identifier }}</span>
            <span class="issue-text" :title="candidate.title">{{ candidate.title }}</span>
            <span v-if="candidate.stateName" class="issue-state">{{ candidate.stateName }}</span>
          </button>
        </div>

        <div v-else class="issue-line muted" data-test="task-issue-note">
          <component :is="lookupLogo" class="issue-logo" />
          <span class="issue-text">{{ lookupNote }}</span>
        </div>
      </div>

      <div class="footer">
        <span class="hint">{{ $t('task.enterToCreate') }}</span>
        <button
          type="button"
          class="create"
          data-test="task-create"
          :disabled="!canCreate"
          @click="submit"
        >
          {{ $t('common.create') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(15, 20, 35, 0.5);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 12vh;
  z-index: 50;
}
.dialog {
  position: relative;
  width: min(92vw, 540px);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-6);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 24px 60px rgba(10, 14, 25, 0.4);
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
/* Workspace › client › project is one cascading choice, so the three stay on a
   single line whatever their names are: no wrapping, every pill free to shrink
   and truncate (the full name is on its tooltip), with a floor that keeps each
   one legible instead of letting a long name crush its neighbours to nothing. */
.meta {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: var(--space-2);
  flex: 1 1 auto;
  min-width: 0;
}
.meta > * {
  flex: 0 1 auto;
  min-width: 4.5rem;
}
.new-name-input {
  width: 120px;
  max-width: 100%;
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--primary);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 0.78rem;
  outline: none;
  box-shadow: 0 0 0 3px var(--primary-soft);
}
.close {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.close:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.title-input {
  width: 100%;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  resize: none;
  overflow: hidden;
  font: inherit;
  font-size: 1.1rem;
  font-weight: 600;
  line-height: 1.35;
  color: var(--text);
}
.title-input::placeholder {
  color: var(--text-muted);
  font-weight: 500;
}

.footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}
.hint {
  font-size: 0.78rem;
  color: var(--text-muted);
}
.create {
  padding: var(--space-2) var(--space-4);
  font-size: 0.9rem;
  border-radius: var(--radius);
}
.create:disabled {
  opacity: 0.45;
  cursor: default;
}

/* ---- the title and its ghosted completion ---- */
.title-field {
  position: relative;
}
/* The mirror: same box, font and wrapping as the textarea, laid underneath it.
   The typed part is invisible — it only pushes the hint to where the text
   ends — and the hint is the muted colour a placeholder has. */
.title-ghost {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  font: inherit;
  font-size: 1.1rem;
  font-weight: 600;
  line-height: 1.35;
}
.ghost-typed {
  visibility: hidden;
}
.ghost-hint {
  color: var(--text-muted);
  font-weight: 500;
}

/* ---- the issue lookup under the title ---- */
.issue-lookup {
  padding: 0 var(--space-3);
}
.issue-line {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: 32px;
  padding: 0 var(--space-2);
  border-radius: var(--radius-sm);
  font-size: 0.82rem;
  color: var(--text-muted);
}
.issue-line.choice {
  border: none;
  background: transparent;
  font: inherit;
  font-size: 0.82rem;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.issue-line.choice:hover {
  background: var(--surface-hover);
}
.issue-logo {
  flex: none;
  width: 14px;
  height: 14px;
  opacity: 0.8;
}
.issue-ident {
  flex: none;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--primary);
}
.issue-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.issue-state {
  flex: none;
  font-size: 0.72rem;
  color: var(--text-muted);
}
/* the badge is the task card's own chip; the button around it is invisible,
   so clicking the chip is what creates */
.badge-btn {
  display: inline-flex;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}
.badge-btn:hover :deep(.chip) {
  color: var(--text);
  background: var(--surface-hover);
}
.issue-hint {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 0.75rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.issue-dismiss {
  flex: none;
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.issue-dismiss:hover {
  background: color-mix(in srgb, var(--text) 10%, transparent);
  color: var(--text);
}
.issue-choices {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.issue-pick {
  padding: 0 var(--space-2) var(--space-1);
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}
</style>
