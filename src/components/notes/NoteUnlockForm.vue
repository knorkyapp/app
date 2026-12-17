<script setup lang="ts">
import { nextTick, ref, useId, useTemplateRef } from 'vue'
import { createLogger } from '@/utils/log'
import BaseButton from '@/components/ui/BaseButton.vue'

// The password of a locked note. The field is emptied after every attempt;
// after a wrong one it keeps the focus and the message names no password.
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
  <form class="unlock stack" data-test="note-unlock-form" @submit.prevent="submit()">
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
    <div>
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
  max-width: 360px;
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
.error {
  margin: 0;
  font-size: 0.85rem;
  color: var(--danger);
}
</style>
