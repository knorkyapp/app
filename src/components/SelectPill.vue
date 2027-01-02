<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown, Check } from '@lucide/vue'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import AppPopoverContent from '@/components/ui/AppPopoverContent.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

export interface PillOption {
  id: string
  label: string
  color?: string
  /** Options in a row with the same group stand under it as a heading. */
  group?: string
}

const props = defineProps<{
  modelValue: string
  options: PillOption[]
  placeholder?: string
  /** What is picked, for screen readers; the placeholder when not given. */
  label?: string
  testid?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [string] }>()

// The list opens in a popup (Reka Popover): Escape and a press outside close
// it, the focus goes back to the pill, and opened in a dialog it closes alone.
const open = ref(false)
const list = ref<HTMLElement | null>(null)

const sections = computed(() => {
  const out: { group?: string; options: PillOption[] }[] = []
  for (const option of props.options) {
    const last = out.at(-1)
    if (last && last.group === option.group) last.options.push(option)
    else out.push({ group: option.group, options: [option] })
  }
  return out
})

const selected = computed(() => props.options.find((o) => o.id === props.modelValue) ?? null)

// One Tab stop in the list, and it moves with the focus: the option last
// focused, at first the chosen one, else the first. Shift+Tab then leaves the
// list from wherever the arrow keys went.
const focusedId = ref<string | null>(null)
const tabStop = computed(() => focusedId.value ?? selected.value?.id ?? props.options[0]?.id)
watch(open, (now) => {
  if (!now) focusedId.value = null
})

function pick(id: string) {
  emit('update:modelValue', id)
  open.value = false
}

const optionEls = () => [...(list.value?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])]

// Opening puts the focus on what is chosen, rather than on the first option,
// so Enter keeps it.
function focusChosen(event: Event) {
  const chosen = optionEls().find((el) => el.getAttribute('aria-selected') === 'true')
  if (!chosen) return
  event.preventDefault()
  chosen.focus()
}

// The arrow keys move through the options, round from the last to the first;
// Home and End go to the first and the last.
function onListKey(event: KeyboardEvent) {
  const els = optionEls()
  const at = els.indexOf(document.activeElement as HTMLElement)
  const to = {
    ArrowDown: (at + 1) % els.length,
    ArrowUp: (at - 1 + els.length) % els.length,
    Home: 0,
    End: els.length - 1,
  }[event.key]
  if (to === undefined) return
  event.preventDefault()
  els[to]?.focus()
}
</script>

<template>
  <div class="pill-select">
    <PopoverRoot v-model:open="open">
      <PopoverTrigger as-child>
        <BaseButton
          variant="plain"
          class="trigger"
          :class="{ open }"
          :data-test="testid"
          :title="selected?.label ?? placeholder"
          aria-haspopup="listbox"
        >
          <span v-if="selected?.color" class="dot" :style="{ background: selected.color }" />
          <span class="label" :class="{ placeholder: !selected }">
            {{ selected?.label ?? placeholder }}
          </span>
          <ChevronDown class="chev" :size="12" />
        </BaseButton>
      </PopoverTrigger>

      <AppPopoverContent class="pill-popover" :side-offset="6" @open-auto-focus="focusChosen">
        <div
          ref="list"
          class="menu"
          role="listbox"
          tabindex="-1"
          :aria-label="label ?? placeholder"
          @keydown="onListKey"
        >
          <div
            v-for="(section, at) in sections"
            :key="at"
            class="section"
            :role="section.group ? 'group' : 'presentation'"
            :aria-label="section.group"
          >
            <span v-if="section.group" class="heading" aria-hidden="true">{{ section.group }}</span>
            <BaseButton
              v-for="o in section.options"
              :key="o.id"
              variant="plain"
              class="item"
              :class="{ sel: o.id === modelValue }"
              role="option"
              :aria-selected="o.id === modelValue"
              :tabindex="o.id === tabStop ? 0 : -1"
              :data-test="testid ? `${testid}-opt` : undefined"
              @focus="focusedId = o.id"
              @click="pick(o.id)"
            >
              <span v-if="o.color" class="dot" :style="{ background: o.color }" />
              <span class="item-label">{{ o.label }}</span>
              <Check v-if="o.id === modelValue" class="tick" :size="15" />
            </BaseButton>
          </div>
        </div>
      </AppPopoverContent>
    </PopoverRoot>
  </div>
</template>

<style scoped>
.trigger {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  max-width: 100%;
  width: 100%;
  /* compact: horizontal padding twice the vertical, per the project pill rule */
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
  transition:
    background 0.12s ease,
    border-color 0.12s ease;
}
.trigger:hover {
  background: var(--surface-hover);
}
.trigger.open {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px var(--primary-soft);
}
.dot {
  width: 8px;
  height: 8px;
  flex: 0 0 auto;
  border-radius: 50%;
}
.label {
  /* without this the flex item floors at min-content and the ellipsis never
     engages — the pill would push its row wider instead of truncating */
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.label.placeholder {
  color: var(--text-muted);
}
.chev {
  flex: 0 0 auto;
  color: var(--text-muted);
}

.menu {
  display: flex;
  flex-direction: column;
  min-width: max(var(--reka-popover-trigger-width), 180px);
  max-width: calc(100vw - 16px);
  max-height: min(260px, var(--reka-popover-content-available-height));
  overflow: auto;
  padding: var(--space-1);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 12px 30px rgba(15, 20, 35, 0.24);
}
.section {
  display: flex;
  flex-direction: column;
}
.heading {
  padding: var(--space-2) var(--space-2) var(--space-1);
  font-size: 0.72rem;
  color: var(--text-muted);
}
.item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2) var(--space-2);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 0.82rem;
  text-align: left;
  cursor: pointer;
}
.item:hover,
.item:focus-visible {
  background: var(--surface-hover);
  outline: none;
}
.item.sel {
  color: var(--primary);
  font-weight: 600;
}
.item-label {
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tick {
  flex: 0 0 auto;
  color: var(--primary);
}

/* The popup itself opens and closes with the motion, not the box inside it:
   Reka keeps a closing popup on the page until its own animation ends. */
:global(.pill-popover) {
  transform-origin: var(--reka-popover-content-transform-origin);
}
:global(.pill-popover[data-state='open']) {
  animation: pill-in 0.12s ease;
}
:global(.pill-popover[data-state='closed']) {
  animation: pill-out 0.1s ease forwards;
}
@keyframes pill-in {
  from {
    opacity: 0;
    transform: scale(0.97) translateY(-4px);
  }
}
@keyframes pill-out {
  to {
    opacity: 0;
    transform: scale(0.97) translateY(-4px);
  }
}
@media (prefers-reduced-motion: reduce) {
  :global(.pill-popover[data-state='open']) {
    animation-name: pill-fade-in;
  }
  :global(.pill-popover[data-state='closed']) {
    animation-name: pill-fade-out;
  }
}
@keyframes pill-fade-in {
  from {
    opacity: 0;
  }
}
@keyframes pill-fade-out {
  to {
    opacity: 0;
  }
}
</style>
