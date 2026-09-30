<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Bookmark, Check, ChevronDown, Pencil, Plus, Trash2, X } from '@lucide/vue'
import { useSavedViewsStore } from '@/stores/savedViews'
import { useViewStore } from '@/stores/view'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useToastsStore } from '@/stores/toasts'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useActiveSavedView } from '@/composables/useActiveSavedView'
import type { EntryQuery, GroupDimension, ReportMode, SavedView } from '@/domain/types'

// Controlled, like every other report control: this menu never holds an
// applied view in its own state. It only proposes one via `apply`, and the
// page (index.vue) writes it straight into the URL — that's what keeps an
// applied view shareable and bookmarkable.
const props = defineProps<{
  query: EntryQuery
  dimensions: GroupDimension[]
  mode: ReportMode
}>()
const emit = defineEmits<{ apply: [SavedView] }>()

const savedViews = useSavedViewsStore()
const view = useViewStore()
const workspaces = useWorkspacesStore()
const toasts = useToastsStore()
const { t } = useI18n()

const newName = ref('')
const open = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)

// The report page isn't scoped to a single workspace (its filters can span
// several), but a saved view needs exactly one, so this falls back to the
// sidebar selection, then the first known workspace. The host page has loaded
// the workspaces store before this menu is interactive, so this stays
// synchronous: `ensureDefault()` would take several hops and make `save` fire
// its repository write after the click has already returned.
function currentWorkspaceId(): string {
  return view.selectedWorkspaceId ?? workspaces.allItems[0]?.id ?? ''
}

// Views hang under a workspace everywhere they're shown (here and in the
// sidebar), so this list follows the same rule instead of pooling every
// workspace's views into one menu. With no resolvable workspace there is
// nothing to scope by, and showing everything beats showing nothing.
const views = computed<SavedView[]>(() => {
  const workspaceId = currentWorkspaceId()
  return workspaceId ? savedViews.forWorkspace(workspaceId) : savedViews.items
})

const activeView = useActiveSavedView(
  () => ({ query: props.query, dimensions: props.dimensions, mode: props.mode }),
  views,
)
const triggerLabel = computed(() => activeView.value?.name ?? t('report.views.title'))

async function toggle() {
  open.value = !open.value
  cancelRename()
  // The one thing you cannot already do from the closed trigger is name a new
  // view, so opening puts the caret there rather than making it the last stop
  // of a tab walk past every existing row.
  if (open.value) {
    await nextTick()
    nameInput.value?.focus()
  }
}
function close() {
  open.value = false
  cancelRename()
}

// The store sets `error` and re-throws on a repository failure; left uncaught
// that is a silent no-op from the user's point of view (an unhandled rejection,
// no feedback). These writes stay unawaited so the store call happens in the
// same tick as the click, and failures are surfaced via `.catch` instead.
function reportFailure(key: string, e: unknown) {
  toasts.show({ message: t(key, { error: (e as Error).message }) })
}

const canSave = computed(() => newName.value.trim().length > 0)

function onSave(source: { query: EntryQuery; dimensions: GroupDimension[]; mode: ReportMode }) {
  const name = newName.value.trim()
  if (!name) return
  const workspaceId = currentWorkspaceId()
  if (!workspaceId) {
    toasts.show({ message: t('report.views.noWorkspace') })
    return
  }
  savedViews
    .create({
      workspaceId,
      name,
      query: source.query,
      groupBy: source.dimensions,
      // Saved so the view can be opened from outside the report — the sidebar
      // has no mode of its own to fall back on.
      mode: source.mode,
    })
    .catch((e) => reportFailure('report.views.saveFailed', e))
  newName.value = ''
}

function onApply(savedView: SavedView) {
  emit('apply', savedView)
  close()
}

// ---- rename: inline, one row editable at a time ----

const renamingId = ref<string | null>(null)
const renameDraft = ref('')
function startRename(savedView: SavedView) {
  renamingId.value = savedView.id
  renameDraft.value = savedView.name
}

/**
 * A function ref, not a named one: the input lives inside the `v-for`, where a
 * named ref is collected into an array whose order Vue does not guarantee.
 * Only one row is ever in rename mode, so acting on mount is both simpler and
 * exactly right: the field opens with the current name selected, ready to type over.
 */
function focusRenameInput(el: Element | { $el?: unknown } | null) {
  if (el instanceof HTMLInputElement) el.select()
}
function cancelRename() {
  renamingId.value = null
  renameDraft.value = ''
}
function confirmRename(savedView: SavedView) {
  const name = renameDraft.value.trim()
  if (name && name !== savedView.name) {
    savedViews
      .update({ ...savedView, name }, savedView)
      .catch((e) => reportFailure('report.views.renameFailed', e))
  }
  cancelRename()
}

// ---- delete: behind the shared confirm dialog ----

const pendingDelete = ref<SavedView | null>(null)

function askDelete(savedView: SavedView) {
  pendingDelete.value = savedView
}
function cancelDelete() {
  pendingDelete.value = null
}
function confirmDelete() {
  if (!pendingDelete.value) return
  savedViews
    .remove(pendingDelete.value.id)
    .catch((e) => reportFailure('report.views.deleteFailed', e))
  pendingDelete.value = null
}

// Escape closes the menu — but only once the confirmation on top of it is gone,
// so one keypress never dismisses two layers at once.
function onEscape() {
  if (pendingDelete.value) cancelDelete()
  else if (renamingId.value) cancelRename()
  else close()
}
</script>

<template>
  <div class="saved-views" @keydown.escape.stop="onEscape">
    <!-- A switcher, not a panel: the report renders inside the side panel too,
         where every row of vertical space belongs to the numbers. The list and
         its management live behind the trigger.

         The comment sits inside the root on purpose — a comment beside it makes
         this a fragment, which drops attribute fallthrough and moves the
         component's `element` off the div carrying the Escape handler. -->
    <button
      type="button"
      class="trigger"
      :class="{ applied: activeView, open }"
      data-test="views-toggle"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :title="$t('report.views.title')"
      @click="toggle"
    >
      <Bookmark :size="14" class="trigger-icon" aria-hidden="true" />
      <span class="trigger-label">{{ triggerLabel }}</span>
      <ChevronDown :size="14" class="caret" aria-hidden="true" />
    </button>

    <!-- Stands down while the confirmation is up. The dialog's own scrim is
         the one that should catch a stray click then, and belt-and-braces with
         its z-index: a click landing here instead of on the dialog would close
         the menu and swallow the press, and deleting would take two clicks. -->
    <div v-if="open && !pendingDelete" class="backdrop" data-test="views-backdrop" @click="close" />

    <div
      v-if="open"
      class="menu"
      role="dialog"
      :aria-label="$t('report.views.title')"
      data-test="views-dropdown"
    >
      <!-- Section 1: pick one -->
      <p class="menu-label">{{ $t('report.views.title') }}</p>

      <ul v-if="views.length" class="view-list">
        <li v-for="v in views" :key="v.id">
          <div v-if="renamingId === v.id" class="row renaming">
            <input
              :ref="focusRenameInput"
              v-model="renameDraft"
              type="text"
              class="row-input"
              data-test="view-rename-input"
              :aria-label="$t('report.views.rename')"
              @keyup.enter="confirmRename(v)"
            />
            <button
              type="button"
              class="row-action confirm"
              data-test="view-rename-save"
              :title="$t('common.save')"
              :aria-label="$t('common.save')"
              @click="confirmRename(v)"
            >
              <Check :size="14" />
            </button>
            <button
              type="button"
              class="row-action"
              data-test="view-rename-cancel"
              :title="$t('common.cancel')"
              :aria-label="$t('common.cancel')"
              @click="cancelRename"
            >
              <X :size="14" />
            </button>
          </div>

          <div v-else class="row" :class="{ active: activeView?.id === v.id }">
            <button type="button" class="row-name" data-test="saved-view" @click="onApply(v)">
              <Check v-if="activeView?.id === v.id" :size="13" class="tick" aria-hidden="true" />
              <span class="row-text">{{ v.name }}</span>
            </button>
            <button
              type="button"
              class="row-action"
              data-test="view-rename-start"
              :title="$t('report.views.rename')"
              :aria-label="$t('report.views.rename')"
              @click="startRename(v)"
            >
              <Pencil :size="14" />
            </button>
            <button
              type="button"
              class="row-action danger"
              data-test="view-delete"
              :title="$t('report.views.delete')"
              :aria-label="$t('report.views.delete')"
              @click="askDelete(v)"
            >
              <Trash2 :size="14" />
            </button>
          </div>
        </li>
      </ul>
      <p v-else class="empty" data-test="views-empty">{{ $t('report.views.empty') }}</p>

      <!-- Section 2: keep the one on screen. Separated because it acts on the
           report, not on any row above it. -->
      <div class="save-section">
        <p class="menu-label">{{ $t('report.views.save') }}</p>
        <div class="save-row">
          <input
            ref="nameInput"
            v-model="newName"
            type="text"
            class="row-input"
            data-test="view-name"
            :aria-label="$t('report.views.save')"
            :placeholder="$t('report.views.namePlaceholder')"
            @keyup.enter="onSave({ query, dimensions, mode })"
          />
          <button
            type="button"
            class="save-btn"
            :disabled="!canSave"
            data-test="view-save"
            :title="$t('report.views.saveAs')"
            @click="onSave({ query, dimensions, mode })"
          >
            <Plus :size="14" aria-hidden="true" />
            {{ $t('report.views.saveAs') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Outside the menu on purpose: the confirmation must not vanish with
         it, and it is a modal in its own right. -->
    <ConfirmDialog
      v-if="pendingDelete"
      :title="$t('report.views.delete')"
      :message="$t('report.views.deleteConfirm')"
      :confirm-label="$t('report.views.delete')"
      @confirm="confirmDelete"
      @cancel="cancelDelete"
    />
  </div>
</template>

<style scoped>
/* Full-width anchor with a shrink-to-fit trigger inside it: the menu is sized
   against the report, not against the pill, so it can never reach past the
   right edge of the side panel — which is only ~280px wide and clips. */
.saved-views {
  position: relative;
}

/* ---- trigger ---- */

.trigger {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  max-width: 280px;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text-muted);
  font-weight: 500;
}
.trigger:hover,
.trigger.open {
  filter: none;
  background: var(--surface-hover);
  color: var(--text);
}
/* Named view = the report is "on" something; the tinted state says so without
   a second badge. */
.trigger.applied {
  border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
  background: var(--primary-soft);
  color: var(--primary);
  font-weight: 600;
}
.trigger-icon {
  flex: none;
}
.trigger-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.caret {
  flex: none;
  opacity: 0.7;
  transition: transform 0.15s ease;
}
.trigger.open .caret {
  transform: rotate(180deg);
}

/* ---- menu ---- */

.backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
}
.menu {
  position: absolute;
  top: calc(100% + var(--space-1));
  left: 0;
  z-index: 91;
  width: 100%;
  max-width: 380px;
  padding: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: 0 10px 28px rgba(20, 30, 50, 0.16);
}
.menu-label {
  margin: 0;
  padding: var(--space-1) var(--space-2);
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-muted);
}
.view-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
  /* long lists scroll instead of growing past the window; ~7 rows before it does */
  max-height: 240px;
  overflow-y: auto;
}
.empty {
  margin: 0;
  padding: var(--space-2);
  font-size: 0.85rem;
  color: var(--text-muted);
}

/* ---- one view ---- */

/* The row owns the highlight and the hover; the buttons inside are transparent
   so hovering anywhere on the row reads as one target, the way the sidebar's
   client rows do. */
.row {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding-right: var(--space-1);
  border-radius: var(--radius-sm);
  color: var(--text);
}
.row:hover {
  background: var(--surface-hover);
}
.row.active {
  color: var(--primary);
}
.row-name {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-2);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  font-weight: 500;
  text-align: left;
}
.row-name:hover {
  filter: none;
}
.row.active .row-name {
  font-weight: 600;
}
.tick {
  flex: none;
}
.row-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 24px boxes: small enough to sit inside a list row, large enough to hit. They
   stay dim until the row is hovered or one of them has focus, so a list of ten
   views doesn't read as a wall of icons. */
.row-action {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  opacity: 0;
  transition:
    opacity 0.12s ease,
    background 0.12s ease,
    color 0.12s ease;
}
.row:hover .row-action,
.row:focus-within .row-action,
.renaming .row-action {
  opacity: 1;
}
.row-action:hover {
  filter: none;
  background: var(--surface);
  color: var(--text);
}
.row-action:focus-visible {
  opacity: 1;
}
.row-action.danger:hover {
  background: color-mix(in srgb, var(--danger) 14%, transparent);
  color: var(--danger);
}
.row-action.confirm:hover {
  background: color-mix(in srgb, var(--primary) 14%, transparent);
  color: var(--primary);
}
.row.renaming {
  gap: var(--space-1);
  padding: var(--space-1);
}
.row-input {
  flex: 1 1 auto;
  min-width: 0;
  padding: var(--space-1) var(--space-2);
  font-size: 0.9rem;
}

/* ---- save the current report ---- */

.save-section {
  margin-top: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--border);
}
.save-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-1) var(--space-1);
}
.save-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  font-size: 0.85rem;
}
.save-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
  filter: none;
}
</style>
