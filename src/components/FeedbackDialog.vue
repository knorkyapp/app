<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import { DialogTitle } from 'reka-ui'
import AppDialog from '@/components/ui/AppDialog.vue'
import { useAccountStore } from '@/stores/account'
import { useSettingsStore } from '@/stores/settings'
import { useToastsStore } from '@/stores/toasts'
import { buildFeedback, FEEDBACK_MAX_LENGTH, FeedbackError, sendFeedback } from '@/feedback/send'
import BaseButton from '@/components/ui/BaseButton.vue'

// A message to the people making the app. Signed in, it goes with the
// account's name and email unless the user ticks "anonymously"; signed out,
// it can only go without them. The line under the box says which.
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const account = useAccountStore()
const settings = useSettingsStore()
const toasts = useToastsStore()

const message = ref('')
const anonymous = ref(false)
const sending = ref(false)
const failed = ref<'unreachable' | 'refused' | null>(null)
const box = ref<HTMLTextAreaElement | null>(null)

const sender = computed(() => {
  const who = account.account
  if (!account.signedIn || anonymous.value || !who) return null
  return { email: who.email, name: who.name }
})
const note = computed(() => {
  if (!account.signedIn) return t('feedback.signedOut')
  if (anonymous.value) return t('feedback.sentAnonymously')
  return t('feedback.sentAs', { who: account.label ?? '' })
})
const canSend = computed(() => !sending.value && message.value.trim().length > 0)

async function send() {
  if (!canSend.value) return
  sending.value = true
  failed.value = null
  try {
    await sendFeedback(buildFeedback(message.value, sender.value, settings.locale))
    toasts.show({ message: t('feedback.sent') })
    emit('close')
  } catch (e) {
    failed.value = e instanceof FeedbackError ? e.reason : 'unreachable'
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <AppDialog
    max-width="460px"
    :initial-focus="() => box"
    data-test="feedback-dialog"
    @close="emit('close')"
  >
    <form class="stack" @submit.prevent="send">
      <header class="head">
        <DialogTitle as="h2" class="title">{{ $t('feedback.title') }}</DialogTitle>
        <BaseButton
          variant="plain"
          class="icon"
          :title="$t('common.close')"
          :aria-label="$t('common.close')"
          data-test="feedback-close"
          @click="emit('close')"
        >
          <X :size="18" />
        </BaseButton>
      </header>

      <label class="field">
        <span class="lbl">{{ $t('feedback.label') }}</span>
        <textarea
          ref="box"
          v-model="message"
          rows="6"
          :maxlength="FEEDBACK_MAX_LENGTH"
          :placeholder="$t('feedback.placeholder')"
          data-test="feedback-message"
        />
      </label>

      <label v-if="account.signedIn" class="check">
        <input v-model="anonymous" type="checkbox" data-test="feedback-anonymous" />
        {{ $t('feedback.anonymous') }}
      </label>
      <p class="muted note" data-test="feedback-note">
        {{ note }}<br />{{ $t('feedback.alsoSent') }}
      </p>
      <p v-if="failed" class="error" role="alert" data-test="feedback-failed">
        {{ failed === 'refused' ? $t('feedback.refused') : $t('feedback.failed') }}
      </p>

      <div class="actions">
        <BaseButton data-test="feedback-cancel" @click="emit('close')">
          {{ $t('common.cancel') }}
        </BaseButton>
        <BaseButton variant="primary" type="submit" :disabled="!canSend" data-test="feedback-send">
          {{ sending ? $t('feedback.sending') : $t('feedback.send') }}
        </BaseButton>
      </div>
    </form>
  </AppDialog>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.title {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  font-size: 1.05rem;
}
.icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.icon:hover {
  background: var(--surface-hover);
  color: var(--text);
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
.field textarea {
  resize: vertical;
  min-height: 120px;
  font: inherit;
}
.check {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.note {
  margin: 0;
  font-size: 0.85rem;
}
.error {
  margin: 0;
  color: var(--danger);
  font-size: 0.85rem;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
