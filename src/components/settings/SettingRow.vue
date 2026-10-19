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
     * 'row' pairs a short label with a small control on the right, which is
     * right for a toggle or a select. 'stacked' puts the control under the
     * label at full width, for fields that need the room — a text input pushed
     * to the far right of a wide pane reads as unrelated to its own label.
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
    <span class="setting-control"><slot /></span>
    <!-- Below the control it explains, which is where helper text is looked for
         once a field has been filled in wrongly. -->
    <p v-if="descKey" class="muted setting-desc" data-test="setting-desc">{{ $t(descKey) }}</p>
  </component>
</template>

<style scoped>
.setting-row {
  display: grid;
  /* capped so the control stays near its label instead of drifting to the far
     edge of a wide detail pane */
  max-width: 620px;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
}
.setting-label {
  min-width: 0;
}
.setting-control {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  justify-self: end;
}
.setting-desc {
  grid-column: 1 / -1;
  margin: 0;
  font-size: 0.82rem;
}
/* Stacked: label, control, helper — one column, each part directly under what
   it belongs to. The padding drops to nothing horizontally so the field lines
   up with the rest of its section rather than sitting inset from it. */
.setting-row.stacked {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-1);
  padding: var(--space-2) 0;
}
.stacked .setting-label {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.stacked .setting-control {
  justify-self: stretch;
  margin-top: var(--space-1);
}
/* the control fills the row: a token field has nothing to gain from being short */
.stacked .setting-control > :deep(input) {
  flex: 1 1 auto;
  min-width: 0;
}
.stacked.hit {
  padding: var(--space-2) var(--space-3);
}
/* Phone: a row whose control is a select stacks like 'stacked', the select at
   full width. Beside its label a select squeezed the label to a word per line
   and still did not fit its longest option. Toggles and short inputs stay in
   the row. The width is PHONE_MAX_WIDTH (src/composables/useIsPhone.ts). */
@media (max-width: 640px) {
  .setting-row.row:has(.setting-control select) {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-1);
  }
  .setting-row.row .setting-control:has(select) {
    justify-self: stretch;
  }
  .setting-row.row .setting-control > :deep(select) {
    flex: 1 1 auto;
    min-width: 0;
  }
  /* A button stays beside its label while both fit, and moves under it when
     they do not. In the grid a long button ("Resync from the server") took
     its full width and ran over the label squeezed beside it. */
  .setting-row.row:has(.setting-control button) {
    display: flex;
    flex-wrap: wrap;
  }
  .setting-row.row:has(.setting-control button) .setting-label {
    flex: 1 1 10rem;
  }
  .setting-row.row:has(.setting-control button) .setting-desc {
    flex-basis: 100%;
  }
}
/* search hit: soft persistent tint plus a one-shot flash on arrival */
.setting-row.hit {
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
