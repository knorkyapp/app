<script setup lang="ts">
import { computed } from 'vue'
import {
  DropdownMenuItemIndicator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuTrigger,
} from 'reka-ui'
import { Ban, Check, Palette } from '@lucide/vue'
import { NOTE_COLORS, noteColor, type Note, type NoteColor } from '@/domain/notes'
import { useNoteLooks } from '@/composables/useNoteLooks'
import { tintOf } from '@/notes/noteTint'
import AppDropdownContent from '@/components/ui/AppDropdownContent.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The colour of a note's card: a menu of swatches, each drawn as the card
// would look in the current theme, and "No colour" first. Arrow keys move
// between them; each says its colour's name to a screen reader.
const props = defineProps<{ note: Note }>()
const { setColor } = useNoteLooks()

const NONE = 'none'
const picked = computed({
  get: () => noteColor(props.note) ?? NONE,
  set: (value: string) => setColor(props.note, value === NONE ? null : (value as NoteColor)),
})
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger as-child>
      <BaseButton
        variant="ghost"
        size="sm"
        icon
        data-test="note-color"
        :title="$t('notes.colorMenu')"
        :aria-label="$t('notes.colorMenu')"
      >
        <Palette :size="16" aria-hidden="true" />
      </BaseButton>
    </DropdownMenuTrigger>
    <AppDropdownContent align="end" :side-offset="4" data-test="note-color-menu">
      <DropdownMenuRadioGroup v-model="picked" class="note-swatches">
        <DropdownMenuRadioItem
          :value="NONE"
          class="note-swatch none"
          :title="$t('notes.noColor')"
          data-test="note-color-none"
        >
          <Ban :size="16" aria-hidden="true" class="none-icon" />
          <span class="note-swatch-name">{{ $t('notes.noColor') }}</span>
          <DropdownMenuItemIndicator class="note-swatch-check">
            <Check :size="14" :stroke-width="3" aria-hidden="true" />
          </DropdownMenuItemIndicator>
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem
          v-for="c in NOTE_COLORS"
          :key="c"
          :value="c"
          class="note-swatch"
          :style="tintOf(c)"
          :title="$t(`notes.colors.${c}`)"
          :data-test="`note-color-${c}`"
        >
          <span class="note-swatch-name">{{ $t(`notes.colors.${c}`) }}</span>
          <DropdownMenuItemIndicator class="note-swatch-check">
            <Check :size="14" :stroke-width="3" aria-hidden="true" />
          </DropdownMenuItemIndicator>
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </AppDropdownContent>
  </DropdownMenuRoot>
</template>

<!-- not scoped: the menu is portalled out of this component -->
<style>
.note-swatches {
  display: grid;
  grid-template-columns: repeat(4, 36px);
  gap: var(--space-2);
  padding: var(--space-1);
}
.note-swatch {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--note-bg, var(--surface));
  border: 2px solid var(--note-edge, var(--border));
  color: var(--text);
  cursor: pointer;
  outline: none;
}
.note-swatch[data-highlighted] {
  box-shadow:
    0 0 0 2px var(--surface),
    0 0 0 4px var(--primary);
}
.note-swatch .none-icon {
  color: var(--text-muted);
}
.note-swatch[data-state='checked'] .none-icon {
  display: none;
}
.note-swatch-check {
  display: inline-flex;
}
/* the name is for screen readers; the title shows it on hover */
.note-swatch-name {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
}
</style>
