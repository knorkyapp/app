<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, Check } from '@lucide/vue'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import AppPopoverContent from '@/components/ui/AppPopoverContent.vue'

export interface PillOption {
  id: string
  label: string
  color?: string
}

const props = defineProps<{
  modelValue: string
  options: PillOption[]
  placeholder?: string
  testid?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [string] }>()

// The list opens in a popup (Reka Popover): Escape and a press outside close
// it, the focus goes back to the pill, and opened in a dialog it closes alone.
const open = ref(false)
const list = ref<HTMLElement | null>(null)

const selected = computed(() => props.options.find((o) => o.id === props.modelValue) ?? null)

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

// The arrow keys move through the options, round from the last to the first.
function onListKey(event: KeyboardEvent) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
  if (!step) return
  event.preventDefault()
  const els = optionEls()
  const at = els.indexOf(document.activeElement as HTMLElement)
  els[(at + step + els.length) % els.length]?.focus()
}
</script>

<template>
  <div class="pill-select">
    <PopoverRoot v-model:open="open">
      <PopoverTrigger as-child>
        <button
          type="button"
          class="trigger"
          :class="{ open }"
          :data-test="testid"
          :title="selected?.label ?? placeholder"
        >
          <span v-if="selected?.color" class="dot" :style="{ background: selected.color }" />
          <span class="label" :class="{ placeholder: !selected }">
            {{ selected?.label ?? placeholder }}
          </span>
          <ChevronDown class="chev" :size="12" />
        </button>
      </PopoverTrigger>

      <AppPopoverContent :side-offset="6" @open-auto-focus="focusChosen">
        <div ref="list" class="menu" role="listbox" @keydown="onListKey">
          <button
            v-for="o in options"
            :key="o.id"
            type="button"
            class="item"
            :class="{ sel: o.id === modelValue }"
            role="option"
            :aria-selected="o.id === modelValue"
            :data-test="testid ? `${testid}-opt` : undefined"
            @click="pick(o.id)"
          >
            <span v-if="o.color" class="dot" :style="{ background: o.color }" />
            <span class="item-label">{{ o.label }}</span>
            <Check v-if="o.id === modelValue" class="tick" :size="15" />
          </button>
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
  transform-origin: var(--reka-popover-content-transform-origin);
  animation: pop-in 0.12s ease;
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

@keyframes pop-in {
  from {
    opacity: 0;
    transform: scale(0.97) translateY(-4px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .menu {
    animation-name: fade-in;
  }
  @keyframes fade-in {
    from {
      opacity: 0;
    }
  }
}
</style>
