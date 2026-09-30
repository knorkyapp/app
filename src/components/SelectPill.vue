<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { ChevronDown, Check } from '@lucide/vue'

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

const open = ref(false)
const root = ref<HTMLElement | null>(null)

const selected = computed(() => props.options.find((o) => o.id === props.modelValue) ?? null)

function onDocMouse(e: MouseEvent) {
  if (root.value && !root.value.contains(e.target as Node)) close()
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation()
    close()
  }
}
function openMenu() {
  open.value = true
  document.addEventListener('mousedown', onDocMouse)
  document.addEventListener('keydown', onKey, true)
}
function close() {
  if (!open.value) return
  open.value = false
  document.removeEventListener('mousedown', onDocMouse)
  document.removeEventListener('keydown', onKey, true)
}
function toggle() {
  open.value ? close() : openMenu()
}
function pick(id: string) {
  emit('update:modelValue', id)
  close()
}
onBeforeUnmount(close)
</script>

<template>
  <div ref="root" class="pill-select">
    <button
      type="button"
      class="trigger"
      :class="{ open }"
      :data-test="testid"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :title="selected?.label ?? placeholder"
      @click="toggle"
    >
      <span v-if="selected?.color" class="dot" :style="{ background: selected.color }" />
      <span class="label" :class="{ placeholder: !selected }">
        {{ selected?.label ?? placeholder }}
      </span>
      <ChevronDown class="chev" :size="12" />
    </button>

    <Transition name="pop">
      <ul v-if="open" class="menu" role="listbox">
        <li
          v-for="o in options"
          :key="o.id"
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
        </li>
      </ul>
    </Transition>
  </div>
</template>

<style scoped>
.pill-select {
  position: relative;
}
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
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 20;
  min-width: max(100%, 180px);
  max-height: 260px;
  overflow: auto;
  margin: 0;
  padding: var(--space-1);
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 12px 30px rgba(15, 20, 35, 0.24);
}
.item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-2);
  border-radius: var(--radius-sm);
  font-size: 0.82rem;
  cursor: pointer;
}
.item:hover {
  background: var(--surface-hover);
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

.pop-enter-active,
.pop-leave-active {
  transition:
    opacity 0.12s ease,
    transform 0.12s ease;
  transform-origin: top left;
}
.pop-enter-from,
.pop-leave-to {
  opacity: 0;
  transform: scale(0.97) translateY(-4px);
}
@media (prefers-reduced-motion: reduce) {
  .pop-enter-from,
  .pop-leave-to {
    transform: none;
  }
}
</style>
