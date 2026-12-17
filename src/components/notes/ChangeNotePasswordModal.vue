<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { DialogTitle } from 'reka-ui'
import { LockedDuringPasswordChange } from '@/notes/useNoteSession'
import { passwordLongEnough, passwordsMatch } from '@/notes/password'
import { announce } from '@/a11y/announcer'
import { createLogger } from '@/utils/log'
import { useI18n } from 'vue-i18n'
import AppDialog from '@/components/ui/AppDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import NotePasswordFields from './NotePasswordFields.vue'

// A new password for an open encrypted note, typed twice. The old one is not
// asked for: the note is open already. Both fields are emptied when the dialog
// goes.
const props = defineProps<{ change: (password: string) => Promise<void> }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const log = createLogger('notes')
const password = ref('')
const repeat = ref('')
const busy = ref(false)
const failed = ref(false)

const canChange = computed(
  () =>
    !busy.value &&
    passwordLongEnough(password.value) &&
    passwordsMatch(password.value, repeat.value),
)

function wipe() {
  password.value = ''
  repeat.value = ''
}
onBeforeUnmount(wipe)

async function submit(): Promise<void> {
  if (!canChange.value) return
  busy.value = true
  failed.value = false
  try {
    await props.change(password.value)
    wipe()
    announce(t('notes.passwordChanged'))
    emit('close')
  } catch (e) {
    if (e instanceof LockedDuringPasswordChange) {
      // the note locked meanwhile: nothing changed, and the page asks for the password
      emit('close')
      return
    }
    log.error('could not change the password of a note', e instanceof Error ? e.name : typeof e)
    failed.value = true
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppDialog max-width="440px" data-test="change-password-modal" @close="emit('close')">
    <DialogTitle as="h2">{{ $t('notes.changePassword') }}</DialogTitle>
    <form class="stack" @submit.prevent="submit()">
      <NotePasswordFields v-model="password" v-model:repeat="repeat" />
      <p class="hint" data-test="change-password-backups">
        {{ $t('notes.changePasswordBackups') }}
      </p>
      <p v-if="failed" class="error" role="alert" data-test="change-password-error">
        {{ $t('notes.changePasswordFailed') }}
      </p>
      <div class="choices">
        <BaseButton
          variant="primary"
          type="submit"
          :disabled="!canChange"
          :aria-busy="busy"
          data-test="change-password-submit"
        >
          {{ $t('notes.changePasswordAction') }}
        </BaseButton>
        <BaseButton data-test="change-password-cancel" @click="emit('close')">
          {{ $t('common.cancel') }}
        </BaseButton>
      </div>
    </form>
  </AppDialog>
</template>

<style scoped>
.hint {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}
.error {
  margin: 0;
  font-size: 0.85rem;
  color: var(--danger);
}
.choices {
  display: flex;
  gap: var(--space-2);
}
</style>
