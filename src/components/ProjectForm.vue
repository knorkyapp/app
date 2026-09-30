<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check } from '@lucide/vue'
import type { Project } from '@/domain/types'
import { entityGlyph } from '@/utils/glyph'

export interface ProjectFormPayload {
  name: string
  color: string
  hourlyRateCents: number | null
}

const props = defineProps<{ initial?: Project | null }>()
const emit = defineEmits<{
  submit: [ProjectFormPayload]
  cancel: []
  'can-save': [boolean]
}>()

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
const name = ref(props.initial?.name ?? '')
const color = ref(props.initial?.color ?? PRESETS[0])
const rate = ref<number | null>(
  props.initial?.hourlyRateCents != null ? props.initial.hourlyRateCents / 100 : null,
)

const vFocus = { mounted: (el: HTMLInputElement) => el.focus() }

const trimmedName = computed(() => name.value.trim())
const normCents = computed(() =>
  rate.value != null && Number.isFinite(rate.value) && rate.value > 0
    ? Math.round(rate.value * 100)
    : null,
)

// A project has no icon of its own, so the preview shows the same derived
// glyph the sidebar draws for it.
const glyph = computed(() => entityGlyph(trimmedName.value || '·'))

// Same rule as ClientForm: a name is required, and for an existing project at
// least one field has to differ from what is stored.
const canSave = computed(() => {
  if (trimmedName.value === '') return false
  const init = props.initial
  if (!init) return true
  return (
    trimmedName.value !== init.name ||
    color.value !== init.color ||
    normCents.value !== init.hourlyRateCents
  )
})
watch(canSave, (v) => emit('can-save', v), { immediate: true })

function submit() {
  if (!canSave.value) return
  emit('submit', {
    name: trimmedName.value,
    color: color.value,
    hourlyRateCents: normCents.value,
  })
}

defineExpose({ submit })
</script>

<template>
  <form class="pform" @submit.prevent="submit">
    <!-- live identity preview — driven by the chosen color -->
    <div class="preview" :style="{ '--c': color }">
      <span class="preview-dot" :style="{ background: color }">{{ glyph }}</span>
      <div class="preview-text">
        <span class="preview-name" :class="{ empty: !name }">
          {{ name || $t('project.namePlaceholder') }}
        </span>
      </div>
    </div>

    <label class="field">
      <span class="lbl">{{ $t('project.name') }}</span>
      <input
        v-model="name"
        v-focus
        data-test="project-name-input"
        :placeholder="$t('project.namePlaceholder')"
        @keyup.escape="emit('cancel')"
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
          :aria-label="`Color ${c}`"
          :aria-pressed="color === c"
          @click="color = c"
        >
          <Check v-if="color === c" :size="16" :stroke-width="3" class="swatch-check" />
        </button>
      </div>
    </div>

    <label class="field">
      <span class="lbl">{{ $t('project.hourlyRate') }}</span>
      <input
        v-model.number="rate"
        data-test="project-rate-input"
        type="number"
        min="0"
        step="0.01"
        placeholder="0.00"
      />
      <span class="hint">{{ $t('project.rateHint') }}</span>
    </label>

    <!-- enables Enter-to-submit; visible actions live in the parent -->
    <button type="submit" class="sr-only" tabindex="-1" aria-hidden="true" />
  </form>
</template>

<style scoped>
.pform {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}

/* ---- live preview hero (tinted by the chosen color) ---- */
.preview {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-6);
  border: 1px solid color-mix(in srgb, var(--c) 32%, var(--border));
  border-radius: var(--radius);
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--c) 20%, var(--surface)),
    color-mix(in srgb, var(--c) 7%, var(--surface))
  );
  transition:
    background 0.25s ease,
    border-color 0.25s ease;
}
.preview-dot {
  width: 56px;
  height: 56px;
  flex: 0 0 auto;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 28px;
  line-height: 1;
  color: #fff;
  box-shadow: 0 6px 18px color-mix(in srgb, var(--c) 40%, transparent);
  transition:
    background 0.25s ease,
    box-shadow 0.25s ease;
}
.preview-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.preview-name {
  font-size: 1.4rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preview-name.empty {
  color: var(--text-muted);
  font-weight: 500;
}

/* ---- fields ---- */
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.lbl {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}
.field input {
  width: 100%;
}
.hint {
  font-size: 0.8rem;
  color: var(--text-muted);
}
.swatches {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}
.swatch-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  color: #fff;
  box-shadow: 0 0 0 1px var(--border);
  transition:
    transform 0.14s cubic-bezier(0.34, 1.56, 0.64, 1),
    box-shadow 0.14s ease;
}
.swatch-btn:hover {
  transform: scale(1.14);
}
.swatch-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--text) 55%, transparent);
}
.swatch-btn.sel {
  transform: scale(1.14);
  box-shadow:
    0 0 0 2px var(--surface),
    0 0 0 4px var(--text);
}
.swatch-check {
  filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.35));
}
@media (prefers-reduced-motion: reduce) {
  .swatch-btn,
  .preview,
  .preview-dot {
    transition: none;
  }
  .swatch-btn:hover {
    transform: none;
  }
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}
</style>
