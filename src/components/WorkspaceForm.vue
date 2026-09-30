<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Smile, Check } from '@lucide/vue'
import type { Workspace } from '@/domain/types'
import { isTauri } from '@/storage'

export interface WorkspaceFormPayload {
  name: string
  color: string
  icon: string
  hourlyRateCents: number | null
  currency: string
}

const props = defineProps<{ initial?: Workspace | null }>()
const emit = defineEmits<{
  submit: [WorkspaceFormPayload]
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
const icon = ref(props.initial?.icon ?? '')
const color = ref(props.initial?.color ?? PRESETS[0])
const rate = ref<number | null>(
  props.initial?.hourlyRateCents != null ? props.initial.hourlyRateCents / 100 : null,
)
const currency = ref(props.initial?.currency ?? 'EUR')

const vFocus = { mounted: (el: HTMLInputElement) => el.focus() }
const desktop = isTauri()
const iconInput = ref<HTMLInputElement | null>(null)

// normalized field values (what actually gets persisted)
const trimmedName = computed(() => name.value.trim())
const normIcon = computed(() => icon.value.trim().slice(0, 8))
const normCurrency = computed(() => currency.value.trim().toUpperCase() || 'EUR')
const normCents = computed(() =>
  rate.value != null && Number.isFinite(rate.value) && rate.value > 0
    ? Math.round(rate.value * 100)
    : null,
)

const ratePreview = computed(() => {
  if (normCents.value == null) return ''
  return `${rate.value} ${normCurrency.value} / h`
})

// Enable saving only when there's something worth saving: a name is required,
// and for an existing workspace at least one field must differ from the saved value.
const canSave = computed(() => {
  if (trimmedName.value === '') return false
  const init = props.initial
  if (!init) return true // create: a name is enough
  return (
    trimmedName.value !== init.name ||
    color.value !== init.color ||
    normIcon.value !== init.icon ||
    normCents.value !== init.hourlyRateCents ||
    normCurrency.value !== init.currency
  )
})
watch(canSave, (v) => emit('can-save', v), { immediate: true })

async function openEmojiPicker() {
  iconInput.value?.focus()
  if (!desktop) return
  const { invoke } = await import('@tauri-apps/api/core')
  invoke('open_emoji_picker').catch(() => {})
}

function submit() {
  if (!canSave.value) return
  emit('submit', {
    name: trimmedName.value,
    color: color.value,
    icon: normIcon.value,
    hourlyRateCents: normCents.value,
    currency: normCurrency.value,
  })
}

defineExpose({ submit })
</script>

<template>
  <form class="cform" @submit.prevent="submit">
    <!-- live identity preview — driven by the chosen color -->
    <div class="preview" :style="{ '--c': color }">
      <span class="preview-dot" :style="{ background: color }">{{ icon || '·' }}</span>
      <div class="preview-text">
        <span class="preview-name" :class="{ empty: !name }">
          {{ name || $t('workspace.namePlaceholder') }}
        </span>
        <span v-if="ratePreview" class="preview-sub">{{ ratePreview }}</span>
      </div>
    </div>

    <!-- name + icon -->
    <label class="field">
      <span class="lbl">{{ $t('workspace.name') }}</span>
      <div class="name-row">
        <input
          ref="iconInput"
          v-model="icon"
          class="icon-input"
          data-test="workspace-icon-input"
          :aria-label="$t('workspace.icon')"
        />
        <button
          v-if="desktop"
          type="button"
          class="emoji-btn"
          data-test="emoji-pick"
          :title="$t('workspace.iconHint')"
          @click="openEmojiPicker"
        >
          <Smile :size="18" />
        </button>
        <input
          v-model="name"
          v-focus
          data-test="workspace-name-input"
          :placeholder="$t('workspace.namePlaceholder')"
          @keyup.escape="emit('cancel')"
        />
      </div>
    </label>

    <!-- color -->
    <div class="field">
      <span class="lbl">{{ $t('workspace.color') }}</span>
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

    <!-- billing -->
    <div class="two">
      <label class="field grow">
        <span class="lbl">{{ $t('workspace.hourlyRate') }}</span>
        <input
          v-model.number="rate"
          data-test="workspace-rate-input"
          type="number"
          min="0"
          step="0.01"
          placeholder="0.00"
        />
      </label>
      <label class="field cur">
        <span class="lbl">{{ $t('workspace.currency') }}</span>
        <input v-model="currency" data-test="workspace-currency-input" maxlength="3" />
      </label>
    </div>

    <!-- enables Enter-to-submit; visible actions live in the parent -->
    <button type="submit" class="sr-only" tabindex="-1" aria-hidden="true" />
  </form>
</template>

<style scoped>
.cform {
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
.preview-sub {
  font-size: 0.82rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: color-mix(in srgb, var(--c) 65%, var(--text));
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
.name-row {
  display: flex;
  gap: var(--space-2);
}
.name-row .icon-input {
  width: 3.25rem;
  flex: 0 0 auto;
  text-align: center;
  font-size: 1.15rem;
}
.name-row input:not(.icon-input) {
  flex: 1 1 auto;
  min-width: 0;
}
.emoji-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.5rem;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
}
.emoji-btn:hover {
  color: var(--text);
  background: var(--surface-hover);
}
.two {
  display: flex;
  gap: var(--space-4);
}
.grow {
  flex: 1 1 auto;
}
.cur {
  width: 6rem;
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
