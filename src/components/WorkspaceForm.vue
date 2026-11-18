<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Smile } from '@lucide/vue'
import type { Workspace } from '@/domain/types'
import { isWindowsDesktop } from '@/utils/desktopPlatform'
import { DEFAULT_COLOR } from '@/config/colors'
import ColorSwatches from '@/components/ColorSwatches.vue'
import IdentityPreview from '@/components/IdentityPreview.vue'
import InDailyTotalField from '@/components/InDailyTotalField.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

export interface WorkspaceFormPayload {
  name: string
  color: string
  icon: string
  hourlyRateCents: number | null
  currency: string
  inDailyTotal: boolean
}

const props = defineProps<{ initial?: Workspace | null }>()
const emit = defineEmits<{
  submit: [WorkspaceFormPayload]
  cancel: []
  'can-save': [boolean]
}>()

const name = ref(props.initial?.name ?? '')
const icon = ref(props.initial?.icon ?? '')
const color = ref(props.initial?.color ?? DEFAULT_COLOR)
const rate = ref<number | null>(
  props.initial?.hourlyRateCents != null ? props.initial.hourlyRateCents / 100 : null,
)
const currency = ref(props.initial?.currency ?? 'EUR')
const inDailyTotal = ref(props.initial?.inDailyTotal ?? true)

const vFocus = { mounted: (el: HTMLInputElement) => el.focus() }
const emojiPanel = isWindowsDesktop()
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
    normCurrency.value !== init.currency ||
    inDailyTotal.value !== init.inDailyTotal
  )
})
watch(canSave, (v) => emit('can-save', v), { immediate: true })

async function openEmojiPicker() {
  iconInput.value?.focus()
  if (!emojiPanel) return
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
    inDailyTotal: inDailyTotal.value,
  })
}

defineExpose({ submit })
</script>

<template>
  <form class="cform" @submit.prevent="submit">
    <!-- live identity preview — driven by the chosen color -->
    <IdentityPreview
      :name="name"
      :icon="icon"
      :color="color"
      :rate="ratePreview"
      :placeholder="$t('workspace.namePlaceholder')"
    />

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
        <BaseButton
          v-if="emojiPanel"
          variant="plain"
          class="emoji-btn"
          data-test="emoji-pick"
          :title="$t('workspace.iconHint')"
          @click="openEmojiPicker"
        >
          <Smile :size="18" />
        </BaseButton>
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
      <ColorSwatches v-model="color" />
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

    <InDailyTotalField v-model="inDailyTotal" />

    <!-- enables Enter-to-submit; visible actions live in the parent -->
    <BaseButton variant="plain" type="submit" class="sr-only" tabindex="-1" aria-hidden="true" />
  </form>
</template>

<style scoped>
.cform {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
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
