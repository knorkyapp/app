<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsSearch } from '@/composables/useSettingsSearch'

const props = withDefaults(
  defineProps<{
    /** Must match a SettingEntry id in src/settings/entries.ts. */
    id: string
    labelKey: string
    descKey?: string
    /** 'div' for rows whose control is a button — a <label> must not wrap one. */
    as?: 'label' | 'div'
    /**
     * Every control sits under its label and helper text, except a switch
     * (a checkbox), which sits right of the label. 'stacked' also stretches
     * the control to the row's full width, for a text field that needs room.
     */
    layout?: 'row' | 'stacked'
  }>(),
  { as: 'label', descKey: undefined, layout: 'row' },
)

const { results, active } = useSettingsSearch()
const hit = computed(() => active.value && results.value.entries.has(props.id))
</script>

<template>
  <component
    :is="as"
    class="setting-row"
    :class="[layout, { hit }]"
    :data-setting="id"
    data-test="setting-row"
  >
    <span class="setting-label">{{ $t(labelKey) }}</span>
    <!-- what the setting is, what it does, then the control that changes it -->
    <p v-if="descKey" class="muted setting-desc" data-test="setting-desc">{{ $t(descKey) }}</p>
    <span class="setting-control"><slot /></span>
  </component>
</template>

<style scoped>
/* A row spans the detail pane (at most about 760 px wide, src/pages/settings.vue)
   and starts at the heading's left edge: the label, its helper text, then the
   control, each on a line of its own. Rows that follow each other get a
   hairline between them; the section's own gap is the space above the line,
   the row's top padding the space below it. */
.setting-row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
  padding: 0;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
}
.setting-row + .setting-row {
  padding-top: var(--space-3);
  border-top-color: var(--border);
  border-radius: 0;
}
.setting-label {
  min-width: 0;
  font-weight: 500;
}
.setting-desc {
  margin: 0;
  font-size: 0.82rem;
}
.setting-control {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  max-width: 100%;
  margin-top: var(--space-1);
}
/* A row's button is one setting's action, not the page's: smaller than the
   app's default button. */
.setting-control > :deep(button) {
  padding: var(--space-1) var(--space-3);
  font-size: 0.875rem;
}
.setting-control > :deep(select) {
  max-width: 100%;
}
/* A switch sits right of its label, the helper text under both. */
.setting-row:has(.setting-control input[type='checkbox']) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    'label control'
    'desc desc';
  align-items: center;
  column-gap: var(--space-4);
}
.setting-row:has(.setting-control input[type='checkbox']) .setting-label {
  grid-area: label;
}
.setting-row:has(.setting-control input[type='checkbox']) .setting-desc {
  grid-area: desc;
}
.setting-row:has(.setting-control input[type='checkbox']) .setting-control {
  grid-area: control;
  margin-top: 0;
}
/* Stacked: a text field fills the row; a token field has nothing to gain
   from being short. */
.setting-row.stacked {
  align-items: stretch;
}
.stacked .setting-control > :deep(input) {
  flex: 1 1 auto;
  min-width: 0;
}
/* search hit: soft persistent tint plus a one-shot flash on arrival, inset
   from the row's edges so the tint has room around the text */
.setting-row.hit {
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--primary-soft);
  border-color: color-mix(in srgb, var(--primary) 35%, transparent);
  animation: setting-flash 1s ease-out;
}
@keyframes setting-flash {
  from {
    background: color-mix(in srgb, var(--primary) 32%, transparent);
  }
}
@media (prefers-reduced-motion: reduce) {
  .setting-row.hit {
    animation: none;
  }
}
</style>
