<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { X } from '@lucide/vue'
import type { Client, Project, Workspace } from '@/domain/types'
import { useSettingsStore } from '@/stores/settings'
import { startPlace, taskProjectOf } from '@/domain/place'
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
import PlacePicker from './PlacePicker.vue'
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

const place = ref(startPlace(props, props))
const projectId = computed(() => taskProjectOf(place.value))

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
        <PlacePicker
          v-model="place"
          :clients="clients"
          :projects="projects"
          :workspaces="workspaces"
          name="task"
          suggest
          @project-made="titleField?.focus()"
        />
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
@media (max-width: 640px) {
  .head {
    align-items: flex-start;
  }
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
