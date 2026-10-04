<script setup lang="ts">
import { ref } from 'vue'

const props = defineProps<{
  initialName?: string
  initialColor?: string
  title?: string
  submitLabel?: string
}>()
const emit = defineEmits<{ submit: [{ name: string; color: string }]; close: [] }>()

const PRESETS = [
  '#3257e8',
  '#1f9d57',
  '#d23b3b',
  '#e8a13c',
  '#8b5cf6',
  '#0ea5e9',
  '#ec4899',
  '#64748b',
]
const name = ref(props.initialName ?? '')
const color = ref(props.initialColor ?? PRESETS[0])

const vFocus = { mounted: (el: HTMLInputElement) => el.focus() }

function submit() {
  const n = name.value.trim()
  if (n === '') return
  emit('submit', { name: n, color: color.value })
}
</script>

<template>
  <div class="overlay" @click.self="emit('close')">
    <div class="dialog card stack" role="dialog" aria-modal="true">
      <h2>{{ title ?? $t('tasks.newProject') }}</h2>
      <form class="stack" @submit.prevent="submit">
        <label class="field">
          <span class="lbl">{{ $t('project.name') }}</span>
          <input
            v-model="name"
            v-focus
            data-test="project-name-input"
            :placeholder="$t('project.namePlaceholder')"
            @keyup.escape="emit('close')"
          />
        </label>
        <div class="field">
          <span class="lbl">{{ $t('project.color') }}</span>
          <div class="swatches">
            <button
              v-for="c in PRESETS"
              :key="c"
              type="button"
              class="swatch-btn"
              :class="{ sel: color === c }"
              :style="{ background: c }"
              :data-test="`color-${c}`"
              :aria-label="`${$t('project.color')} ${c}`"
              @click="color = c"
            />
          </div>
        </div>
        <div class="choices">
          <button type="button" data-test="project-create" @click="submit">
            {{ submitLabel ?? $t('common.create') }}
          </button>
          <button type="button" class="secondary" @click="emit('close')">
            {{ $t('common.cancel') }}
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}
.dialog {
  max-width: 380px;
  width: calc(100% - var(--space-8));
}
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.field input {
  width: 100%;
}
.swatches {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.swatch-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  box-shadow: 0 0 0 1px var(--border);
}
.swatch-btn:hover {
  transform: scale(1.1);
}
.swatch-btn.sel {
  border-color: var(--surface);
  box-shadow: 0 0 0 2px var(--text);
}
.choices {
  display: flex;
  gap: var(--space-2);
}
</style>
