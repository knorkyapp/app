<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { NOTE_PASSWORD_MIN } from '@/domain/notes'
import { normalisePassword, passwordsMatch } from '@/notes/password'

// The password of a new encrypted note, typed twice. It lives only in the two
// models the dialog gives it.
const password = defineModel<string>({ required: true })
const repeat = defineModel<string>('repeat', { required: true })
const hintId = useId()
const mismatchId = useId()
const left = ref(false)
// said once the second entry could be the whole password, or when it is left
const mismatch = computed(
  () =>
    repeat.value !== '' &&
    !passwordsMatch(password.value, repeat.value) &&
    (left.value ||
      [...normalisePassword(repeat.value)].length >= [...normalisePassword(password.value)].length),
)
</script>

<template>
  <div class="fields">
    <label class="field">
      <span class="lbl">{{ $t('notes.password') }}</span>
      <input
        v-model="password"
        type="password"
        name="note-password"
        autocomplete="new-password"
        required
        :aria-describedby="hintId"
        data-test="note-password"
      />
    </label>
    <label class="field">
      <span class="lbl">{{ $t('notes.passwordRepeat') }}</span>
      <input
        v-model="repeat"
        type="password"
        name="note-password-repeat"
        autocomplete="new-password"
        required
        :aria-invalid="mismatch"
        :aria-describedby="mismatch ? mismatchId : undefined"
        data-test="note-password-repeat"
        @blur="left = true"
      />
    </label>
    <p :id="hintId" class="hint">{{ $t('notes.passwordMin', { count: NOTE_PASSWORD_MIN }) }}</p>
    <p v-if="mismatch" :id="mismatchId" class="error" role="alert">
      {{ $t('notes.passwordMismatch') }}
    </p>
    <p class="hint warn">{{ $t('notes.passwordLost') }}</p>
  </div>
</template>

<style scoped>
.fields {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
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
.hint,
.error {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}
.error {
  color: var(--danger);
}
.warn {
  color: var(--text);
}
</style>
