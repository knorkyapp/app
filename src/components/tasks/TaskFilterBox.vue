<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { Search, X } from '@lucide/vue'
import { useViewStore } from '@/stores/view'
import BaseButton from '@/components/ui/BaseButton.vue'

// In-page filter over the open tasks. Deliberately not the global search
// palette (TaskSearch): that one crosses every client and navigates away, while
// this narrows the list already on screen and leaves it where it is.
//
// One element throughout — opening widens it, so the field grows out of the
// icon rather than replacing it, and closing collapses back onto the same icon.
/** What the field holds. */
const query = defineModel<string>({ required: true })
const view = useViewStore()
const shown = ref(false)
const input = ref<HTMLInputElement | null>(null)

async function open() {
  shown.value = true
  await nextTick()
  input.value?.focus()
}
function close() {
  shown.value = false
  query.value = ''
}

// An open but empty field is just a pill taking up more room than it needs to.
// With something typed it stays open, because the list on screen is narrowed and
// collapsing the box would hide the only explanation for what is missing.
function onBlur() {
  if (query.value.trim() === '') close()
}

// A filter is about the list in front of you; carrying it into another client's
// or project's tasks would silently hide work under a query they never typed.
watch(
  () => [view.selectedClientId, view.selectedProjectId, view.selectedLooseProjectId],
  () => close(),
)
</script>

<template>
  <div class="filter-box" :class="{ open: shown }">
    <BaseButton
      variant="ghost"
      size="sm"
      icon
      class="filter-toggle"
      data-test="task-filter-open"
      :title="$t('tasks.filter')"
      :aria-label="$t('tasks.filter')"
      @click="open"
    >
      <Search :size="14" />
    </BaseButton>
    <!-- no placeholder: a search glyph in a field that just opened under the
         pointer says what it is; the accessible name carries the wording -->
    <input
      v-if="shown"
      ref="input"
      v-model="query"
      type="text"
      data-test="task-filter-input"
      :aria-label="$t('tasks.filter')"
      @keyup.escape="close"
      @blur="onBlur"
    />
    <BaseButton
      v-if="shown"
      variant="plain"
      class="filter-clear"
      data-test="task-filter-close"
      :title="$t('tasks.filterClear')"
      :aria-label="$t('tasks.filterClear')"
      @click="close"
    >
      <X :size="14" />
    </BaseButton>
  </div>
</template>

<style scoped>
/* Sits at the end of the project pills and borrows their pill geometry. Width
   is the only thing that moves between the two states, so the transition has a
   single property to interpolate and the row's height never shifts. */
.filter-box {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin-left: auto;
  /* as tall as the pills (ProjectTabs sets --pill-h), and round while closed */
  width: var(--pill-h, 30px);
  height: var(--pill-h, 30px);
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  overflow: hidden; /* the field is clipped as it grows, rather than spilling */
  transition:
    width 0.24s cubic-bezier(0.2, 0.8, 0.3, 1),
    border-color 0.12s ease;
}
.filter-box:hover {
  border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
}
.filter-box.open {
  width: 190px;
  padding-right: var(--space-1);
}
/* the closed box is all button: the search glyph fills it, frame aside */
.filter-toggle {
  flex: none;
  width: calc(var(--pill-h, 30px) - 2px);
  min-width: 0;
  height: calc(var(--pill-h, 30px) - 2px);
  min-height: 0;
  border-radius: 50%;
}
.filter-box.open:focus-within {
  border-color: var(--primary);
}
.filter-box input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  font-size: 0.82rem;
}
.filter-box input:focus {
  outline: none;
}
.filter-clear {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.filter-clear:hover {
  background: var(--surface-hover);
  color: var(--text);
}
/* In the phone's scrolling row of pills the filter stays at its right edge,
   and the pills pass under it behind a ring of the page's colour. */
@media (max-width: 640px) {
  .filter-box {
    position: sticky;
    right: 0;
    flex: none;
    box-shadow: 0 0 0 var(--space-2) var(--bg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .filter-box {
    transition: none;
  }
}
</style>
