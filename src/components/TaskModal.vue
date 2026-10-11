<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { X } from '@lucide/vue'
import type { Client, Project, Workspace } from '@/domain/types'
import { useSettingsStore } from '@/stores/settings'
import { useTaskScopePicker } from '@/composables/useTaskScopePicker'
import { isCommitEnter } from '@/utils/textarea'
import { stripIssueReference } from '@/integrations/issues/issueReference'
import { createLinearProvider } from '@/integrations/issues/linearProvider'
import { createGithubProvider } from '@/integrations/issues/githubProvider'
import { issueProvidersKey, type ExternalIssue } from '@/integrations/issues/types'
import { useIssueLookup } from '@/integrations/issues/useIssueLookup'
import type { NewTaskPayload } from '@/composables/useCreateTask'
import TaskIssueLookup from './task/TaskIssueLookup.vue'
import SelectPill from './SelectPill.vue'

const props = defineProps<{
  clients: Client[]
  projects: Project[]
  workspaces: Workspace[]
  presetWorkspaceId?: string
  presetClientId?: string
  presetProjectId?: string
}>()
const emit = defineEmits<{ create: [NewTaskPayload]; close: [] }>()
const settings = useSettingsStore()

const {
  clientHidden,
  workspaceId,
  workspaceOptions,
  clientId,
  clientOptions,
  projectId,
  projectOptions,
  creating,
  newName,
  newNameEl,
  onClientPick,
  onProjectPick,
  cancelCreating,
  confirmCreateClient,
  confirmCreateProject,
} = useTaskScopePicker(props, () => titleEl.value?.focus())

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
          <!-- hidden in a project without a client: see useTaskScopePicker -->
          <SelectPill
            v-if="!clientHidden && creating !== 'client'"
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
            @keyup.escape="cancelCreating('client')"
            @blur="newName.trim() === '' && cancelCreating('client')"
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
            @keyup.escape="cancelCreating('project')"
            @blur="newName.trim() === '' && cancelCreating('project')"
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
      <TaskIssueLookup
        :lookup="lookup"
        :source-name="sourceName"
        :issue="matchedIssue"
        :reference="reference?.text ?? null"
        :tab-hint="ghost !== ''"
        @create="createWith"
        @dismiss="dismissIssue"
      />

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
</style>
