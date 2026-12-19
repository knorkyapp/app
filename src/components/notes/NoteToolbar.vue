<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { DropdownMenuItem, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import {
  ArrowLeft,
  Check,
  CircleAlert,
  Ellipsis,
  KeyRound,
  LoaderCircle,
  Lock,
  Trash2,
} from '@lucide/vue'
import AppDropdownContent from '@/components/ui/AppDropdownContent.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The bar above a note: the way back to the notes, and for an open note
// whether it is saved, "Lock now" for an encrypted one, and the rarer actions
// (change the password, delete) behind "…", away from the text. What the
// page puts in the slot (the pin and the colour) is there even while locked.
const props = defineProps<{
  /** The note's text is open: only then can it be saved, locked or deleted. */
  open: boolean
  encrypted: boolean
  saving: boolean
  unsaved: boolean
  saveFailed: boolean
}>()
const emit = defineEmits<{ lock: []; changePassword: []; remove: [] }>()

const route = useRoute()
// an open side panel stays open on the way back
const back = computed(() => {
  const panel = route.query.panel
  return typeof panel === 'string' && panel ? { path: '/notes', query: { panel } } : '/notes'
})

const state = computed(() => {
  if (props.saveFailed || props.unsaved) return { key: 'notes.notSaved', icon: CircleAlert }
  if (props.saving) return { key: 'notes.saving', icon: LoaderCircle }
  return { key: 'common.saved', icon: Check }
})
</script>

<template>
  <div class="note-toolbar">
    <RouterLink :to="back" class="back" data-test="note-back" :aria-label="$t('notes.backToNotes')">
      <ArrowLeft :size="16" aria-hidden="true" />
      <span>{{ $t('notes.title') }}</span>
    </RouterLink>

    <div class="end">
      <!-- what works on a locked note too: its pin and colour -->
      <slot />
      <template v-if="open">
        <span class="state" :class="{ warn: saveFailed || unsaved }">
          <component :is="state.icon" :size="14" aria-hidden="true" />
          <span data-test="note-state">{{ $t(state.key) }}</span>
        </span>
        <BaseButton
          v-if="encrypted"
          variant="ghost"
          size="sm"
          data-test="note-lock"
          @click="emit('lock')"
        >
          <Lock :size="14" aria-hidden="true" />
          {{ $t('notes.lockNow') }}
        </BaseButton>
        <DropdownMenuRoot>
          <DropdownMenuTrigger as-child>
            <BaseButton
              variant="ghost"
              size="sm"
              icon
              data-test="note-more"
              :title="$t('notes.moreActions')"
              :aria-label="$t('notes.moreActions')"
            >
              <Ellipsis :size="16" aria-hidden="true" />
            </BaseButton>
          </DropdownMenuTrigger>
          <AppDropdownContent align="end" :side-offset="4" data-test="note-more-menu">
            <DropdownMenuItem
              v-if="encrypted"
              class="app-menu-item note-menu-item"
              data-test="note-change-password"
              @select="emit('changePassword')"
            >
              <KeyRound :size="16" aria-hidden="true" />
              {{ $t('notes.changePassword') }}
            </DropdownMenuItem>
            <DropdownMenuItem
              class="app-menu-item note-menu-item danger"
              data-test="note-delete"
              @select="emit('remove')"
            >
              <Trash2 :size="16" aria-hidden="true" />
              {{ $t('notes.deleteNote') }}
            </DropdownMenuItem>
          </AppDropdownContent>
        </DropdownMenuRoot>
      </template>
    </div>
  </div>
  <!-- always there, so a screen reader hears it appear -->
  <p class="hint" role="status" data-test="note-save-hint">
    <template v-if="open && saveFailed">{{ $t('notes.retryHint') }}</template>
  </p>
</template>

<style scoped>
.note-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 32px;
}
.back {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 32px;
  padding: 0 var(--space-2) 0 var(--space-1);
  margin-left: calc(-1 * var(--space-1));
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  font-size: 0.875rem;
  text-decoration: none;
}
.back:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.end {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
}
.state {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  margin-right: var(--space-1);
  font-size: 0.8rem;
  color: var(--text-muted);
}
.state.warn {
  color: var(--text);
}
/* on a narrow phone the pin, the colour, the save state, "Lock now" and "…"
   share one row: the save state keeps its icon, its word is read out only */
@media (max-width: 420px) {
  .state [data-test='note-state'] {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }
}
.hint {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}
.hint:empty {
  display: none;
}
</style>

<style>
/* Both classes, so it wins over the plain .app-menu-item whatever order the
   two stylesheets load in. */
.app-menu-item.note-menu-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.app-menu-item.note-menu-item.danger {
  color: var(--danger);
}
</style>
