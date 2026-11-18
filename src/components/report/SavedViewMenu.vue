<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Bookmark, ChevronDown } from '@lucide/vue'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import { useSavedViewsStore } from '@/stores/savedViews'
import { useViewStore } from '@/stores/view'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useToastsStore } from '@/stores/toasts'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import AppPopoverContent from '@/components/ui/AppPopoverContent.vue'
import { useActiveSavedView } from '@/composables/useActiveSavedView'
import type { EntryQuery, GroupDimension, ReportMode, SavedView } from '@/domain/types'
import SavedViewRow from './SavedViewRow.vue'
import SavedViewSave from './SavedViewSave.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// Controlled, like every other report control: this menu never holds an
// applied view in its own state. It only proposes one via `apply`, and the
// page (index.vue) writes it straight into the URL — that's what keeps an
// applied view shareable and bookmarkable.
//
// A popup (Reka Popover), not a menu: it holds fields. Escape and a press
// outside close it and the focus goes back to the trigger; Escape in a rename
// leaves the rename first. It is a switcher, not a panel: the report renders
// in the side panel too, where every row of space belongs to the numbers.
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

const open = ref(false)
const saveForm = ref<InstanceType<typeof SavedViewSave> | null>(null)
const menu = ref<HTMLElement | null>(null)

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
// Reka names the popup after its trigger: the trigger's name says what it is,
// not only which view is applied ("Saved views: August retainer").
const triggerName = computed(() =>
  activeView.value
    ? t('report.views.namedTrigger', { name: activeView.value.name })
    : t('report.views.title'),
)

function setOpen(next: boolean) {
  open.value = next
  renamingId.value = null
}

// The one thing you cannot already do from the closed trigger is name a new
// view, so opening puts the caret there rather than making it the last stop
// of a tab walk past every existing row.
function focusName(event: Event) {
  event.preventDefault()
  saveForm.value?.focus()
}

// The store sets `error` and re-throws on a repository failure; left uncaught
// that is a silent no-op from the user's point of view (an unhandled rejection,
// no feedback). These writes stay unawaited so the store call happens in the
// same tick as the click, and failures are surfaced via `.catch` instead.
function reportFailure(key: string, e: unknown) {
  toasts.show({ message: t(key, { error: (e as Error).message }) })
}

function save(name: string) {
  const workspaceId = currentWorkspaceId()
  if (!workspaceId) {
    toasts.show({ message: t('report.views.noWorkspace') })
    return
  }
  savedViews
    .create({
      workspaceId,
      name,
      query: props.query,
      groupBy: props.dimensions,
      // Saved so the view can be opened from outside the report — the sidebar
      // has no mode of its own to fall back on.
      mode: props.mode,
    })
    .catch((e) => reportFailure('report.views.saveFailed', e))
  saveForm.value?.clear()
}

function apply(savedView: SavedView) {
  emit('apply', savedView)
  setOpen(false)
}

// One row is renamed at a time.
const renamingId = ref<string | null>(null)

function rename(savedView: SavedView, name: string) {
  savedViews
    .update({ ...savedView, name }, savedView)
    .catch((e) => reportFailure('report.views.renameFailed', e))
  renamingId.value = null
}

// Delete asks first. The menu stays open behind the question, and a press in
// the question does not count as one outside the menu.
const pendingDelete = ref<SavedView | null>(null)

/** Closes the question and puts the focus back in the menu: on the delete
 *  button that asked, or, its row gone, on the new view's name. The question
 *  would give it to the menu's trigger, outside the menu that stays open. */
async function answered(deleted: boolean): Promise<void> {
  const asked = pendingDelete.value
  pendingDelete.value = null
  if (asked && deleted) {
    savedViews.remove(asked.id).catch((e) => reportFailure('report.views.deleteFailed', e))
  }
  await nextTick()
  // after the question's own focus return, which waits a tick
  setTimeout(() => {
    const button = asked && !deleted ? deleteButtonOf(asked.id) : null
    if (button) button.focus()
    else saveForm.value?.focus()
  }, 0)
}

function deleteButtonOf(id: string): HTMLElement | null {
  return (
    menu.value?.querySelector<HTMLElement>(
      `[data-view-id="${CSS.escape(id)}"] [data-test="view-delete"]`,
    ) ?? null
  )
}

function keepOpenWhileAsking(event: Event) {
  if (pendingDelete.value) event.preventDefault()
}
</script>

<template>
  <PopoverRoot :open="open" @update:open="setOpen">
    <PopoverTrigger as-child>
      <BaseButton
        variant="plain"
        class="trigger"
        :class="{ applied: activeView, open }"
        data-test="views-toggle"
        :aria-label="triggerName"
        :title="$t('report.views.title')"
      >
        <Bookmark :size="14" class="trigger-icon" aria-hidden="true" />
        <span class="trigger-label">{{ triggerLabel }}</span>
        <ChevronDown :size="14" class="caret" aria-hidden="true" />
      </BaseButton>
    </PopoverTrigger>

    <AppPopoverContent
      data-test="views-dropdown"
      @open-auto-focus="focusName"
      @interact-outside="keepOpenWhileAsking"
      @focus-outside="keepOpenWhileAsking"
    >
      <div ref="menu" class="menu">
        <p class="menu-label">{{ $t('report.views.title') }}</p>
        <ul v-if="views.length" class="view-list">
          <SavedViewRow
            v-for="v in views"
            :key="v.id"
            :view="v"
            :active="activeView?.id === v.id"
            :renaming="renamingId === v.id"
            @apply="apply(v)"
            @start-rename="renamingId = v.id"
            @rename="rename(v, $event)"
            @cancel-rename="renamingId = null"
            @delete="pendingDelete = v"
          />
        </ul>
        <p v-else class="empty" data-test="views-empty">{{ $t('report.views.empty') }}</p>
        <SavedViewSave ref="saveForm" @save="save" />
      </div>
    </AppPopoverContent>

    <ConfirmDialog
      v-if="pendingDelete"
      :title="$t('report.views.delete')"
      :message="$t('report.views.deleteConfirm')"
      :confirm-label="$t('report.views.delete')"
      @confirm="answered(true)"
      @cancel="answered(false)"
    />
  </PopoverRoot>
</template>

<style scoped>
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

/* As wide as it needs up to 380px, and never past the screen: the report also
   shows in the ~280px side panel. */
.menu {
  width: min(380px, calc(100vw - 16px));
  max-height: var(--reka-popover-content-available-height);
  overflow-y: auto;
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
</style>
