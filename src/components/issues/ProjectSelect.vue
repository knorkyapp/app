<script setup lang="ts">
import { computed, useId } from 'vue'
import { ChevronDown } from '@lucide/vue'
import {
  ComboboxAnchor,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxPortal,
  ComboboxRoot,
  ComboboxTrigger,
  ComboboxViewport,
} from 'reka-ui'
import { POPOVER_LAYER } from '@/components/ui/layers'
import type { Project } from '@/domain/types'

// Where a new task will land. Shown wherever the panel can create one — the
// list and the detail view — so the destination is never implicit.
//
// A combobox (Reka), not a native list: with many projects, typing part of a
// name finds one faster than scrolling. The field shows the chosen project;
// typing filters the list, the arrow keys move through it, Enter picks and
// Escape closes it without a change. The list floats over the page like a
// popup (POPOVER_LAYER) and stays on the screen.
const props = defineProps<{ projects: Project[] }>()
const projectId = defineModel<string>({ required: true })

/** Room kept between the list and the screen's edge. */
const EDGE = 8

const inputId = useId()
const names = computed(() => new Map(props.projects.map((p) => [p.id, p.name])))

function nameOf(id: unknown): string {
  return typeof id === 'string' ? (names.value.get(id) ?? '') : ''
}
</script>

<template>
  <ComboboxRoot v-model="projectId" class="field" open-on-click>
    <label class="lbl" :for="inputId">{{ $t('issues.project') }}</label>
    <ComboboxAnchor class="box">
      <ComboboxInput
        :id="inputId"
        class="input"
        name="issue-project"
        :display-value="nameOf"
        data-test="issue-project"
      />
      <ComboboxTrigger
        class="toggle"
        :aria-label="$t('issues.showProjects')"
        data-test="issue-project-toggle"
      >
        <ChevronDown :size="16" aria-hidden="true" />
      </ComboboxTrigger>
    </ComboboxAnchor>
    <ComboboxPortal>
      <ComboboxContent
        position="popper"
        side="bottom"
        align="start"
        :side-offset="4"
        :collision-padding="EDGE"
        class="project-list"
        :style="{ zIndex: POPOVER_LAYER }"
        data-test="issue-project-list"
      >
        <ComboboxViewport>
          <ComboboxEmpty class="project-empty" data-test="issue-project-empty">
            {{ projects.length ? $t('issues.noProjectMatch') : $t('issues.noProjects') }}
          </ComboboxEmpty>
          <ComboboxItem
            v-for="p in projects"
            :key="p.id"
            :value="p.id"
            :text-value="p.name"
            class="project-option"
            data-test="issue-project-option"
          >
            {{ p.name }}
          </ComboboxItem>
        </ComboboxViewport>
      </ComboboxContent>
    </ComboboxPortal>
  </ComboboxRoot>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
/* Drawn like the native field it replaces: one box, the toggle inside it. */
.box {
  display: flex;
  align-items: center;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
}
.box:focus-within {
  outline: 2px solid var(--primary-soft);
  border-color: var(--primary);
}
.input {
  flex: 1 1 auto;
  min-width: 0;
  border: none;
  background: transparent;
}
.input:focus {
  outline: none;
}
.toggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: stretch;
  min-width: 32px;
  padding: 0 var(--space-1);
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

@media (max-width: 640px) {
  /* a thumb's width, so the list opens at the first press */
  .toggle {
    min-width: 44px;
  }
}
</style>

<!-- Not scoped: the list is portalled out of this component's markup. -->
<style>
.project-list {
  min-width: var(--reka-combobox-trigger-width);
  max-width: calc(100vw - 16px);
  max-height: min(320px, var(--reka-combobox-content-available-height));
  overflow-y: auto;
  padding: var(--space-1);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  box-shadow: 0 8px 24px rgba(20, 30, 50, 0.18);
  color: var(--text);
}
.project-option {
  outline: none;
  user-select: none;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  cursor: pointer;
  overflow-wrap: anywhere;
}
.project-option[data-highlighted] {
  background: var(--surface-hover);
}
.project-option[data-state='checked'] {
  font-weight: 600;
}
.project-empty {
  padding: var(--space-2) var(--space-3);
  color: var(--text-muted);
  font-size: 0.9rem;
}
@media (max-width: 640px) {
  .project-option {
    min-height: 44px;
    display: flex;
    align-items: center;
  }
}
</style>
