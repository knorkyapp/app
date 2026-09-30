<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Pencil } from '@lucide/vue'
import type { Task, TimeEntry } from '@/domain/types'
import { formatDate } from '@/utils/datetime'
import { useFormat } from '@/composables/useFormat'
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
import { refreshAfterTimeEdit } from '@/composables/refreshAfterTimeEdit'
import { autoGrow, isCommitEnter, vFocusEnd } from '@/utils/textarea'

const props = defineProps<{ task: Task }>()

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
const fmt = useFormat()
const description = ref(props.task.notes)
const title = ref(props.task.title)
const history = ref<TimeEntry[]>([])
const issueLink = computed(() => taskLinks.linkFor(props.task.id))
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

// total tracked time on this task (sum of its entries) — shown for done tasks
const totalTrackedMs = computed(() => history.value.reduce((sum, e) => sum + e.durationMs, 0))

// "Time tracked: 2h 30m" — the visible text is only the duration, and the field
// label above it is not programmatically tied to the control
const totalLabel = computed(
  () => `${t('taskInfo.timeTracked')}: ${fmt.duration(totalTrackedMs.value)}`,
)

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

// click-to-edit title: plain text until clicked, then an auto-growing textarea
const editingTitle = ref(false)
function onTitleInput(e: Event) {
  autoGrow(e.target as HTMLTextAreaElement)
}
function beginEditTitle() {
  title.value = props.task.title
  editingTitle.value = true
}
function cancelTitle() {
  editingTitle.value = false
}

async function loadHistory(taskId: string) {
  const repo = await getRepository()
  history.value = await repo.listEntriesByTask(taskId)
}

watch(
  () => props.task.id,
  (id) => {
    description.value = props.task.notes
    title.value = props.task.title
    editingTitle.value = false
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

// Enter saves; Shift+Enter breaks the line
function onTitleKeydown(e: KeyboardEvent) {
  if (!isCommitEnter(e)) return
  e.preventDefault()
  void saveTitle()
}

async function saveTitle() {
  if (!editingTitle.value) return
  editingTitle.value = false
  const next = title.value.trim()
  if (!next || next === props.task.title) return // empty/unchanged → discard the edit
  await tasks.update({ ...props.task, title: next }, props.task)
}

// Tags go through the same update path as the title/description above:
// the picker is controlled (it only ever emits a fresh array) and this is
// the one place that writes it back, wholesale, onto the task.
async function onTagsChange(tagIds: string[]) {
  try {
    await tasks.update({ ...props.task, tagIds }, props.task)
  } catch (e) {
    toasts.show({ message: t('taskInfo.tagsFailed', { message: (e as Error).message }) })
  }
}
</script>

<template>
  <div class="task-details">
    <div class="drawer-title-line">
      <textarea
        v-if="editingTitle"
        v-model="title"
        v-focus-end
        rows="1"
        class="drawer-title"
        data-test="drawer-title"
        :aria-label="$t('taskInfo.title')"
        @input="onTitleInput"
        @blur="saveTitle"
        @keydown="onTitleKeydown"
        @keyup.escape="cancelTitle"
      ></textarea>
      <span
        v-else
        class="drawer-title-text"
        data-test="drawer-title"
        :title="$t('tasks.clickToRename')"
        @click="beginEditTitle"
        >{{ task.title }}</span
      >
    </div>

    <span class="status-badge" :class="task.done ? 'is-done' : 'is-open'" data-test="task-status">
      <Check v-if="task.done" :size="13" />
      {{ task.done ? $t('tasks.done') : $t('taskInfo.statusOpen') }}
    </span>
    <IssueBadge v-if="issueLink" :link="issueLink" class="link-badge" />
    <!-- Not yet linked, but the title names an issue: offer to find it. Once
         linked, the badge above is what this space says instead — the offer
         draws nothing, rather than being unmounted, so the connection it just
         made still reaches the handler below. -->
    <IssueConnect :task="task" @connected="onIssueConnected" />

    <!-- The headline number of a time tracker, and the way to correct it. It
         follows the title above it rather than the description field below:
         click-to-edit here is plain text that lifts on hover, not a box you
         press. The standing pencil is what keeps it discoverable without
         dressing the value up as a button. -->
    <div class="field time-field">
      <span class="lbl">{{ $t('taskInfo.timeTracked') }}</span>
      <button
        type="button"
        class="time-control"
        data-test="task-total"
        :title="$t('tasks.editTime')"
        :aria-label="totalLabel"
        @click="editingTime = true"
      >
        <span class="time-value">{{ fmt.duration(totalTrackedMs) }}</span>
        <Pencil class="time-pencil" :size="14" />
      </button>
    </div>

    <dl class="meta">
      <dt>{{ $t('taskInfo.created') }}</dt>
      <dd data-test="drawer-created">{{ formatDate(task.createdAt, settings.dateFormat) }}</dd>
      <template v-if="task.done">
        <dt>{{ $t('taskInfo.completed') }}</dt>
        <dd data-test="task-completed">{{ formatDate(completedIso, settings.dateFormat) }}</dd>
      </template>
    </dl>

    <!-- Markdown, rendered until you click into it — the same pipeline issue
         descriptions go through, so a description reads as what it says rather
         than as a box waiting for input. See MarkdownEditor. -->
    <div class="field" data-test="task-description">
      <span class="lbl">{{ $t('taskInfo.description') }}</span>
      <MarkdownEditor
        v-model="description"
        :label="$t('taskInfo.description')"
        :placeholder="$t('taskInfo.descriptionPlaceholder')"
        @save="saveDescription"
      />
    </div>

    <div class="field" data-test="task-tags">
      <span class="lbl">{{ $t('tags.title') }}</span>
      <TagPicker
        :model-value="task.tagIds"
        :workspace-id="taskWorkspaceId"
        @update:model-value="onTagsChange"
      />
    </div>

    <TaskHistory :entries="history" @changed="onTimeSaved" />

    <ChangeHistory table="tasks" :row-id="task.id" :currency="billingCurrency" />

    <footer class="drawer-foot">
      <span class="id-label">{{ $t('taskInfo.id') }}</span>
      <code class="id-value" data-test="drawer-task-id">{{ task.id }}</code>
      <CopyButton :text="task.id" :label="$t('taskInfo.copyId')" />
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
      v-if="editingTime"
      :task="task"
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
.drawer-title-line {
  min-width: 0;
}
/* text span and editor share the same box model so click-to-edit doesn't shift */
.drawer-title-text {
  display: block;
  font-weight: 600;
  line-height: 1.35;
  color: var(--text);
  padding: var(--space-2);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: text;
  overflow-wrap: anywhere;
  white-space: pre-wrap; /* a title's own line breaks are shown as such */
}
.drawer-title-text:hover {
  background: var(--surface-hover);
}
.drawer-title {
  width: 100%;
  font: inherit;
  font-weight: 600;
  line-height: 1.35;
  color: var(--text);
  padding: var(--space-2);
  border: 1px solid var(--primary);
  border-radius: var(--radius-sm);
  background: var(--surface);
  resize: none;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.drawer-title:focus {
  outline: none;
}
/* clear at-a-glance done/open status */
.status-badge {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 2px var(--space-2);
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 600;
}
.status-badge.is-done {
  background: color-mix(in srgb, var(--success) 18%, var(--surface));
  color: var(--success);
}
.status-badge.is-open {
  background: var(--surface-hover);
  color: var(--text-muted);
}
/* the details column stretches its children; the badge should hug its content */
.link-badge {
  align-self: flex-start;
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
/* hugs its content: a full-width box would read as a text input to type into */
.time-field {
  align-items: flex-start;
}
/* Same shape as the click-to-rename title: transparent border and no fill at
   rest, so it is a value rather than a control; both states share the box model
   so nothing shifts when the tint arrives. */
.time-control {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
  transition:
    border-color 0.12s ease,
    background 0.12s ease;
}
.time-control:hover {
  border-color: var(--border);
  background: var(--surface-hover);
  filter: none;
}
.time-value {
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
/* the pencil stands rather than waiting for a hover — without a box to signal
   it, this is the only thing saying the number can be changed */
.time-pencil {
  flex: none;
  color: var(--text-muted);
}
.time-control:hover .time-pencil {
  color: var(--text);
}
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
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
