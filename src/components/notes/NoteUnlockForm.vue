<script setup lang="ts">
import { nextTick, ref, useId, useTemplateRef } from 'vue'
import { createLogger } from '@/utils/log'
import { Lock } from '@lucide/vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// A locked note, in place of its text: what it is, and its password. The
// field is emptied after every attempt; after a wrong one it keeps the focus
// and the message names no password.
const props = defineProps<{
  /** Opens the note; resolves when it is open or the password was wrong. */
  unlock: (password: string) => Promise<void>
  wrong: boolean
}>()

const log = createLogger('notes')
const field = useTemplateRef<HTMLInputElement>('field')
const password = ref('')
const busy = ref(false)
const failed = ref(false)
const messageId = useId()
const headingId = useId()

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

async function submit(): Promise<void> {
  if (busy.value || password.value === '') return
  const attempt = password.value
  password.value = ''
  busy.value = true
  failed.value = false
  try {
    // "Unlocking…" is painted before the key work starts and blocks the page
    await nextTick()
    await nextFrame()
    await props.unlock(attempt)
  } catch (e) {
    // the error names no password; the session has logged its kind
    log.error('a note did not open', e instanceof Error ? e.name : typeof e)
    failed.value = true
  } finally {
    busy.value = false
  }
  await nextTick()
  field.value?.focus()
}

defineExpose({ focus: () => field.value?.focus() })
</script>

<template>
  <form
    class="unlock"
    :aria-labelledby="headingId"
    data-test="note-unlock-form"
    @submit.prevent="submit()"
  >
    <span class="icon" aria-hidden="true"><Lock :size="20" /></span>
    <h2 :id="headingId" class="heading">{{ $t('notes.lockedTitle') }}</h2>
    <p class="explain">{{ $t('notes.lockedBody') }}</p>
    <label class="field">
      <span class="lbl">{{ $t('notes.password') }}</span>
      <input
        ref="field"
        v-model="password"
        type="password"
        name="note-unlock"
        autocomplete="off"
        required
        :readonly="busy"
        :aria-invalid="wrong"
        :aria-describedby="wrong || failed ? messageId : undefined"
        data-test="note-unlock"
      />
    </label>
    <p v-if="wrong" :id="messageId" class="error" role="alert" data-test="note-wrong-password">
      {{ $t('notes.wrongPassword') }}
    </p>
    <p v-else-if="failed" :id="messageId" class="error" role="alert" data-test="note-unlock-error">
      {{ $t('notes.unlockFailed') }}
    </p>
    <div class="actions">
      <BaseButton
        variant="primary"
        type="submit"
        :disabled="busy"
        :aria-busy="busy"
        data-test="note-unlock-submit"
      >
        {{ busy ? $t('notes.unlocking') : $t('notes.unlock') }}
      </BaseButton>
    </div>
  </form>
</template>

<style scoped>
.unlock {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  max-width: 400px;
  margin: var(--space-4) auto 0;
  padding: var(--space-6) var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
  text-align: center;
}
.icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: var(--surface-hover);
  color: var(--text-muted);
}
.heading {
  margin: 0;
  font-size: 1.05rem;
}
.explain {
  margin: 0;
  font-size: 0.875rem;
  color: var(--text-muted);
}
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  width: 100%;
  text-align: left;
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.field input {
  width: 100%;
}
.error {
  margin: 0;
  font-size: 0.85rem;
  color: var(--danger);
}
.actions,
.actions :deep(button) {
  width: 100%;
}
</style>
