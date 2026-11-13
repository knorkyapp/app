<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check } from '@lucide/vue'
import type { Task, TimeEntry } from '@/domain/types'
import { formatDate } from '@/utils/datetime'
import { localDateKey } from '@/utils/contributions'
import { getRepository } from '@/storage'
import { useSettingsStore } from '@/stores/settings'
import { useTasksStore } from '@/stores/tasks'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useTagsStore } from '@/stores/tags'
import { useClientsStore } from '@/stores/clients'
import { useWorkspacesStore } from '@/stores/workspaces'
import { effectiveCurrency } from '@/utils/report/rate'
import { useProjectsStore } from '@/stores/projects'
import { useToastsStore } from '@/stores/toasts'
import { useSyncStore } from '@/stores/sync'
import { stripIssueReference } from '@/integrations/issues/issueReference'
import { SOURCE_NAME, type ExternalIssue } from '@/integrations/issues/types'
import ChangeHistory from '@/components/ChangeHistory.vue'
import TaskHistory from '@/components/TaskHistory.vue'
import CopyButton from '@/components/CopyButton.vue'
import IssueBadge from '@/components/IssueBadge.vue'
import IssueConnect from '@/components/IssueConnect.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import EditTimeModal from '@/components/EditTimeModal.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import TagPicker from '@/components/TagPicker.vue'
import { tracksTime } from '@/domain/taskTypes'
import TaskTimeField from '@/components/task/TaskTimeField.vue'
import TaskDeleteButton from '@/components/task/TaskDeleteButton.vue'
import TaskDueDateField from '@/components/task/TaskDueDateField.vue'
import TaskFieldsSection from '@/components/task/TaskFieldsSection.vue'
import TaskAgentWork from '@/components/task/TaskAgentWork.vue'
import { refreshAfterTimeEdit } from '@/composables/refreshAfterTimeEdit'
import { useFieldValueHistory } from '@/composables/useFieldValueHistory'
import TaskTitleEdit from '@/components/task/TaskTitleEdit.vue'
import { clockNow } from '@/utils/clock'
import { isPlanLimitError } from '@/capabilities/planLimitError'
import PlanReadOnlyNotice from '@/components/plan/PlanReadOnlyNotice.vue'

// `titleInPlayer`: the task page's player shows (and renames) the task, so
// the name is not repeated here. The drawer has no player and keeps it.
const props = defineProps<{ task: Task; titleInPlayer?: boolean }>()
// `deleted`: the task is gone, the host closes or leaves what showed it.
// `timeChanged`: the task's tracked time changed here, for a host that shows it too.
const emit = defineEmits<{ deleted: []; timeChanged: [] }>()

const { t } = useI18n()

const settings = useSettingsStore()
const tasks = useTasksStore()
const taskLinks = useTaskLinksStore()
const tags = useTagsStore()
const projects = useProjectsStore()
const clients = useClientsStore()
const workspaces = useWorkspacesStore()
const toasts = useToastsStore()
const sync = useSyncStore()
const description = ref(props.task.notes)
const history = ref<TimeEntry[]>([])
// every issue and pull request the task is linked to, in the order linked
const issueLinks = computed(() => taskLinks.linksFor(props.task.id))
// the links' status changes are part of the task's change history
const historyLinks = computed(() =>
  issueLinks.value.map((l) => ({ rowId: l.id, source: l.source })),
)
// and so are the changes to its task field values
const historyFieldValues = useFieldValueHistory(() => props.task)
// Tags are picked from the task's own workspace, resolved via its project —
// a task carries no workspaceId of its own. `tags` and `projects` are loaded
// here (like `taskLinks` below) so TagPicker, a pure controlled reader of the
// tags store, has something to read regardless of which page opened this drawer.
onMounted(() => void Promise.all([taskLinks.loadAll(), tags.loadAll(), projects.loadAll()]))
// Money in the change history is shown in the currency this task bills in —
// the report engine's own rule (client, then workspace, then the app default).
const billingCurrency = computed(() => {
  const project = projects.lookup.get(props.task.projectId) ?? null
  const client = project?.clientId ? (clients.lookup.get(project.clientId) ?? null) : null
  const workspace = project ? (workspaces.lookup.get(project.workspaceId) ?? null) : null
  return effectiveCurrency({ client, workspace })
})
const taskWorkspaceId = computed(() => projects.lookup.get(props.task.projectId)?.workspaceId ?? '')
// a to-do holds no time, so it shows no time and no history
const timed = computed(() => tracksTime(props.task.taskType))

// Today's credited time on this task: what the edit-time dialog behind it
// sets, so the number and the dialog never disagree. The task's total is in
// the player above it, and in the history below.
const todayMs = computed(() => {
  const today = localDateKey(new Date(clockNow()))
  return history.value
    .filter((e) => e.endTime !== null && localDateKey(new Date(e.startTime)) === today)
    .reduce((sum, e) => sum + e.durationMs, 0)
})

const trackedMs = computed(() => history.value.reduce((sum, e) => sum + e.durationMs, 0))

// there's no stored completion timestamp, so use the last worked date (the most
// recent time entry) as the completed date; fall back to updatedAt if never tracked
const completedIso = computed(() => {
  let latest: string | null = null
  for (const e of history.value) {
    const worked = e.endTime ?? e.startTime
    if (!latest || worked > latest) latest = worked
  }
  return latest ?? props.task.updatedAt
})

async function loadHistory(taskId: string) {
  const repo = await getRepository()
  history.value = await repo.listEntriesByTask(taskId)
}

watch(
  () => props.task.id,
  (id) => {
    description.value = props.task.notes
    void loadHistory(id)
  },
  { immediate: true },
)

// `history` is fetched straight from the repository, not through a store
// `reloadSynced` already refreshes on its own — so another device's change
// to this task's entries needs its own re-fetch.
watch(
  () => sync.revision,
  () => void loadHistory(props.task.id),
)

async function saveDescription() {
  if (description.value !== props.task.notes) {
    await tasks.update({ ...props.task, notes: description.value }, props.task)
  }
}

// Editing today's time from here, the same way clicking the total on a task
// card does. The modal is mounted by these details rather than by each host, so
// it works identically in the drawer and on the task page.
const editingTime = ref(false)
async function onTimeSaved() {
  await loadHistory(props.task.id)
  await refreshAfterTimeEdit()
  emit('timeChanged')
}

// ---- what connecting an issue does to this task's title ----
//
// It lives here rather than in IssueConnect for two reasons: the title is this
// view's to edit (it owns click-to-rename above), and the offer unmounts the
// moment the link exists — a question asked from inside it would vanish with it.

/** The issue whose title differs from this task's, while the user decides.
 *  `current` travels with it: the prop may not have caught up with the rename
 *  the cleanup just made, and the question has to quote what the task is
 *  actually called. */
const titlePrompt = ref<{ issue: ExternalIssue; current: string } | null>(null)

async function rename(next: string): Promise<void> {
  try {
    await tasks.update({ ...props.task, title: next }, props.task)
  } catch (e) {
    if (isPlanLimitError(e)) return // the upgrade window says why
    toasts.show({ message: t('taskInfo.renameFailed', { message: (e as Error).message }) })
  }
}

async function onIssueConnected(issue: ExternalIssue) {
  // Once linked, the reference has a clickable badge to live in.
  // Deliberately not undone if the rename fails: the link is the thing that
  // was asked for, and it is already stored.
  let current = props.task.title
  if (settings.stripIssueReference) {
    const stripped = stripIssueReference(current)
    if (stripped !== current) {
      await rename(stripped)
      current = stripped
    }
  }
  // Two names for one piece of work, and only the user knows which one they
  // want to read in their own task list — so it is a question, not a rewrite.
  const theirs = issue.title.trim()
  if (theirs && theirs !== current.trim()) titlePrompt.value = { issue, current }
}

async function acceptIssueTitle() {
  const prompt = titlePrompt.value
  titlePrompt.value = null
  if (prompt) await rename(prompt.issue.title.trim())
}

// Tags go through the same update path as the title/description above:
// the picker is controlled (it only ever emits a fresh array) and this is
// the one place that writes it back, wholesale, onto the task.
async function onTagsChange(tagIds: string[]) {
  try {
    await tasks.update({ ...props.task, tagIds }, props.task)
  } catch (e) {
    if (isPlanLimitError(e)) return // the upgrade window says why
    toasts.show({ message: t('taskInfo.tagsFailed', { message: (e as Error).message }) })
  }
}
</script>

<template>
  <div class="task-details">
    <TaskTitleEdit v-if="!titleInPlayer" :task="task" class="details-title" />
    <PlanReadOnlyNotice :project-id="task.projectId" />

    <!-- What kind of task this is, at a glance: its state, its issue, its tags -->
    <div class="badges" data-test="task-tags">
      <span class="status-badge" :class="task.done ? 'is-done' : 'is-open'" data-test="task-status">
        <Check v-if="task.done" :size="13" />
        {{ task.done ? $t('tasks.done') : $t('taskInfo.statusOpen') }}
      </span>
      <IssueBadge v-for="l in issueLinks" :key="l.id" :link="l" />
      <TagPicker
        :model-value="task.tagIds"
        :workspace-id="taskWorkspaceId"
        @update:model-value="onTagsChange"
      />
      <!-- A tracker with no issue on this task yet: offer to link one, the
           title's own when it names one. Once every tracker is linked, the
           badges are what this row says instead — the offer draws nothing,
           rather than being unmounted, so the connection it just made still
           reaches the handler below. -->
      <IssueConnect :task="task" @connected="onIssueConnected" />
    </div>

    <!-- the task's dates sit with its time, near the top -->
    <div class="time-block">
      <TaskTimeField v-if="timed" :ms="todayMs" @edit="editingTime = true" />
      <TaskDueDateField :task="task" />
      <dl class="meta">
        <dt>{{ $t('taskInfo.created') }}</dt>
        <dd data-test="drawer-created">
          {{ formatDate(task.createdAt, settings.dateFormat, settings.locale) }}
        </dd>
      </dl>
    </div>

    <!-- Markdown, rendered until you click into it — the same pipeline issue
         descriptions go through. See MarkdownEditor. No label above it: the
         placeholder already says what goes here, and the field keeps the name
         for screen readers. -->
    <div class="field" data-test="task-description">
      <MarkdownEditor
        v-model="description"
        :label="$t('taskInfo.description')"
        :placeholder="$t('taskInfo.descriptionPlaceholder')"
        @save="saveDescription"
      />
    </div>

    <TaskFieldsSection :task="task" />

    <TaskHistory v-if="timed" :task-id="task.id" :entries="history" @changed="onTimeSaved" />

    <dl class="meta">
      <template v-if="task.done">
        <dt>{{ $t('taskInfo.completed') }}</dt>
        <dd data-test="task-completed">
          {{ formatDate(completedIso, settings.dateFormat, settings.locale) }}
        </dd>
      </template>
      <TaskAgentWork :task-id="task.id" />
    </dl>

    <ChangeHistory
      table="tasks"
      :row-id="task.id"
      :currency="billingCurrency"
      :links="historyLinks"
      :field-values="historyFieldValues"
    />

    <footer class="drawer-foot">
      <span class="id-label">{{ $t('taskInfo.id') }}</span>
      <code class="id-value" data-test="drawer-task-id">{{ task.id }}</code>
      <CopyButton :text="task.id" :label="$t('taskInfo.copyId')" />
      <TaskDeleteButton :task="task" :tracked-ms="trackedMs" @deleted="emit('deleted')" />
    </footer>

    <ConfirmDialog
      v-if="titlePrompt"
      :title="$t('taskInfo.titleMismatch', { name: SOURCE_NAME[titlePrompt.issue.source] })"
      :message="
        $t('taskInfo.titleMismatchDesc', {
          issue: titlePrompt.issue.title,
          task: titlePrompt.current,
        })
      "
      :confirm-label="$t('taskInfo.useIssueTitle')"
      :cancel-label="$t('taskInfo.keepTitle')"
      @confirm="acceptIssueTitle"
      @cancel="titlePrompt = null"
    />

    <EditTimeModal
      v-if="timed && editingTime"
      :task="task"
      :show-history="false"
      @saved="onTimeSaved"
      @close="editingTime = false"
    />
  </div>
</template>

<style scoped>
.task-details {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
/* the click-to-rename box has its own padding and border; pulled out by
   them, the title's text starts on the drawer's edge like everything else */
.details-title {
  margin-inline: calc(-1 * (var(--space-2) + 1px));
  font-weight: 600;
}
.badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
/* The tag chips join this row as pills of their own, so the status, the
   issue, the tags and "Add tag" flow and wrap as one line. Kept in a box of
   their own, they wrapped inside it instead: a narrow column of tags beside
   the status. (The tags to add open in a popup of their own.) */
.badges :deep(.chips) {
  display: contents;
}
.badges :deep(.error) {
  flex: 1 1 100%;
}
/* the link offer is a pill of this row too; its form, its choices and what it
   has to say (a .error, above) take a line each */
.badges :deep(.issue-connect) {
  display: contents;
}
.badges :deep(.issue-id-form),
.badges :deep(.candidates),
.badges :deep(.pull-offer) {
  flex: 1 1 100%;
}
/* clear at-a-glance done/open status */
.status-badge {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  border-radius: 999px;
  font-weight: 600;
}
/* One row, one shape: the status and the issue take the tag chips' box
   (TagPicker's .tag-chip), so every pill in the row is the same height. */
.badges .status-badge,
.badges :deep(.issue-badge) {
  padding: var(--space-1) var(--space-3);
  border: 1px solid transparent;
  font-size: 0.82rem;
  line-height: 1.5;
}
.badges :deep(.issue-badge) {
  border-color: var(--border);
}
.status-badge.is-done {
  background: color-mix(in srgb, var(--success) 18%, var(--surface));
  /* toward the text colour: 4.5:1 on its own tint */
  color: color-mix(in srgb, var(--success) 60%, var(--text));
}
.status-badge.is-open {
  background: var(--surface-hover);
  color: var(--text-muted);
}
/* The task's facts as one table: the labels in a column, the values in
   another. Each field gives up its own box (display: contents), so its label
   and its value become cells here. Rows are one control high, so a plain
   value lines up with the ones you can click. */
.time-block {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  grid-auto-rows: minmax(32px, auto);
  align-items: center;
  gap: var(--space-1) var(--space-4);
}
.time-block > .time-field,
.time-block > .due-field,
.time-block > .meta {
  display: contents;
}
.time-block :deep(.time-control),
.time-block :deep(.due-value) {
  justify-self: start;
}
/* a plain value starts where the text of a clickable one does: after its
   padding and its border */
.time-block > .meta dd {
  padding-inline-start: calc(var(--space-2) + 1px);
}
/* an open task no agent worked on has nothing left in the lower list */
.meta:empty {
  display: none;
}
.meta {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: var(--space-1) var(--space-3);
  margin: 0;
}
.meta dt {
  color: var(--text-muted);
  font-size: 0.85rem;
}
.meta dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.drawer-foot {
  margin-top: auto; /* pin to the bottom of the available space (drawer) */
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.id-label {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}
.id-value {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font);
  font-size: 0.78rem;
  color: var(--text-muted);
}
</style>
