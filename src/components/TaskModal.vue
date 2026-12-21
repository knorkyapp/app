<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { X } from '@lucide/vue'
import type { Client, Project, Workspace } from '@/domain/types'
import { useSettingsStore } from '@/stores/settings'
import { useTaskScopePicker } from '@/composables/useTaskScopePicker'
import { useNewTaskType } from '@/composables/useNewTaskType'
import { isCommitEnter } from '@/utils/textarea'
import { stripIssueReference } from '@/integrations/issues/issueReference'
import { createLinearProvider } from '@/integrations/issues/linearProvider'
import { createGithubProvider } from '@/integrations/issues/githubProvider'
import { issueProvidersKey, type ExternalIssue } from '@/integrations/issues/types'
import { useIssueLookup } from '@/integrations/issues/useIssueLookup'
import { useUiStore } from '@/stores/ui'
import { announce } from '@/a11y/announcer'
import { i18n } from '@/i18n'
import type { NewTaskPayload } from '@/composables/useCreateTask'
import type { TaskType } from '@/domain/taskTypes'
import TaskIssueLookup from './task/TaskIssueLookup.vue'
import TaskTitleInput from './task/TaskTitleInput.vue'
import TaskTypeControl from './task/TaskTypeControl.vue'
import SelectPill from './SelectPill.vue'
import AppDialog from './ui/AppDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

const props = defineProps<{
  clients: Client[]
  projects: Project[]
  workspaces: Workspace[]
  presetWorkspaceId?: string
  presetClientId?: string
  presetProjectId?: string
  /** A to-do made from somewhere (a line of a note): its title and type start filled in. */
  presetTitle?: string
  presetType?: TaskType
  /** Time goes onto the task being made, so it can only be a timed one: no choice. */
  timedOnly?: boolean
  /** The host always closes the dialog after a create: no "Create more" switch. */
  hideCreateMore?: boolean
}>()
// `more`: "Create more" is on, so the host keeps the dialog open after the
// create and calls startNext() instead of closing it.
const emit = defineEmits<{ create: [NewTaskPayload, { more: boolean }]; close: [] }>()
const settings = useSettingsStore()
const ui = useUiStore()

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
  onClientPick,
  onProjectPick,
  cancelCreating,
  confirmCreateClient,
  confirmCreateProject,
} = useTaskScopePicker(props, () => titleField.value?.focus())

const taskType = useNewTaskType(projectId, () => props.projects, props.presetType)
const title = ref(props.presetTitle ?? '')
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

// Tab takes the ghosted title; Enter creates, Shift+Enter breaks the line.
// (Escape closes: AppDialog.)
function onTitleKeydown(e: KeyboardEvent) {
  if (e.key === 'Tab' && ghost.value) {
    e.preventDefault()
    acceptIssueTitle()
    return
  }
  if (isCommitEnter(e)) {
    e.preventDefault()
    submit()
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

const titleField = ref<InstanceType<typeof TaskTitleInput> | null>(null)
onMounted(async () => {
  await nextTick()
  titleField.value?.autosize()
})

function submit() {
  if (!canCreate.value) return
  emit(
    'create',
    {
      projectId: projectId.value,
      title: finalTitle.value,
      taskType: props.timedOnly ? 'timed' : taskType.value,
      issue: matchedIssue.value ?? undefined,
    },
    { more: !props.timedOnly && !props.hideCreateMore && ui.createMoreTasks },
  )
}

/**
 * After a create with "Create more" on: the dialog empties its title for the
 * next task and keeps the project and type. The list behind it changes out of
 * sight, so the create is announced.
 */
function startNext() {
  announce(i18n.global.t('task.createdNext', { title: finalTitle.value }))
  title.value = ''
  dismissIssue()
  void nextTick(() => {
    titleField.value?.autosize()
    titleField.value?.focus()
  })
}
defineExpose({ startNext })
</script>

<template>
  <AppDialog
    bare
    blur
    placement="top"
    :hidden-title="$t('task.new')"
    :initial-focus="() => titleField"
    data-test="task-modal"
    @close="emit('close')"
  >
    <div class="dialog">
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
            @keydown.escape.stop.prevent="cancelCreating('client')"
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
            @keydown.escape.stop.prevent="cancelCreating('project')"
            @blur="newName.trim() === '' && cancelCreating('project')"
          />
        </div>
        <BaseButton
          variant="ghost"
          size="sm"
          icon
          class="close"
          data-test="task-close"
          :title="$t('common.close')"
          @click="emit('close')"
        >
          <X :size="16" />
        </BaseButton>
      </div>

      <TaskTitleInput ref="titleField" v-model="title" :ghost="ghost" @keydown="onTitleKeydown" />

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
        <TaskTypeControl v-if="!timedOnly" v-model="taskType" name="task-type" subtle />
        <span class="hint">{{ $t('task.enterToCreate') }}</span>
        <!-- Create and its side option stay together at the right end, also
             when the footer wraps -->
        <div class="actions">
          <!-- a side option: small, right before the main action it changes -->
          <label v-if="!timedOnly && !hideCreateMore" class="more">
            <BaseSwitch v-model="ui.createMoreTasks" size="sm" data-test="task-create-more" />
            {{ $t('task.createMore') }}
          </label>
          <BaseButton
            variant="primary"
            class="create"
            data-test="task-create"
            :disabled="!canCreate"
            @click="submit"
          >
            {{ $t('common.create') }}
          </BaseButton>
        </div>
      </div>
    </div>
  </AppDialog>
</template>

<style scoped>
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
/* Phone (PHONE_MAX_WIDTH): three pills on one line shrank to "Mein …",
   "Mülle…", "Web…". There they may wrap, each as wide as its name. */
@media (max-width: 640px) {
  .head {
    align-items: flex-start;
  }
  .meta {
    flex-wrap: wrap;
  }
  .meta > * {
    max-width: 100%;
  }
  .new-name-input {
    font-size: 16px; /* under 16px, iOS zooms the page into the field */
  }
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

.footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}
.actions {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin-left: auto;
}
.more {
  display: inline-flex;
  white-space: nowrap;
  align-items: center;
  gap: var(--space-2);
  font-size: 0.75rem;
  color: var(--text-muted);
  cursor: pointer;
}
.hint {
  flex: 1 1 auto;
  text-align: right;
  font-size: 0.78rem;
  color: var(--text-muted);
}
.create:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
